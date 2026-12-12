import { DamageType, Spell } from 'src/app/logs/models/spell-data';
import { spellFamily, spellName } from 'src/app/report/sim/fight-timeline';
import { ISimComparison, SimVerdict } from 'src/app/report/sim/sim-compare';

/**
 * Biggest losses (M6, docs/SCOPE.md version 1 item 3): the casts that differ from the sim, ranked by estimated damage
 * lost. Damage lost = average damage per cast, in this fight, of the ability the sim wanted minus that of the ability
 * pressed (docs/SCOPE.md decision 3: no sim reruns). Rules in docs/RULES.md ("Biggest losses").
 */
export const LOSS_RULES = {
  /** How many groups are called out as the top fixes */
  topFixes: 3,
};

/** The fields of a cast this needs (CastDetails has them all). */
export interface ILossCast {
  castId: number;
  name: string;
  castStart: number;
  totalDamage: number;
  sim?: ISimComparison;
}

/** One kind of deviation: pressed X when the sim wanted Y. */
export interface ILossGroup {
  key: string;
  pressedName: string;
  wantedName: string;
  /** Off-GCD spells the sim would have used first (Cold Blood…), in any of the casts */
  alsoUsed: string[];
  count: number;
  /** Average damage per cast of each, in this fight */
  pressedAverage: number;
  wantedAverage: number;
  /** Estimated damage lost per cast and in all */
  perCast: number;
  total: number;
  /** Cast times (ms timestamps) */
  times: number[];
}

/** A deviation the formula can't put a number on, by reason. */
export interface IUncostedGroup {
  reason: string;
  count: number;
  /** "Pressed → wanted" pairs with how often, most frequent first */
  examples: string[];
}

export interface IBiggestLosses {
  /** Costed groups, biggest total first */
  groups: ILossGroup[];
  uncosted: IUncostedGroup[];
  totalLost: number;
  /** All casts that differ from the sim */
  differCount: number;
  /** The player's damage in the fight, for scale (undefined when not known) */
  playerDamage?: number;
}

export enum UncostedReason {
  HELD = 'Only a long cooldown was held: the press itself matches the rotation. Cooldown use is graded on the scorecard',
  WAIT = 'The sim would have waited (pooled energy) instead: no ability to compare with',
  NEVER_PRESSED = 'The wanted ability was never pressed in this fight, so it has no average damage',
  NO_DAMAGE = 'The wanted ability does no damage by itself (Slice and Dice, cooldowns…)',
  NOT_LESS = 'The pressed ability averages as much damage per cast as the wanted one, so the formula shows no loss',
}

export function buildBiggestLosses(casts: ILossCast[], playerDamage?: number): IBiggestLosses {
  // Average damage per cast of every ability (all ranks together), over all of the player's casts of it in the fight.
  const sums = new Map<string, { damage: number; casts: number }>();
  for (const c of casts) {
    const fam = spellFamily(c.castId);
    const s = sums.get(fam) ?? { damage: 0, casts: 0 };
    s.damage += c.totalDamage;
    s.casts++;
    sums.set(fam, s);
  }
  const average = (fam: string) => {
    const s = sums.get(fam);
    return s && s.casts > 0 ? s.damage / s.casts : undefined;
  };

  const groups = new Map<string, ILossGroup>();
  const uncosted = new Map<UncostedReason, Map<string, number>>();
  const skip = (reason: UncostedReason, pair: string) => {
    const m = uncosted.get(reason) ?? new Map<string, number>();
    m.set(pair, (m.get(pair) ?? 0) + 1);
    uncosted.set(reason, m);
  };

  let differCount = 0;
  for (const c of casts) {
    const sim = c.sim;
    if (sim?.verdict !== SimVerdict.DIFFER) continue;
    differCount++;
    const pressedName = spellName(c.castId);
    const pair = `${pressedName} → ${sim.wantedName ?? '?'}`;

    if (sim.heldCooldowns?.length) { skip(UncostedReason.HELD, pair); continue; }
    if (sim.wantedId === undefined) { skip(UncostedReason.WAIT, pair); continue; }

    const pressedFam = spellFamily(c.castId), wantedFam = spellFamily(sim.wantedId);
    if (Spell.get(sim.wantedId)?.damageType === DamageType.NONE) { skip(UncostedReason.NO_DAMAGE, pair); continue; }
    const wantedAverage = average(wantedFam);
    if (wantedAverage === undefined) { skip(UncostedReason.NEVER_PRESSED, pair); continue; }
    const pressedAverage = average(pressedFam) ?? 0;
    const perCast = wantedAverage - pressedAverage;
    if (perCast <= 0) { skip(UncostedReason.NOT_LESS, pair); continue; }

    const key = `${pressedFam}>${wantedFam}`;
    const g = groups.get(key) ?? {
      key, pressedName, wantedName: sim.wantedName ?? spellName(sim.wantedId), alsoUsed: [], count: 0,
      pressedAverage, wantedAverage, perCast, total: 0, times: [],
    };
    g.count++;
    g.total += perCast;
    g.times.push(c.castStart);
    for (const a of sim.alsoUsed) if (!g.alsoUsed.includes(a)) g.alsoUsed.push(a);
    groups.set(key, g);
  }

  const sorted = [...groups.values()].sort((a, b) => b.total - a.total);
  return {
    groups: sorted,
    uncosted: [...uncosted.entries()].map(([reason, pairs]) => ({
      reason,
      count: [...pairs.values()].reduce((a, b) => a + b, 0),
      examples: [...pairs.entries()].sort((a, b) => b[1] - a[1]).map(([p, n]) => `${p} ×${n}`),
    })).sort((a, b) => b.count - a.count),
    totalLost: sorted.reduce((a, g) => a + g.total, 0),
    differCount,
    playerDamage,
  };
}
