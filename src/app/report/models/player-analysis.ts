import { CastStats } from 'src/app/report/models/cast-stats';
import { LogSummary } from 'src/app/logs/models/log-summary';
import { IEncounterEvents } from 'src/app/logs/logs.service';
import { Report } from 'src/app/report/models/report';
import { EventAnalyzer } from 'src/app/report/analysis/event-analyzer';
import { GcdAnalyzer } from 'src/app/report/analysis/gcd-analyzer';
import { EncounterSummary } from 'src/app/logs/models/encounter-summary';
import { CastsAnalyzer } from 'src/app/report/analysis/casts-analyzer';
import { SpellId } from 'src/app/logs/models/spell-id.enum';
import { Actor } from 'src/app/logs/models/actor';
import { CombatantInfo } from 'src/app/logs/models/combatant-info';
import { EventPreprocessor } from 'src/app/report/analysis/event-preprocessor';
import { IFightData } from 'src/app/logs/models/fight-data';
import { buildScorecard, IScorecard } from 'src/app/report/scorecard/scorecard';
import { defaultRules, fightFacts, fightRules, IFightRules } from 'src/app/report/rules/fight-rules';

export class PlayerAnalysis {
  public log: LogSummary;
  public encounter: EncounterSummary;
  public playerId: string;
  public actor: Actor;
  public actorInfo: CombatantInfo;
  public events!: IEncounterEvents;
  public report!: Report;
  public totalGcds!: number;
  /** Everything read for this fight, unfiltered (M1). Missing in older callers and some tests. */
  public fightData?: IFightData;

  private _scorecard?: IScorecard;
  private _rules?: IFightRules;

  private _rawEvents: IEncounterEvents;

  private static _cache: {[key: string]: PlayerAnalysis} = {};
  public static getCached(logId: string, encounterId: number, playerId: string) {
    return PlayerAnalysis._cache[PlayerAnalysis.cacheKey(logId, playerId, encounterId)];
  }

  public static cacheKey(logId: string, playerId: string, encounterId: number) {
    return `${logId}:${encounterId}:${playerId}`;
  }

  constructor(log: LogSummary, encounterId: number, playerId: string, actorInfo: CombatantInfo, events: IEncounterEvents,
              fightData?: IFightData) {
    this.log = log;
    this.encounter = log.getEncounter(encounterId) as EncounterSummary;
    this.playerId = playerId;
    this.actor = log.getActorByRouteId(playerId) as Actor;
    this.actorInfo = actorInfo;
    this._rawEvents = events;
    this.fightData = fightData;

    this.analyze();
  }

  get title() {
    return `${this.actor.name} - ${this.encounter.description}`
  }

  /** M3 fight scorecard, built on first use from the unfiltered fight data */
  get scorecard(): IScorecard | undefined {
    if (!this._scorecard && this.fightData) {
      const held = (this.report?.casts ?? []).flatMap((c) =>
        (c.sim?.heldCooldowns ?? []).map((name) => ({ name, timestamp: c.castStart })));
      this._scorecard = buildScorecard(this.fightData, this.bossIds, held, this.rules);
    }
    return this._scorecard;
  }

  /** Rule layers that apply to this player in this fight (src/app/report/rules/fight-rules.ts) */
  get rules(): IFightRules {
    this._rules ??= this.fightData ? fightRules(fightFacts(this.fightData, this.encounter?.boss)) : defaultRules();
    return this._rules;
  }

  /** Boss actors in this fight */
  get bossIds(): number[] {
    return this.log.actors
      .filter((a) => !a.friendly && a.type === 'Boss' && a.encounterIds.includes(this.encounter.id))
      .map((a) => a.id);
  }

  get targetIds(): number[] {
    return this.report?.targetIds || [];
  }

  getActor(actorId: number, friendly = true) {
    return this.log.getActor(actorId, friendly);
  }

  getActorName(targetId: number, targetInstance?: number) {
    return this.log.getActorName(targetId, targetInstance);
  }

  stats(options: IStatsSearch): CastStats|undefined {
    let stats: CastStats = options.spellId === SpellId.NONE ?
      this.report.stats :
      this.report.getSpellStats(options.spellId);

    if (options.targetId) {
      stats = stats.targetStats(options.targetId);
    }

    return stats;
  }

  private analyze() {
    // pre-process events
    this.events = new EventPreprocessor(this, this._rawEvents).run();

    // analyze events and generate casts report
    const casts = new EventAnalyzer(this).createCasts();
    this.report = new CastsAnalyzer(this, casts).run();

    // find total possible GCDs in encounter
    this.totalGcds = new GcdAnalyzer(this).totalGcds;

    // Cache result
    PlayerAnalysis._cache[PlayerAnalysis.cacheKey(this.log.id, this.playerId, this.encounter.id)] = this;
  }
}

export interface IStatsSearch {
  spellId: number;
  targetId: number;
}
