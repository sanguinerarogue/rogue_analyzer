import { DamageInstance } from 'src/app/report/models/damage-instance';
import { HitType, isFailedHit } from 'src/app/logs/models/hit-type.enum';
import { IAbilityData } from 'src/app/logs/interfaces';
import { SpellId } from 'src/app/logs/models/spell-id.enum';
import { IBuffDetails } from 'src/app/logs/models/buff-data';
import { AuraId } from 'src/app/logs/models/aura-id.enum';
import { ComboPointRole, DamageType, Spell } from 'src/app/logs/models/spell-data';
import type { ICastFlag } from 'src/app/report/analysis/cast-flags';
import type { ISimComparison } from 'src/app/report/sim/sim-compare';

const FAILED_LABELS: {[hitType: number]: string} = {
  [HitType.MISS]: 'Miss',
  [HitType.DODGE]: 'Dodge',
  [HitType.PARRY]: 'Parry',
  [HitType.DEFLECT]: 'Deflect',
  [HitType.IMMUNE]: 'Immune',
  [HitType.EVADE]: 'Evade',
  [HitType.RESIST]: 'Resist'
};

export class CastDetails {
  spellId: SpellId; // the main ID for the spell (i.e. the max rank spell ID)
  castId: SpellId; // the actual spell ID in the log
  name: string;
  icon?: string;
  rank: number|undefined;
  downranked: boolean;
  castStart: number;
  castEnd: number;
  castTimeMs: number; // in ms, from start/end events
  sourceId: number;
  targetId: number;
  targetInstance: number;
  allTargets: number[] = [];
  hitType!: HitType;
  instances: DamageInstance[] = [];
  buffs: IBuffDetails[] = [];
  totalDamage = 0;
  totalAbsorbed = 0;
  totalResisted = 0;
  hits = 0;
  crits = 0;
  attackPower = 0;

  // for DoTs (spells with multiple damage ticks), did this cast clip a previous cast
  clippedPreviousCast = false;
  clippedTicks = 0;

  // latency between casts, based on cast start/end and the GCD
  nextCastLatency?: number;

  // for DoTs, downtime between last tick and first tick of this cast
  dotDowntime?: number;

  // for spells with a cooldown, delta from the point the spell was off cooldown until this cast started
  timeOffCooldown?: number;

  // damage truncated by death of mob?
  truncated = false;

  gcd = 0;

  // --- Resources (M4) ---
  /** Energy when pressed, from the cast event (undefined if the log has none). */
  energy?: number;
  /** Energy the cast cost, from the cast event. */
  energyCost?: number;
  /** Energy cap at the time, from the cast event. */
  energyMax?: number;
  /** Combo points just before the cast: the points a finisher spends. */
  comboPoints?: number;

  /** Damage instances this cast should deal (DoTs: ticks, from combo points spent for Rupture). */
  maxInstances = 0;
  /** How long this cast's damage can last, in seconds (0 = unbounded). */
  maxDuration = 0;

  /** Things worth a look in the cast list (M4), most severe first. */
  flags: ICastFlag[] = [];

  /** What the WoWSims Forever rotation would have pressed here (M5). Unset when the fight data is missing. */
  sim?: ISimComparison;

  private _summaryBuffs!: IBuffDetails[];
  private _detailBuffs!: IBuffDetails[];

  constructor(params: ICastDetailsParams) {
    this.castId = params.castId;
    this.spellId = params.spellId;
    this.rank = params.rank;
    this.downranked = params.downranked;
    this.name = params.ability.name;
    this.icon = params.ability.abilityIcon;

    this.sourceId = params.sourceId;
    this.targetId = params.targetId;
    this.targetInstance = params.targetInstance;
    this.castStart = params.castStart;
    this.castEnd = params.castEnd;
    this.castTimeMs = params.castEnd - params.castStart;

    this.buffs = params.buffs;
    this.attackPower = params.attackPower;
    this.gcd = params.gcd;

    const data = Spell.get(params.spellId);
    this.maxInstances = data?.maxDamageInstances ?? 0;
    this.maxDuration = data?.maxDuration ?? 0;
  }

  /**
   * Record combo points before the cast. For DoTs whose length depends on combo points (Rupture) or a talent (Blood
   * Splatter: Rupture and Garrote), this also sets the ticks and duration expected from this cast.
   * @param talents talent spell id -> points
   */
  setComboPoints(points: number | undefined, talents?: Map<number, number>) {
    this.comboPoints = points;
    const data = Spell.get(this.spellId);
    if (data?.damageType === DamageType.DOT && (data.ticksPerComboPoint || data.talentTicks)) {
      const ticks = Spell.dotTicks(data, points, talents);
      this.maxInstances = ticks;
      this.maxDuration = ticks * data.baseTickTime;
    }
  }

  get isFinisher() {
    return Spell.get(this.spellId)?.role === ComboPointRole.FINISHER;
  }

  get isBuilder() {
    return Spell.get(this.spellId)?.role === ComboPointRole.BUILDER;
  }

  setInstances(instances: DamageInstance[]) {
    this.instances = instances;

    let hits = 0, crits = 0, damage = 0, absorbed = 0, resisted = 0, targets = [];
    for (const next of instances) {
      damage += next.amount;
      absorbed += next.absorbed;
      resisted += next.resisted;
      targets.push(next.targetId);

      if (!isFailedHit(next.hitType)) {
        hits++;
      }

      if ([HitType.CRIT, HitType.CRIT_PARTIAL_RESIST].includes(next.hitType)) {
        crits++;
      }
    }

    this.totalDamage = damage + absorbed;
    this.totalAbsorbed = absorbed;
    this.totalResisted = resisted;
    this.hits = hits;
    this.crits = crits;
    this.allTargets = [... new Set(targets)];
    this.setHitType();
  }

  get failed() {
    return isFailedHit(this.hitType);
  }

  /** "Miss", "Dodge", "Parry", "Resist", "Immune" or "Evade" for a cast that did nothing; else undefined. */
  get failedLabel(): string|undefined {
    return this.failed ? FAILED_LABELS[this.hitType] : undefined;
  }

  get resisted() {
    return this.hitType === HitType.RESIST;
  }

  get immune() {
    return this.hitType === HitType.IMMUNE;
  }

  get crit() {
    return this.hitType === HitType.CRIT || this.hitType === HitType.CRIT_PARTIAL_RESIST;
  }

  hasSameTarget(other: CastDetails) {
    return other.targetId === this.targetId && other.targetInstance === this.targetInstance;
  }

  get lastDamageTimestamp() {
    if (this.instances.length === 0) {
      return undefined;
    }

    return this.instances[this.instances.length - 1].timestamp;
  }

  get summaryBuffs() {
    if (this._summaryBuffs === undefined) {
      this._summaryBuffs = this.buffs.filter((buff) => buff.summaryIcon);
    }

    return this._summaryBuffs;
  }

  get detailBuffs() {
    if (this._detailBuffs === undefined) {
      this._detailBuffs = this.buffs.filter((buff) => buff.detailsIcon);
    }

    return this._detailBuffs;
  }

  hasBuff(id: AuraId) {
    return this.buffs.some((b) => b.mainId === id);
  }

  addBuff(buff: IBuffDetails) {
    this.buffs.push(buff);
  }

  removeBuff(id: AuraId) {
    const index = this.buffs.findIndex((b) => b.mainId === id);
    if (index < 0) {
      return;
    }

    this.buffs.splice(index, 1);
  }

  private setHitType() {
    if (this.instances.length > 0) {
      const types = new Set(this.instances.map((i) => i.hitType));
      if (types.size > 1) {
        if (this.totalDamage > 0) {
          this.hitType = HitType.HIT;
        } else {
          this.hitType = HitType.NONE;
        }
      } else {
        this.hitType = types.values().next().value!;
      }
    }

    else {
      // we cast but nothing ever happened (dead before any ticks? clipped?)
      this.hitType = HitType.NONE;
    }
  }
}

interface ICastDetailsParams {
  castId: SpellId;
  rank: number|undefined;
  downranked: boolean;
  spellId: SpellId;
  ability: IAbilityData;
  sourceId: number,
  targetId: number;
  targetInstance: number;
  castStart: number;
  castEnd: number;
  attackPower: number;
  gcd: number;
  buffs: IBuffDetails[];
}
