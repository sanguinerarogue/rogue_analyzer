import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  Input, OnChanges,
  OnInit, SimpleChanges
} from '@angular/core';
import { ReactiveFormsModule, UntypedFormControl } from '@angular/forms';
import { NgClass } from '@angular/common';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatExpansionModule } from '@angular/material/expansion';
import { MatCheckboxModule } from '@angular/material/checkbox';

import { CastDetails } from 'src/app/report/models/cast-details';
import { DamageType, ISpellData, Spell } from 'src/app/logs/models/spell-data';
import { SpellId } from 'src/app/logs/models/spell-id.enum';
import { StatHighlights } from 'src/app/report/analysis/stat-highlights';
import { PlayerAnalysis } from 'src/app/report/models/player-analysis';
import * as StatUtils from 'src/app/report/models/stat-utils';
import { IBuffDetails } from 'src/app/logs/models/buff-data';
import { abilityIconUrl } from 'src/app/logs/models/icons';
import { FlagSeverity, ICastFlag } from 'src/app/report/analysis/cast-flags';
import { ISimComparison, SimVerdict } from 'src/app/report/sim/sim-compare';

@Component({
  selector: 'casts',
  standalone: true,
  imports: [
    ReactiveFormsModule,
    NgClass,
    MatFormFieldModule,
    MatSelectModule,
    MatTooltipModule,
    MatExpansionModule,
    MatCheckboxModule,
  ],
  templateUrl: './casts.component.html',
  styleUrls: ['./casts.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class CastsComponent implements OnInit, OnChanges {
  @Input() analysis!: PlayerAnalysis;
  @Input() spellId!: SpellId;
  @Input() highlight!: StatHighlights;
  @Input() casts!: CastDetails[];

  visibleCasts!: CastDetails[];
  spellData: ISpellData|undefined;
  spellFilter = new UntypedFormControl();
  flaggedOnly = new UntypedFormControl(false);
  flaggedCount = 0;
  differOnly = new UntypedFormControl(false);
  /** Sim comparison totals for the casts in view (M5) */
  simCounts = { match: 0, differ: 0, held: 0, cantJudge: 0, judged: 0 };
  spells: { id: string; name: string }[] = [];
  spellNames!: { [id: string]: string };

  format = StatUtils.format;
  duration = StatUtils.duration;
  latency = StatUtils.latency;

  private initialized = false;

  constructor(private changeDetectorRef: ChangeDetectorRef) {}

  ngOnInit() {
    this.initializeFormHandlers();
    this.filterCasts();

    this.initialized = true;
  }

  ngOnChanges(changes: SimpleChanges) {
    if (changes['spellId']) {
      this.spellData = changes['spellId'].currentValue === SpellId.NONE ?
        undefined :
        Spell.baseData(changes['spellId'].currentValue);
    }

    if (changes['casts']) {
      if (this.spellId === SpellId.NONE) {
        this.spellNames = this.casts.reduce((lookup, cast) => {
          if (!lookup.hasOwnProperty(cast.spellId)) {
            lookup[cast.spellId] = cast.name;
          }
          return lookup;
        }, {} as {[id: string]: string});

        this.spells = Object.keys(this.spellNames)
          .map((spellId) => ({ id: spellId, name: this.spellNames[spellId] }))
          .sort((a, b) => a.name.localeCompare(b.name))
      }

      this.filterCasts();
    }
  }

  get filterSpells() {
    return this.spellId === SpellId.NONE;
  }

  getSpellNames(spellIds: SpellId[]) {
    return spellIds.map((id) => this.spellNames[id]).join(', ');
  }

  targetName(targetId: number, targetInstance: number) {
    return this.analysis.getActorName(targetId, targetInstance);
  }

  offsetTime(timestamp: number) {
    return this.duration(timestamp - this.analysis.encounter.start);
  }

  castTime(cast: CastDetails) {
    return this.duration(cast.castTimeMs, 'S.dd');
  }

  isDamage(cast: CastDetails) {
    return Spell.baseData(cast.spellId).damageType !== DamageType.NONE;
  }

  isDot(cast: CastDetails) {
    return Spell.baseData(cast.spellId).damageType === DamageType.DOT;
  }

  hasCooldown(cast: CastDetails) {
    return Spell.baseData(cast.spellId).cooldown > 0;
  }

  expectHits(cast: CastDetails) {
    return ([DamageType.DOT, DamageType.AOE].includes(Spell.baseData(cast.spellId).damageType));
  }

  maxRank(cast: CastDetails) {
    return Spell.baseData(cast.spellId).maxRank;
  }

  maxHits(cast: CastDetails) {
    const spell = Spell.baseData(cast.spellId);
    return spell.damageType === DamageType.DOT && spell.maxDamageInstances > 0;
  }

  hits(cast: CastDetails) {
    let hits = cast.hits.toString();

    if (this.maxHits(cast)) {
      return `${hits}/${cast.maxInstances}`;
    }

    return hits;
  }

  energyTooltip(cast: CastDetails) {
    if (cast.energy === undefined) {
      return 'not in the log';
    }
    const cost = cast.energyCost ? `, cost ${cast.energyCost}` : '';
    return `${cast.energy}${cast.energyMax ? '/' + cast.energyMax : ''} when pressed${cost}`;
  }

  comboTooltip(cast: CastDetails) {
    if (cast.comboPoints === undefined) {
      return 'not in the log';
    }
    return cast.isFinisher ? `${cast.comboPoints} spent` : `${cast.comboPoints} before the cast`;
  }

  flagClass(flag: ICastFlag) {
    switch (flag.severity) {
      case FlagSeverity.WARNING: return 'flag-warning';
      case FlagSeverity.NOTICE: return 'flag-notice';
      default: return 'flag-info';
    }
  }

  /** Short label for the sim chip */
  simLabel(sim: ISimComparison) {
    switch (sim.verdict) {
      case SimVerdict.MATCH: return 'Sim ✓';
      case SimVerdict.DIFFER: return sim.heldCooldowns ? `Sim: ${sim.heldCooldowns.join(' + ')} first` : `Sim: ${sim.wantedName}`;
      case SimVerdict.CANT_JUDGE: return 'Sim ?';
      default: return '';
    }
  }

  simClass(sim: ISimComparison) {
    return sim.heldCooldowns ? 'sim-held' : `sim-${sim.verdict}`;
  }

  get hasSim() {
    return this.casts?.some((c) => c.sim);
  }

  buffIcon(buff: IBuffDetails) {
    return abilityIconUrl(buff.icon);
  }

  buffTooltip(buff: IBuffDetails) {
    const detail = buff.maxStack > 0 ? `Stack: ${buff.stack}, ID: ${buff.id}` : buff.id;
    return `${buff.name} (${detail})`;
  }

  castIcon(cast: CastDetails) {
    return abilityIconUrl(cast.icon);
  }

  private initializeFormHandlers() {
    this.spellFilter.valueChanges.subscribe(() => {
      this.filterCasts();
    });
    this.flaggedOnly.valueChanges.subscribe(() => {
      this.filterCasts();
    });

    this.differOnly.valueChanges.subscribe(() => {
      this.filterCasts();
    });
  }

  private filterCasts() {
    const filterValues = this.spellFilter.value;

    let casts = this.casts;
    if (Array.isArray(filterValues) && filterValues.length > 0 && filterValues.length !== this.spells.length) {
      const spellIds = filterValues.map((v) => parseInt(v));
      casts = casts.filter((c) => spellIds.includes(c.spellId));
    }

    const flagged = (c: CastDetails) => c.flags.some((f) => f.severity > FlagSeverity.INFO);
    this.flaggedCount = casts.filter(flagged).length;
    if (this.flaggedOnly.value) {
      casts = casts.filter(flagged);
    }

    const verdict = (v: SimVerdict) => casts.filter((c) => c.sim?.verdict === v).length;
    this.simCounts = {
      match: verdict(SimVerdict.MATCH), differ: verdict(SimVerdict.DIFFER), cantJudge: verdict(SimVerdict.CANT_JUDGE), judged: 0,
      held: casts.filter((c) => c.sim?.heldCooldowns).length,
    };
    this.simCounts.judged = this.simCounts.match + this.simCounts.differ;
    if (this.differOnly.value) {
      casts = casts.filter((c) => c.sim?.verdict === SimVerdict.DIFFER);
    }
    this.visibleCasts = casts;

    this.changeDetectorRef.detectChanges();
  }
}
