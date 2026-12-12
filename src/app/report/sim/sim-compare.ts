import apl from '../../../../notes/wowsims/rogue-default.apl.json';
import { IFightData } from 'src/app/logs/models/fight-data';
import { CastDetails } from 'src/app/report/models/cast-details';
import { Spell } from 'src/app/logs/models/spell-data';
import { SpellId } from 'src/app/logs/models/spell-id.enum';
import { AplEvaluator, IAplDecision, IAplRotation } from 'src/app/report/sim/apl-evaluator';
import { FightTimeline, spellFamily, spellName } from 'src/app/report/sim/fight-timeline';

/**
 * Sim comparison (M5, docs/SCOPE.md version 1 item 2): at every on-GCD cast, rebuild the fight state and ask the
 * WoWSims Forever rotation file what it would have pressed. Rules in docs/RULES.md ("Sim comparison").
 */
export enum SimVerdict {
  MATCH = 'match',
  DIFFER = 'differ',
  CANT_JUDGE = 'cant-judge',
  NOT_JUDGED = 'not-judged',
}

export interface ISimComparison {
  verdict: SimVerdict;
  /** The spell the sim wanted (differ), as a Rogue spell table id when there is one */
  wantedId?: number;
  wantedName?: string;
  /** Row of the rotation that decided */
  row?: number;
  /** One sentence for the cast's details */
  reason: string;
  /** Off-GCD spells the sim would have used first */
  alsoUsed: string[];
  /** Matched only with the 1 s tolerance */
  withinTolerance?: boolean;
  /**
   * Differ only because a long cooldown was ready (the sim presses it first): with those cooldowns set aside, the
   * cast matches the rest of the rotation.
   */
  heldCooldowns?: string[];
}

export const SIM_RULES = {
  /** Same decision within this many seconds counts as a match (docs/SCOPE.md: energy ticks, reaction time) */
  toleranceSec: 1,
  /** Cooldowns at least this long (s) count as "held" when the only difference is that one of them was ready */
  heldCooldownSec: 60,
};

/** Casts that aren't part of a damage rotation; pressing them isn't judged (the owner, 2026-12-12). */
const UTILITY = [
  SpellId.BLIND, SpellId.DISTRACT, SpellId.EVASION, SpellId.FEINT, SpellId.GOUGE, SpellId.KICK, SpellId.SAP,
  SpellId.SPRINT, SpellId.STEALTH, SpellId.REDIRECT, SpellId.KIDNEY_SHOT, SpellId.CHEAP_SHOT,
];

let evaluator: AplEvaluator | undefined;
export function defaultEvaluator() {
  evaluator ??= new AplEvaluator(apl as unknown as IAplRotation);
  return evaluator;
}

/** Set `sim` on every cast. Casts must be in time order. */
export function compareWithSim(casts: CastDetails[], data: IFightData, bossIds: number[],
                               rotation: AplEvaluator = defaultEvaluator()) {
  const timeline = new FightTimeline(data, casts.map((c) => ({
    castId: c.castId,
    timestamp: c.castStart,
    targetId: c.targetId,
    targetInstance: c.targetInstance,
    energy: c.energy,
    energyMax: c.energyMax,
    comboPoints: c.comboPoints,
  })), bossIds);

  casts.forEach((cast, i) => cast.sim = judge(cast, i, timeline, rotation));
}

function judge(cast: CastDetails, index: number, timeline: FightTimeline, rotation: AplEvaluator): ISimComparison {
  const data = Spell.get(cast.spellId);
  if (data?.unresolved) {
    return { verdict: SimVerdict.NOT_JUDGED, reason: 'Unresolved: not in the Rogue spell table, so not judged.', alsoUsed: [] };
  }
  if (!data?.gcd) {
    return { verdict: SimVerdict.NOT_JUDGED, reason: 'Off the global cooldown: not part of the GCD comparison.', alsoUsed: [] };
  }
  if (UTILITY.includes(cast.spellId)) {
    return { verdict: SimVerdict.NOT_JUDGED, reason: 'Utility, not part of the damage rotation.', alsoUsed: [] };
  }

  const pressed = spellFamily(cast.castId);
  const cost = cast.energyCost ?? 0;
  const tol = SIM_RULES.toleranceSec;
  const names = (d: IAplDecision) => d.alsoUsed.map(spellName);
  const isPressed = (d: IAplDecision) => d.kind === 'cast' && d.spellId !== undefined && spellFamily(d.spellId) === pressed;

  /** The sim's pick now, then a second earlier and later (the tolerance); the first that matches, else the pick now. */
  const decide = (held: number[]): { d: IAplDecision; shift: number } => {
    const now = rotation.decide(timeline.stateAt(index, 0, cost, held));
    if (isPressed(now)) return { d: now, shift: 0 };
    for (const shift of [-tol, tol]) {
      const d = rotation.decide(timeline.stateAt(index, shift, cost, held));
      if (isPressed(d)) return { d, shift };
    }
    return { d: now, shift: 0 };
  };

  const first = decide([]);
  const now = first.d;
  if (isPressed(now)) {
    return first.shift === 0 ?
      { verdict: SimVerdict.MATCH, row: now.row, reason: `Rotation row ${now.row}: ${now.condition}.`, alsoUsed: names(now) } :
      {
        verdict: SimVerdict.MATCH, row: now.row, withinTolerance: true, alsoUsed: names(now),
        reason: `The sim makes this press ${tol} s ${first.shift < 0 ? 'earlier' : 'later'} (row ${now.row}: ${now.condition}).`,
      };
  }

  if (now.kind === 'unknown') {
    return { verdict: SimVerdict.CANT_JUDGE, row: now.row, reason: `Can't judge: the log doesn't tell ${now.reason}.`, alsoUsed: [] };
  }

  const also = names(now);
  const before = also.length ? ` after ${also.join(', ')}` : '';
  if (now.kind === 'wait') {
    return {
      verdict: SimVerdict.DIFFER, wantedName: 'Wait', alsoUsed: also,
      reason: `The sim would wait here${before}: ${now.reason}.`,
    };
  }

  const wanted = now.spellId!;
  const result: ISimComparison = {
    verdict: SimVerdict.DIFFER, wantedId: Spell.get(wanted)?.mainId ?? wanted, wantedName: spellName(wanted), row: now.row,
    alsoUsed: also, reason: `The sim would press ${spellName(wanted)}${before} (row ${now.row}: ${now.condition}).`,
  };

  // A long cooldown that was ready (Adrenaline Rush, or Vanish for Garrote) makes every cast differ until it is
  // pressed. Set those aside and see whether the cast matches the rest of the rotation.
  const held: number[] = [];
  let rest = now;
  while (rest.kind === 'cast' && !isPressed(rest) && held.length < 4) {
    const cooldowns = [rest.spellId!, ...rest.alsoUsed]
      .filter((id) => timeline.cooldown(id) >= SIM_RULES.heldCooldownSec && !held.includes(id));
    if (cooldowns.length === 0) break;
    held.push(...cooldowns);
    rest = decide(held).d;
  }
  if (held.length > 0) {
    const heldNames = [...new Set(held.map(spellName))];
    if (isPressed(rest)) {
      result.heldCooldowns = heldNames;
      result.reason = `${heldNames.join(' and ')} ready: the sim would use ${heldNames.length > 1 ? 'them' : 'it'} first ` +
        `(row ${now.row}: ${now.condition}). Apart from that, ${cast.name} matches the rotation (row ${rest.row}).`;
    } else if (rest.kind === 'cast' && spellFamily(rest.spellId!) !== spellFamily(wanted)) {
      result.reason += ` Setting ${heldNames.join(' and ')} aside, it would press ${spellName(rest.spellId!)} (row ${rest.row}).`;
    }
  }
  return result;
}
