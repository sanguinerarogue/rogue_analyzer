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
}

export const SIM_RULES = {
  /** Same decision within this many seconds counts as a match (docs/SCOPE.md: energy ticks, reaction time) */
  toleranceSec: 1,
};

/** Casts that aren't part of a damage rotation; pressing them isn't judged. */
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
  if (!data?.gcd) {
    return { verdict: SimVerdict.NOT_JUDGED, reason: 'Off the global cooldown: not part of the GCD comparison.', alsoUsed: [] };
  }
  if (UTILITY.includes(cast.spellId)) {
    return { verdict: SimVerdict.NOT_JUDGED, reason: 'Utility, not part of the damage rotation.', alsoUsed: [] };
  }

  const pressed = spellFamily(cast.castId);
  const cost = cast.energyCost ?? 0;
  const tol = SIM_RULES.toleranceSec;
  const now = rotation.decide(timeline.stateAt(index, 0, cost));
  const names = (d: IAplDecision) => d.alsoUsed.map(spellName);
  const isPressed = (d: IAplDecision) => d.kind === 'cast' && d.spellId !== undefined && spellFamily(d.spellId) === pressed;

  if (isPressed(now)) {
    return { verdict: SimVerdict.MATCH, row: now.row, reason: `Rotation row ${now.row}: ${now.condition}.`, alsoUsed: names(now) };
  }

  // Same decision within the tolerance: a second earlier (less energy, timers further out) or later.
  for (const shift of [-tol, tol]) {
    const d = rotation.decide(timeline.stateAt(index, shift, cost));
    if (isPressed(d)) {
      return {
        verdict: SimVerdict.MATCH, row: d.row, withinTolerance: true, alsoUsed: names(d),
        reason: `The sim makes this press ${tol} s ${shift < 0 ? 'earlier' : 'later'} (row ${d.row}: ${d.condition}).`,
      };
    }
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
  const wantedId = Spell.get(wanted)?.mainId ?? wanted;
  return {
    verdict: SimVerdict.DIFFER, wantedId, wantedName: spellName(wanted), row: now.row, alsoUsed: also,
    reason: `The sim would press ${spellName(wanted)}${before} (row ${now.row}: ${now.condition}).`,
  };
}
