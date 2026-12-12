import { ChangeDetectionStrategy, ChangeDetectorRef, Component, OnInit } from '@angular/core';
import { NgClass } from '@angular/common';
import { ActivatedRoute } from '@angular/router';
import { Title } from '@angular/platform-browser';
import { ReactiveFormsModule, UntypedFormControl, UntypedFormGroup } from '@angular/forms';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';
import { MatCardModule } from '@angular/material/card';
import { MatTabsModule } from '@angular/material/tabs';
import { switchMap, withLatestFrom } from 'rxjs/operators';
import { of } from 'rxjs';

import { LogsService } from 'src/app/logs/logs.service';
import { IStatsSearch, PlayerAnalysis } from 'src/app/report/models/player-analysis';
import { ParamsService, ParamType } from 'src/app/params.service';
import { ITabDefinition, TabDefinitions } from 'src/app/report/components/tabs';
import { StatHighlights } from 'src/app/report/analysis/stat-highlights';
import { BaseSummary } from 'src/app/report/summary/base.summary';
import { IStatField } from 'src/app/report/summary/fields/base.fields';
import { SpellId } from 'src/app/logs/models/spell-id.enum';
import { CastDetails } from 'src/app/report/models/cast-details';
import { CastsComponent } from 'src/app/report/components/casts.component';
import { SummaryComponent } from 'src/app/report/components/summary.component';
import { Spell } from 'src/app/logs/models/spell-data';
import { ScorecardComponent } from 'src/app/report/scorecard/scorecard.component';
import { BiggestLossesComponent } from 'src/app/report/losses/biggest-losses.component';

@Component({
  selector: 'report-details',
  standalone: true,
  imports: [
    ReactiveFormsModule,
    NgClass,
    MatProgressSpinnerModule,
    MatFormFieldModule,
    MatSelectModule,
    MatCardModule,
    MatTabsModule,
    CastsComponent,
    SummaryComponent,
    ScorecardComponent,
    BiggestLossesComponent,
  ],
  templateUrl: './report-details.component.html',
  styleUrls: ['./report-details.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ReportDetailsComponent implements OnInit {
  logId!: string;
  encounterId!: number;
  playerId!: string;

  analysis!: PlayerAnalysis;
  highlight!: StatHighlights;
  activeTab = 0;
  form!: UntypedFormGroup;
  targets!: { id: number; name: string }[];
  downranked!: IDownrankedSpell[];
  loading = true;
  showDownrankWarning = false;
  tabs!: ITab[];

  get scorecardTarget() {
    const id = this.analysis?.scorecard?.primaryTargetId;
    return id !== undefined ? this.analysis.log.getActorName(id) : undefined;
  }

  constructor(private changeDetectorRef: ChangeDetectorRef,
              private route: ActivatedRoute,
              private logs: LogsService,
              private params: ParamsService,
              private title: Title) {
  }

  ngOnInit(): void {
    this.initializeForm();

    this.route.paramMap.pipe(
      withLatestFrom(this.route.parent!.paramMap),
      switchMap(([params, parentParams]) => {
        this.logId = parentParams.get('logId') as string;
        this.playerId = params.get('player') as string;
        this.loading = true;
        this.changeDetectorRef.detectChanges();

        if (params.has('encounterId')) {
          this.encounterId = parseInt(params.get('encounterId') as string, 10);
          const analysis = PlayerAnalysis.getCached(this.logId, this.encounterId, this.playerId);

          if (analysis) {
            return of(analysis);
          } else {
            return this.logs.createAnalysis(this.logId, this.playerId, this.encounterId);
          }
        }

        return of(null);
      })
    ).subscribe((analysis: PlayerAnalysis|null) => {
      if (analysis) {
        this.analysis = analysis;
        this.highlight = new StatHighlights(this.analysis);

        this.targets = this.analysis.targetIds
          .map((id) => ({id, name: this.analysis.log.getActorName(id)}))
          .filter((t) => (t.name?.length || 0) > 0)
          .sort((a, b) => a.name.localeCompare(b.name));

        if (this.target.value && !this.analysis.targetIds.includes(this.target.value)) {
          this.setTarget(0);
        }

        this.title.setTitle(this.analysis.title);
        this.initializeTabs();
        this.checkDownranking();
      } else if (this.playerId) {
        this.title.setTitle(this.playerId);
      }

      this.loading = false;
      this.changeDetectorRef.detectChanges();
    });
  }

  onTabChange(event: { index: number }) {
    this.activeTab = event.index;
    this.updateActiveTab();

    if (this.activeTab > 0) {
      this.params.set(ParamType.TAB, this.activeTab);
    } else {
      this.params.clear(ParamType.TAB);
    }
  }

  onTargetChange(event: { value: number }) {
    this.setTarget(event.value);
    this.updateActiveTab();
  }

  get target() {
    return this.form.get('target') as UntypedFormControl;
  }

  private initializeForm() {
    if (this.params.has(ParamType.TAB)) {
      const tab = parseInt(this.params.get(ParamType.TAB));
      if (tab >= 0 && tab < TabDefinitions.length) {
        this.activeTab = tab;
      }
    }

    const target = this.params.has(ParamType.TARGET) ? parseInt(this.params.get(ParamType.TARGET)) : 0;
    this.form = new UntypedFormGroup({
      encounter: new UntypedFormControl(null),
      player: new UntypedFormControl(null),
      target: new UntypedFormControl(target)
    });
  }

  private initializeTabs() {
    this.tabs = TabDefinitions.map((definition) => {
      const summary = new (definition.summaryType)(this.analysis, this.highlight);
      const options = this.statOptions(definition.spellId);
      const stats = this.analysis.stats(options);

      return Object.assign({}, definition, {
        summary,
        casts: stats?.casts || [],
        stats: stats ? summary.report(stats) : []
      }) as ITab;
    });
  }

  private checkDownranking() {
    const downranked: {[id: number]: IDownrankedSpell} = this.analysis.report.casts.reduce((downranked, cast) => {
      if (cast.downranked) {
        const castRank = cast.rank as number;
        if (downranked.hasOwnProperty(cast.spellId)) {
          const existing = downranked[cast.spellId];
          if (existing.rank < castRank) {
            existing.rank = castRank;
          }
        } else {
          downranked[cast.spellId] = {
            name: cast.name,
            rank: castRank,
            max: Spell.baseData(cast.spellId).maxRank as number
          };
        }
      }

      return downranked;
    }, {} as {[id: number]: IDownrankedSpell});

    this.downranked = Object
      .values(downranked)
      .sort((a, b) => a.name.localeCompare(b.name));
    this.showDownrankWarning = this.downranked.length > 0;
  }

  private updateActiveTab() {
    const tab = this.tabs[this.activeTab];
    const options = this.statOptions(tab.spellId);
    const stats = this.analysis.stats(options);

    tab.casts = stats?.casts || [];
    tab.stats = stats ? tab.summary.report(stats) : [];
  }

  private statOptions(spellId: SpellId): IStatsSearch {
    return {
      spellId,
      targetId: this.target.value || undefined
    };
  }

  private setTarget(targetId: number) {
    if (targetId > 0) {
      this.params.set(ParamType.TARGET, targetId);
    } else {
      this.params.clear(ParamType.TARGET);
    }

    if (this.target.value !== targetId) {
      this.target.setValue(targetId);
    }
  }
}

interface ITab extends ITabDefinition {
  summary: BaseSummary;
  stats: IStatField[];
  casts: CastDetails[];
}

interface IDownrankedSpell {
  name: string;
  rank: number;
  max: number;
}
