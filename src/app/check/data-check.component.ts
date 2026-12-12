import { ChangeDetectorRef, Component, OnInit } from '@angular/core';
import { DecimalPipe, JsonPipe, PercentPipe } from '@angular/common';
import { ActivatedRoute, RouterModule } from '@angular/router';
import { MatCardModule } from '@angular/material/card';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { Title } from '@angular/platform-browser';
import { switchMap } from 'rxjs/operators';
import { forkJoin, of } from 'rxjs';

import { LogsService } from 'src/app/logs/logs.service';
import { LogSummary } from 'src/app/logs/models/log-summary';
import { EncounterSummary } from 'src/app/logs/models/encounter-summary';
import { Actor } from 'src/app/logs/models/actor';
import { ResourceType } from 'src/app/logs/interfaces';
import {
  auraUptimes, castCounts, IAuraUptime, ICastCount, IFightData, IResourceGain, IResourcePoint,
  ITalentSummary, resourceGains, resourceTimeline, summarizeTalents
} from 'src/app/logs/models/fight-data';

/**
 * M1 data check: shows what was read from a Forever log for one Rogue in one fight, so the fetch
 * can be verified in a browser (the cloud build machines can't reach Warcraft Logs).
 * Route: #/check/:logId/:player/:encounterId
 */
@Component({
  selector: 'app-data-check',
  standalone: true,
  imports: [RouterModule, MatCardModule, MatProgressSpinnerModule, DecimalPipe, PercentPipe, JsonPipe],
  templateUrl: './data-check.component.html',
  styleUrls: ['./data-check.component.scss'],
})
export class DataCheckComponent implements OnInit {
  loading = true;
  error?: string;

  log?: LogSummary;
  encounter?: EncounterSummary;
  player?: Actor;
  data?: IFightData;

  talents?: ITalentSummary;
  casts: ICastCount[] = [];
  buffs: IAuraUptime[] = [];
  debuffs: IAuraUptime[] = [];
  energyGains: IResourceGain[] = [];
  comboGains: IResourceGain[] = [];
  energy: IResourcePoint[] = [];
  combo: IResourcePoint[] = [];

  // The app is zoneless: async results must ask for change detection explicitly.
  constructor(private route: ActivatedRoute,
              private logs: LogsService,
              private title: Title,
              private changeDetectorRef: ChangeDetectorRef) {}

  ngOnInit() {
    this.title.setTitle('Data check - Forever Rogue Analyzer');

    this.route.paramMap.pipe(
      switchMap((params) => {
        this.loading = true;
        this.error = undefined;
        const logId = params.get('logId') as string;
        const encounterId = parseInt(params.get('encounterId') as string, 10);
        const playerId = params.get('player') as string;

        return this.logs.getSummary(logId).pipe(
          switchMap((log) => {
            this.log = log;
            this.encounter = log.getEncounter(encounterId);
            this.player = log.getActorByRouteId(playerId);
            if (!this.player) {
              throw `Player ${playerId} not found in this report`;
            }
            return forkJoin([of(log), this.logs.getFightData(log, this.player, encounterId)]);
          })
        );
      })
    ).subscribe({
      next: ([, data]) => {
        this.data = data;
        this.talents = summarizeTalents(data.combatant);
        this.casts = castCounts(data);
        this.buffs = auraUptimes(data.buffs, data.start, data.end);
        this.debuffs = auraUptimes(data.enemyDebuffs, data.start, data.end);
        this.energyGains = resourceGains(data, ResourceType.ENERGY);
        this.comboGains = resourceGains(data, ResourceType.COMBO_POINTS);
        this.energy = resourceTimeline(data, ResourceType.ENERGY);
        this.combo = resourceTimeline(data, ResourceType.COMBO_POINTS);
        this.loading = false;
        this.changeDetectorRef.markForCheck();
      },
      error: (err) => {
        this.error = typeof err === 'string' ? err : (err?.message ?? 'Unknown error');
        this.loading = false;
        this.changeDetectorRef.markForCheck();
      }
    });
  }

  seconds(timestamp: number) {
    return this.data ? (timestamp - this.data.start) / 1000 : 0;
  }

  get completedCasts() {
    return this.data?.casts.filter((c) => c.type === 'cast' && c.sourceID === this.data?.playerId).length ?? 0;
  }

  get energyWasted() {
    return this.energyGains.reduce((sum, g) => sum + g.wasted, 0);
  }

  get combatantStats() {
    const c = this.data?.combatant;
    if (!c) return [];
    return [
      ['Agility', c.agility], ['Strength', c.strength], ['Stamina', c.stamina],
      ['Crit (melee)', c.critMelee], ['Hit (melee)', c.hitMelee], ['Haste (melee)', c.hasteMelee],
      ['Expertise', c.expertise], ['Attack power', c.attackPower],
    ].filter(([, v]) => v !== undefined) as [string, number][];
  }
}
