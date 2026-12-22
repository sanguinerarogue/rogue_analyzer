import { CastDetails } from 'src/app/report/models/cast-details';
import { DamageType, Spell } from 'src/app/logs/models/spell-data';
import { SpellId } from 'src/app/logs/models/spell-id.enum';
import { HitType } from 'src/app/logs/models/hit-type.enum';
import { IInterruptData } from 'src/app/logs/interfaces';
import { SimVerdict } from 'src/app/report/sim/sim-compare';

/**
 * Cast list flags (M4): plain facts about a cast that are worth a look. They are not the sim comparison (M5);
 * nothing here says what should have been pressed instead. Rules and thresholds are listed in docs/RULES.md.
 */
export enum FlagSeverity {
  INFO = 0,
  NOTICE = 1,
  WARNING = 2,
}

export enum FlagKind {
  WASTED_COMBO_POINTS = 'wasted-cp',
  LOW_COMBO_FINISHER = 'low-cp',
  ENERGY_CAPPED = 'energy-cap',
  CLIPPED_DOT = 'clipped',
  MISSING_TICKS = 'missing-ticks',
  FAILED = 'failed',
  GAP = 'gap',
  PARRIED_MELEE = 'parried',
  INTERRUPT = 'interrupt',
  UNRESOLVED = 'unresolved',
}

export interface ICastFlag {
  kind: FlagKind;
  severity: FlagSeverity;
  /** Short label for the list */
  label: string;
  /** One sentence for the details */
  detail: string;
}

export const CAST_FLAG_RULES = {
  maxComboPoints: 5,
  /** Damage finishers flagged below this many combo points */
  finisherMinComboPoints: 5,
  /** Gap (ms) from one GCD cast to the next before it is listed */
  gapMs: 5000,
  /** A gap counts as "no auto-attacks" when this share of it had none */
  gapNoMeleeShare: 0.5,
  /** Spacing (ms) between swings beyond which there were no auto-attacks (mirrors the scorecard's 2 s floor) */
  meleeGapMinMs: 2000,
  meleeGapFactor: 2.5,
  /** Energy at the cap within this long after Thistle Tea isn't flagged */
  thistleTeaGraceMs: 2000,
  /** An interrupt event this soon after a Kick belongs to it */
  interruptWindowMs: 500,
};

/** Finishers that deal damage; their value grows with combo points. Slice and Dice, Expose Armor and Kidney Shot are left out. */
const DAMAGE_FINISHERS = [SpellId.EVISCERATE, SpellId.RUPTURE, SpellId.DEATH_MARK];

export interface IFlagContext {
  /** Timestamps of the player's auto-attack swings (any outcome), sorted */
  swings: number[];
  /** Timestamps of the player's auto-attacks that were parried, sorted */
  parries?: number[];
  /** The player's successful interrupts */
  interrupts?: IInterruptData[];
  /** Fight end, or the boss's death */
  end: number;
}

/** Set `flags` on every cast, most severe first. Casts must be in time order. */
export function flagCasts(casts: CastDetails[], ctx: IFlagContext) {
  const firstGcd = casts.findIndex((c) => c.gcd > 0);

  casts.forEach((cast, i) => {
    const flags: ICastFlag[] = [];
    const data = Spell.get(cast.spellId);

    // Builders that award combo points by themselves (not Shank, whose points come from Boot Knife), as on the scorecard.
    if ((data?.comboPoints ?? 0) > 0 && cast.comboPoints === CAST_FLAG_RULES.maxComboPoints) {
      flags.push({
        kind: FlagKind.WASTED_COMBO_POINTS, severity: FlagSeverity.WARNING, label: 'Builder at 5 CP',
        detail: `Pressed at ${CAST_FLAG_RULES.maxComboPoints} combo points: the points it awards are lost.`,
      });
    }

    // Only when it goes against the rotation: some rotations use finishers below 5 points (the owner, 2026-12-12).
    if (DAMAGE_FINISHERS.includes(cast.spellId) && cast.comboPoints !== undefined &&
        cast.comboPoints < CAST_FLAG_RULES.finisherMinComboPoints && cast.sim?.verdict === SimVerdict.DIFFER) {
      flags.push({
        kind: FlagKind.LOW_COMBO_FINISHER, severity: FlagSeverity.NOTICE, label: `${cast.name} at ${cast.comboPoints} CP`,
        detail: `Finisher used at ${cast.comboPoints} combo point${cast.comboPoints === 1 ? '' : 's'}, where the sim ` +
          `would ${cast.sim.wantedName === 'Wait' ? (cast.sim.waitLabel ?? 'Wait').replace(/^./, (c) => c.toLowerCase()) : `press ${cast.sim.wantedName}`}.`,
      });
    }

    if (data?.unresolved) {
      flags.push({
        kind: FlagKind.UNRESOLVED, severity: FlagSeverity.INFO, label: 'Unresolved',
        detail: 'Not in the Rogue spell table: listed, but not analysed or judged.',
      });
    }

    if (cast.spellId === SpellId.KICK && ctx.interrupts) {
      const hit = ctx.interrupts.find((e) => e.timestamp >= cast.castEnd - 50 &&
        e.timestamp <= cast.castEnd + CAST_FLAG_RULES.interruptWindowMs);
      flags.push(hit ? {
        kind: FlagKind.INTERRUPT, severity: FlagSeverity.INFO, label: `Interrupted ${hit.extraAbility?.name ?? 'a cast'}`,
        detail: `Kick interrupted ${hit.extraAbility?.name ?? 'a cast'}.`,
      } : {
        kind: FlagKind.INTERRUPT, severity: FlagSeverity.INFO, label: 'No interrupt',
        detail: 'Kick didn\'t interrupt anything.',
      });
    }

    const parried = parriedSince(casts, i, ctx);
    if (parried > 0) {
      flags.push({
        kind: FlagKind.PARRIED_MELEE, severity: FlagSeverity.WARNING, label: `Melee parried ×${parried}`,
        detail: `${parried} auto-attack${parried === 1 ? ' was' : 's were'} parried since the previous GCD cast: ` +
          `standing in front of the target (attacks from behind can't be parried).`,
      });
    }

    // At the cap when pressed: regen was being lost. Left out: the opener (everyone starts full) and the cast right
    // after Thistle Tea, which fills energy by itself.
    if (i !== firstGcd && !afterThistleTea(casts, i) && cast.energy !== undefined && cast.energyMax && (cast.energyCost ?? 0) > 0 &&
        cast.energy >= cast.energyMax) {
      flags.push({
        kind: FlagKind.ENERGY_CAPPED, severity: FlagSeverity.NOTICE, label: 'Energy capped',
        detail: `Pressed at ${cast.energy}/${cast.energyMax} energy: regen was lost before this cast.`,
      });
    }

    if (cast.clippedPreviousCast) {
      flags.push({
        kind: FlagKind.CLIPPED_DOT, severity: FlagSeverity.WARNING, label: 'Clipped',
        detail: `Refreshed with ${cast.clippedTicks} tick${cast.clippedTicks === 1 ? '' : 's'} of the previous ${cast.name} left.`,
      });
    }

    if (data?.damageType === DamageType.DOT && !cast.failed && cast.maxInstances > 0 && cast.hits < cast.maxInstances &&
        !cast.clippedPreviousCast && !cast.truncated && !nextOnTargetClipped(casts, i)) {
      flags.push({
        kind: FlagKind.MISSING_TICKS, severity: FlagSeverity.NOTICE, label: `${cast.hits}/${cast.maxInstances} ticks`,
        detail: `Dealt ${cast.hits} of ${cast.maxInstances} ticks.`,
      });
    }

    if (cast.failed && cast.hitType !== HitType.NONE) {
      flags.push({
        kind: FlagKind.FAILED, severity: FlagSeverity.NOTICE, label: cast.failedLabel ?? 'Failed',
        detail: `${cast.failedLabel}: the cast did no damage.`,
      });
    }

    const gap = gapAfter(casts, i, ctx);
    if (gap) {
      flags.push(gap);
    }

    cast.flags = flags.sort((a, b) => b.severity - a.severity);
  });
}

/** Parried auto-attacks after the previous GCD cast, up to and including this one (GCD casts only). */
function parriedSince(casts: CastDetails[], index: number, ctx: IFlagContext): number {
  const cast = casts[index];
  if (!ctx.parries?.length || cast.gcd === 0) {
    return 0;
  }
  let prev: CastDetails | undefined;
  for (let j = index - 1; j >= 0; j--) {
    if (casts[j].gcd > 0) { prev = casts[j]; break; }
  }
  const from = prev ? prev.castEnd : -Infinity;
  return ctx.parries.filter((t) => t > from && t <= cast.castEnd).length;
}

function afterThistleTea(casts: CastDetails[], index: number) {
  const cast = casts[index];
  return casts.slice(0, index).some((c) =>
    c.spellId === SpellId.THISTLE_TEA && cast.castStart - c.castEnd <= CAST_FLAG_RULES.thistleTeaGraceMs);
}

/** The ticks a DoT lost to the next cast clipping it are reported on that cast, not here. */
function nextOnTargetClipped(casts: CastDetails[], index: number) {
  const cast = casts[index];
  const next = casts.slice(index + 1).find((c) => c.spellId === cast.spellId && c.hasSameTarget(cast) && !c.failed);
  return !!next?.clippedPreviousCast;
}

/**
 * A long wait from this GCD cast to the next, split by whether auto-attacks continued (pooling, or a choice) or
 * stopped (out of range or moving), as docs/SCOPE.md asks.
 */
function gapAfter(casts: CastDetails[], index: number, ctx: IFlagContext): ICastFlag | undefined {
  const cast = casts[index];
  if (cast.gcd === 0) {
    return undefined;
  }
  const next = casts.slice(index + 1).find((c) => c.gcd > 0);
  const until = next ? next.castStart : undefined;
  if (until === undefined) {
    return undefined;
  }

  const gap = until - cast.castEnd;
  if (gap < CAST_FLAG_RULES.gapMs) {
    return undefined;
  }

  const noMelee = meleeless(ctx.swings, cast.castEnd, until);
  const secs = (gap / 1000).toFixed(1);
  if (noMelee / gap >= CAST_FLAG_RULES.gapNoMeleeShare) {
    return {
      kind: FlagKind.GAP, severity: FlagSeverity.NOTICE, label: `${secs}s gap, no melee`,
      detail: `${secs}s to the next cast and no auto-attacks for ${(noMelee / 1000).toFixed(1)}s of it (out of range or moving?).`,
    };
  }
  return {
    kind: FlagKind.GAP, severity: FlagSeverity.INFO, label: `${secs}s gap`,
    detail: `${secs}s to the next cast; auto-attacks continued (pooling or a choice).`,
  };
}

/**
 * Time in [from, to] with no auto-attacks: a stretch between two swings (or the gap's edges, when there is no swing
 * beyond them) longer than the limit counts, clipped to [from, to].
 */
export function meleeless(swings: number[], from: number, to: number): number {
  const spacings = swings.slice(1).map((t, i) => t - swings[i]).filter((d) => d > 0).sort((a, b) => a - b);
  const usual = spacings.length ? spacings[Math.floor(spacings.length / 2)] : 0;
  const limit = Math.max(CAST_FLAG_RULES.meleeGapMinMs, usual * CAST_FLAG_RULES.meleeGapFactor);

  const before = swings.filter((t) => t <= from).pop();
  const after = swings.find((t) => t >= to);
  const points = [before ?? from, ...swings.filter((t) => t > from && t < to), after ?? to];

  let none = 0;
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1], points[i]];
    if (b - a > limit) {
      none += Math.max(0, Math.min(b, to) - Math.max(a, from));
    }
  }
  return none;
}
