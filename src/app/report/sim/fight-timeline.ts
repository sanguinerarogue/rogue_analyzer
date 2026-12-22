import { IFightData } from 'src/app/logs/models/fight-data';
import { ResourceType } from 'src/app/logs/interfaces';
import { RogueSpellData } from 'src/app/logs/models/rogue-spell-data.generated';
import { IGeneratedRank } from 'src/app/logs/models/rogue-spell-data.types';
import { ITalentRanks, ROGUE_TALENT_SPELL_IDS, talentRanks } from 'src/app/logs/models/talent-ids';
import { ComboPointRole, Spell } from 'src/app/logs/models/spell-data';
import { SpellId } from 'src/app/logs/models/spell-id.enum';
import { IAuraState, IRange, ISimState } from 'src/app/report/sim/apl-evaluator';

/** Thistle Tea (item) casts Restore Energy */
const ITEM_SPELLS: { [itemId: number]: number } = { 7676: 9512 };

const STEALTH_ONLY = ['Garrote', 'Ambush', 'CheapShot', 'Premeditation'];
const STEALTH_AURAS = ['Stealth', 'VanishTriggered'];
const FINISHERS = ['Eviscerate', 'Rupture', 'SliceAndDice', 'ExposeArmor', 'KidneyShot', 'DeathMark'];

/** The log can put a debuff up to this many ms before the cast that applied it */
const DEBUFF_SLACK_MS = 5;
/** A debuff that falls off this close (ms) to the target's death or the fight's end was cut short by it */
const CUT_SHORT_MS = 500;

/** Ladder key of every Rogue spell id (any rank). Triggered/aura ladders only claim ids no cast ladder has. */
const LADDER_OF: Map<number, string> = (() => {
  const map = new Map<number, string>();
  const keys = Object.keys(RogueSpellData) as (keyof typeof RogueSpellData)[];
  const ordered = [...keys.filter((k) => !k.endsWith('Triggered')), ...keys.filter((k) => k.endsWith('Triggered'))];
  for (const key of ordered) {
    for (const r of RogueSpellData[key].ranks) {
      if (!map.has(r.id)) map.set(r.id, key);
    }
  }
  return map;
})();

const RANK_OF: Map<number, IGeneratedRank> = new Map(
  Object.values(RogueSpellData).flatMap((l) => l.ranks.map((r) => [r.id, r] as [number, IGeneratedRank])));

/** Same ability for any rank: the WoWSims ladder name, else the spell table's main id, else the id itself. */
export function spellFamily(id: number): string {
  return LADDER_OF.get(id) ?? (Spell.get(id) ? `spell:${Spell.get(id).mainId}` : `id:${id}`);
}

interface IAuraEvent {
  t: number;
  kind: 'apply' | 'refresh' | 'remove';
}

/** One cast as the comparison sees it. */
export interface ITimelineCast {
  castId: number;
  timestamp: number;
  targetId?: number;
  targetInstance?: number;
  energy?: number;
  energyMax?: number;
  comboPoints?: number;
}

/**
 * The fight as the rotation needs it: auras on the player and on targets, cooldowns, costs, talents. Builds an
 * ISimState for "just before cast i", optionally shifted by a second either way (the 1 s tolerance).
 */
export class FightTimeline {
  readonly talents?: ITalentRanks;
  private auras = new Map<string, IAuraEvent[]>();
  private castTimes = new Map<string, number[]>();
  private preparations: number[] = [];
  private costs = new Map<string, number>();
  private usedFamilies = new Set<string>();

  /**
   * @param variables rotation variables forced by the fight's rule layers (src/app/report/rules/fight-rules.ts)
   */
  constructor(private data: IFightData, private casts: ITimelineCast[], private bossIds: number[] = [],
              private variables: Map<string, boolean> = new Map()) {
    this.talents = talentRanks(data.combatant);
    const player = data.playerId;

    for (const e of data.buffs) {
      this.addAura(spellFamily(e.ability.guid), 'self', e.type, e.timestamp);
      this.usedFamilies.add(spellFamily(e.ability.guid));
    }
    for (const e of data.enemyDebuffs) {
      this.addAura(spellFamily(e.ability.guid), `${e.targetID}:${e.targetInstance ?? 0}`, e.type, e.timestamp);
    }
    for (const list of this.auras.values()) list.sort((a, b) => a.t - b.t);

    const costs = new Map<string, number[]>();
    for (const c of data.casts) {
      if (c.type !== 'cast' || c.sourceID !== player) continue;
      const fam = spellFamily(c.ability.guid);
      this.usedFamilies.add(fam);
      if (!this.castTimes.has(fam)) this.castTimes.set(fam, []);
      this.castTimes.get(fam)!.push(c.timestamp);
      if (fam === 'Preparation') this.preparations.push(c.timestamp);
      const cost = c.classResources?.find((r) => r.type === ResourceType.ENERGY)?.cost;
      if (cost !== undefined && cost > 0) {
        if (!costs.has(fam)) costs.set(fam, []);
        costs.get(fam)!.push(cost);
      }
    }
    for (const [fam, list] of costs) {
      list.sort((a, b) => a - b);
      this.costs.set(fam, list[Math.floor(list.length / 2)]);
    }
    for (const list of this.castTimes.values()) list.sort((a, b) => a - b);
  }

  /**
   * The state just before cast `index`, as if it were `shiftSec` later (1) or earlier (-1). Energy moves with the
   * shift at the regen rate; combo points don't. Only what was known before the cast is used for cooldowns.
   */
  stateAt(index: number, shiftSec = 0, pressedCost = 0, unavailable: number[] = []): ISimState {
    const cast = this.casts[index];
    const t = cast.timestamp + shiftSec * 1000;
    const cutoff = Math.min(cast.timestamp, t);
    const target = this.targetKey(index);
    const data = this.data;

    const auraAt = (id: number, onTarget: boolean): IAuraState =>
      this.auraState(spellFamily(id), onTarget ? target : 'self', t, cutoff);
    const anyAura = (families: string[]) => families.some((f) => this.auraState(f, 'self', t, cutoff).active);

    let energy: IRange | undefined;
    if (cast.energy !== undefined) {
      const max = cast.energyMax ?? 100;
      const rate = this.auraState('AdrenalineRush', 'self', t, cutoff).active ? 20 : 10;
      // The player did press the spell, so they had at least its cost (Forever's snapshot can read a little low).
      const base = Math.max(cast.energy, pressedCost);
      const e = Math.max(0, Math.min(max, base + rate * shiftSec));
      energy = { lo: e, hi: e };
    }

    const timeline = this;
    return {
      time: (t - data.start) / 1000,
      remaining: Math.max(0, (data.end - t) / 1000),
      energy,
      energyMax: cast.energyMax ?? 100,
      comboPoints: cast.comboPoints,
      stealthed: anyAura(STEALTH_AURAS),
      ghostlyActive: anyAura(['GhostlyStrikeTriggered']),
      talentRank: (id) => this.talents ? (this.talents.ranks.get(id) ?? 0) : undefined,
      spellKnown: (id) => timeline.spellKnown(id),
      spellCost: (id) => this.costs.get(spellFamily(id)) ?? RANK_OF.get(id)?.energy ?? Spell.get(id)?.energy ?? 0,
      spellCooldown: (id) => timeline.cooldown(id),
      timeToReady: (id) => unavailable.some((u) => spellFamily(u) === spellFamily(id)) ? Infinity :
        timeline.timeToReady(id, t, cutoff),
      onGcd: (id) => {
        const r = RANK_OF.get(id);
        return r ? r.gcdMs > 0 : (Spell.get(id)?.gcd ?? false) && !!LADDER_OF.get(id);
      },
      isFinisher: (id) => FINISHERS.includes(spellFamily(id)) || Spell.get(id)?.role === ComboPointRole.FINISHER,
      needsStealth: (id) => STEALTH_ONLY.includes(spellFamily(id)),
      aura: auraAt,
      itemSpell: (itemId) => {
        const id = ITEM_SPELLS[itemId];
        return id !== undefined && this.usedFamilies.has(spellFamily(id)) ? id : undefined;
      },
      spellName: (id) => spellName(id),
      variableOverrides: this.variables,
      sameSpell: (a, b) => spellFamily(a) === spellFamily(b),
    };
  }

  /** Talent-gated spells need the talent; other Rogue spells are known; racials and items only if used in the fight. */
  spellKnown(id: number): boolean | undefined {
    const fam = spellFamily(id);
    const ladder = (RogueSpellData as any)[fam];
    if (ladder) {
      const talentId = ladder.ranks.map((r: IGeneratedRank) => r.id).find((rid: number) => ROGUE_TALENT_SPELL_IDS.has(rid));
      if (talentId === undefined) return true;
      return this.talents ? (this.talents.ranks.get(talentId) ?? 0) > 0 : undefined;
    }
    return this.usedFamilies.has(fam);
  }

  cooldown(id: number): number {
    const r = RANK_OF.get(id);
    if (r) return Math.max(r.cooldownMs, r.categoryCooldownMs) / 1000;
    return Spell.get(id)?.cooldown ?? 0;
  }

  /**
   * Identifies the cooldown's current ready window before cast `index`: the time of the player's last use (or of a
   * Preparation that reset it since), -1 when unused since the pull. Undefined while it is on cooldown.
   */
  readyWindow(id: number, index: number): number | undefined {
    const t = this.casts[index].timestamp;
    if (this.timeToReady(id, t, t) > 0) return undefined;
    const fam = spellFamily(id);
    let last = -1;
    for (const c of this.castTimes.get(fam) ?? []) {
      if (c >= t) break;
      last = c;
    }
    const prep = fam === 'Preparation' ? undefined : this.preparations.filter((p) => p > last && p < t).pop();
    return prep ?? last;
  }

  /** Seconds until the spell is off cooldown at `t`, from the player's casts before `cutoff`. */
  private timeToReady(id: number, t: number, cutoff: number): number {
    const cd = this.cooldown(id);
    if (cd <= 0) return 0;
    const fam = spellFamily(id);
    const times = this.castTimes.get(fam) ?? [];
    let last: number | undefined;
    for (const c of times) {
      if (c >= cutoff) break;
      last = c;
    }
    if (last === undefined) return 0;
    // Preparation finishes the other Rogue cooldowns (sim: talents_subtlety.go)
    if (fam !== 'Preparation' && this.preparations.some((p) => p > last! && p < cutoff)) return 0;
    return Math.max(0, (last + cd * 1000 - t) / 1000);
  }

  /** The target the rotation looks at: the cast's own, else the last one targeted before it, else the boss. */
  private targetKey(index: number): string {
    for (let i = index; i >= 0; i--) {
      const c = this.casts[i];
      if (c.targetId !== undefined && c.targetId > 0 && c.targetId !== this.data.playerId) {
        return `${c.targetId}:${c.targetInstance ?? 0}`;
      }
    }
    return this.bossIds.length ? `${this.bossIds[0]}:0` : 'none';
  }

  private addAura(fam: string, target: string, type: string, t: number) {
    const kind = type.startsWith('apply') && !type.endsWith('stack') ? 'apply' :
      type.startsWith('refresh') ? 'refresh' :
      type.startsWith('remove') && !type.endsWith('stack') ? 'remove' : undefined;
    if (!kind) return;
    const key = `${fam}|${target}`;
    if (!this.auras.has(key)) this.auras.set(key, []);
    this.auras.get(key)!.push({ t, kind });
  }

  /**
   * Aura state at `t` from the log events before `cutoff` (the cast being judged and its effects are left out). The time
   * left is exact when the next event is the aura's removal. When the aura was refreshed before it ran out, or the
   * target's death or the fight's end cut it short, it is the application's own length when that can be worked out
   * (Slice and Dice, Rupture, Garrote), else only a lower bound.
   */
  private auraState(fam: string, target: string, t: number, cutoff = t): IAuraState {
    const events = this.auras.get(`${fam}|${target}`) ?? [];
    const before = Math.min(t, cutoff) - (target === 'self' ? 0 : DEBUFF_SLACK_MS);
    let i = -1;
    while (i + 1 < events.length && events[i + 1].t < before) i++;

    const off: IAuraState = { active: false, remaining: { lo: 0, hi: 0 } };
    const last = i >= 0 ? events[i] : undefined;
    if (last?.kind === 'remove') return off;
    // No event before t: up only if the first event shows it was already up at the pull.
    if (!last && !(events.length && events[0].kind !== 'apply')) return off;

    const next = events[i + 1];
    const known = last ? this.applicationLength(fam, last.t) : undefined;
    if (known !== undefined && (next?.kind !== 'remove' || this.cutShort(target, next.t))) {
      const left = (last!.t + known * 1000 - t) / 1000;
      return left > 0 ? { active: true, remaining: { lo: left, hi: left } } : off;
    }
    if (!next) return { active: true, remaining: { lo: Math.max(0, (this.data.end - t) / 1000), hi: Infinity } };
    const left = (next.t - t) / 1000;
    // A buff the cast itself uses up (Ghostly Strike's, stealth) is removed at the cast's own timestamp: still up before it.
    if (left < 0 || (left === 0 && !(target === 'self' && next.kind === 'remove'))) return off;
    return next.kind === 'remove' ? { active: true, remaining: { lo: left, hi: left } } :
      { active: true, remaining: { lo: left, hi: Infinity } };
  }

  /**
   * Seconds an application made at `at` lasts, from the player's own cast (combo points spent, talents), as the sim
   * works it out: Slice and Dice (6 + 3 x points) x Improved Slice and Dice; Rupture (3 + points) ticks of 2 s and
   * Garrote 18 s, both longer with Blood Splatter (`Spell.dotTicks`). Undefined for anything else, or when it takes
   * talents the log doesn't have.
   */
  private applicationLength(fam: string, at: number): number | undefined {
    if (fam === 'Garrote') return this.dotLength(SpellId.GARROTE);
    if (fam !== 'SliceAndDice' && fam !== 'Rupture') return undefined;
    const cast = this.casts.find((c) => spellFamily(c.castId) === fam && c.timestamp <= at + 50 && c.timestamp >= at - 300);
    if (cast?.comboPoints === undefined) return undefined;
    if (fam === 'Rupture') return this.dotLength(SpellId.RUPTURE, cast.comboPoints);
    const imp = this.talents?.ranks.get(14165);
    if (imp === undefined) return undefined;
    return (6 + 3 * cast.comboPoints) * (1 + 0.15 * imp);
  }

  private dotLength(id: SpellId, comboPoints?: number): number | undefined {
    if (!this.talents) return undefined;
    const data = Spell.get(id);
    return Spell.dotTicks(data, comboPoints, this.talents.ranks) * data.baseTickTime;
  }

  /** Did a debuff removed at `t` end because its target died or the fight was over? */
  private cutShort(target: string, t: number): boolean {
    if (target === 'self') return false;
    const death = this.data.deaths[target];
    return t >= this.data.end - CUT_SHORT_MS || (death !== undefined && Math.abs(t - death) <= CUT_SHORT_MS);
  }
}

export function spellName(id: number): string {
  const r = RANK_OF.get(id);
  if (r) return r.name.replace(/ [IVX]+$/, '');
  if (id === 9512) return 'Thistle Tea';
  return Spell.get(id)?.name ?? `spell ${id}`;
}
