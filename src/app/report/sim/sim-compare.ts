import apl from '../../../../notes/wowsims/rogue-default.apl.json';
import { IFightData } from 'src/app/logs/models/fight-data';
import { CastDetails } from 'src/app/report/models/cast-details';
import { Spell } from 'src/app/logs/models/spell-data';
import { SpellId } from 'src/app/logs/models/spell-id.enum';
import { AplEvaluator, IAplDecision, IAplRotation } from 'src/app/report/sim/apl-evaluator';
import { FightTimeline, spellFamily, spellName } from 'src/app/report/sim/fight-timeline';
import { defaultRules, IFightRules } from 'src/app/report/rules/fight-rules';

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
  /**
   * What a "Wait" is for, when the sim's next press is another spell: "Pool for Ghostly Strike" when that spell is off
   * cooldown (saving energy, or for the right moment), "Wait for Shank" when it isn't.
   */
  waitLabel?: string;
  /** Matched only with the 1 s tolerance */
  withinTolerance?: boolean;
  /**
   * Deferrable cooldowns that were ready and that the rotation would have used here (the first cast of each ready
   * window only). The verdict itself is the rest of the rotation's, with them set aside; the scorecard lists them once.
   */
  heldCooldowns?: string[];
}

export const SIM_RULES = {
  /** Same decision within this many seconds counts as a match (docs/SCOPE.md: energy ticks, reaction time) */
  toleranceSec: 1,
  /** When the sim waits, look this many seconds ahead for what it is waiting for */
  waitLookaheadSec: 5,
};

let evaluator: AplEvaluator | undefined;
export function defaultEvaluator() {
  evaluator ??= new AplEvaluator(apl as unknown as IAplRotation);
  return evaluator;
}

/** Set `sim` on every cast. Casts must be in time order. */
export function compareWithSim(casts: CastDetails[], data: IFightData, bossIds: number[],
                               rules: IFightRules = defaultRules(), rotation: AplEvaluator = defaultEvaluator()) {
  const timeline = new FightTimeline(data, casts.map((c) => ({
    castId: c.castId,
    timestamp: c.castStart,
    targetId: c.targetId,
    targetInstance: c.targetInstance,
    energy: c.energy,
    energyMax: c.energyMax,
    comboPoints: c.comboPoints,
  })), bossIds, rules.variables);

  const flagged = new Map<string, number>();
  casts.forEach((cast, i) => cast.sim = judge(cast, i, timeline, rotation, rules, flagged));
}

function judge(cast: CastDetails, index: number, timeline: FightTimeline, rotation: AplEvaluator, rules: IFightRules,
               flagged: Map<string, number>): ISimComparison {
  const data = Spell.get(cast.spellId);
  if (data?.unresolved) {
    return { verdict: SimVerdict.NOT_JUDGED, reason: 'Unresolved: not in the Rogue spell table, so not judged.', alsoUsed: [] };
  }
  if (!data?.gcd) {
    return { verdict: SimVerdict.NOT_JUDGED, reason: 'Off the global cooldown: not part of the GCD comparison.', alsoUsed: [] };
  }
  const pressed = spellFamily(cast.castId);
  const notJudged = rules.notJudged.get(pressed);
  if (notJudged) {
    return { verdict: SimVerdict.NOT_JUDGED, reason: notJudged, alsoUsed: [] };
  }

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

  // The owner's deferrable cooldowns (Vanish, Adrenaline Rush, Blade Flurry, Cold Blood, Preparation, racials) are
  // always set aside, except the one pressed now: a player may save them for another target or a later moment.
  const deferred = rules.deferrable.filter((id) => spellFamily(id) !== pressed);
  const full = decide([]).d;
  const rest = decide(deferred);
  const now = rest.d;

  // Deferrable cooldowns the full rotation would use now. Each is flagged once per ready window.
  const wanted = full.kind === 'cast' ? [...full.alsoUsed, full.spellId!] : full.alsoUsed;
  // A stealth-only press (Garrote, Ambush…) shows the player was already stealthed: Vanish wasn't being held.
  const fromStealth = timeline.stateAt(index).needsStealth(cast.castId);
  const heldNow = [...new Set(wanted.filter((id) => deferred.some((d) => spellFamily(d) === spellFamily(id)))
    .map((id) => spellFamily(id)))].filter((fam) => !(fromStealth && fam === spellFamily(SpellId.VANISH)));
  const flagNow: string[] = [];
  const heldText: string[] = [];
  for (const fam of heldNow) {
    const id = wanted.find((w) => spellFamily(w) === fam)!;
    const window = timeline.readyWindow(id, index);
    const key = `${fam}@${window}`;
    if (window === undefined) continue;
    if (!flagged.has(key)) {
      flagged.set(key, cast.castStart);
      flagNow.push(spellName(id));
      const r = full.alsoUsedRows?.find((u) => u.spellId === id);
      heldText.push(r ? `row ${r.row}: ${r.condition}` : `row ${full.row}: ${full.condition}`);
    }
  }
  const heldReason = flagNow.length ?
    `${flagNow.join(' and ')} ready: the sim would use ${flagNow.length > 1 ? 'them' : 'it'} here ` +
    `(${flagNow.length > 1 ? flagNow.map((n, i) => `${n}: ${heldText[i]}`).join('; ') : heldText[0]}). ` +
    `Held, so noted once on the scorecard; this cast and the rest of the fight are judged with ` +
    `${flagNow.length > 1 ? 'them' : 'it'} set aside.` : '';
  const held = flagNow.length ? { heldCooldowns: flagNow } : {};
  const extra = heldReason ? ` ${heldReason}` : '';

  if (isPressed(now)) {
    return rest.shift === 0 ?
      { verdict: SimVerdict.MATCH, row: now.row, reason: `Rotation row ${now.row}: ${now.condition}.${extra}`, alsoUsed: names(now), ...held } :
      {
        verdict: SimVerdict.MATCH, row: now.row, withinTolerance: true, alsoUsed: names(now), ...held,
        reason: `The sim makes this press ${tol} s ${rest.shift < 0 ? 'earlier' : 'later'} (row ${now.row}: ${now.condition}).${extra}`,
      };
  }

  if (now.kind === 'unknown') {
    return { verdict: SimVerdict.CANT_JUDGE, row: now.row, reason: `Can't judge: the log doesn't tell ${now.reason}.${extra}`, alsoUsed: [], ...held };
  }

  const also = names(now);
  const before = also.length ? ` after ${also.join(', ')}` : '';
  if (now.kind === 'wait' && heldNow.length && !also.length && now.reason === 'no row of the rotation fires') {
    // The rotation leans on the held cooldown here (e.g. Hemorrhage waits for a Garrote from Vanish): with it set
    // aside nothing fires, so there's nothing to compare the press with.
    const heldNames = heldNow.map((fam) => spellName(wanted.find((w) => spellFamily(w) === fam)!));
    return {
      verdict: SimVerdict.CANT_JUDGE, alsoUsed: [], ...held,
      reason: `Can't judge: with ${heldNames.join(' and ')} set aside, no row of the rotation fires.${extra}`,
    };
  }
  if (now.kind === 'wait') {
    // What is it waiting for? Its first press as energy comes back and timers run, unless that's the pressed spell itself.
    let waitLabel: string | undefined;
    let next = '';
    for (let s = tol; s <= SIM_RULES.waitLookaheadSec; s++) {
      const later = rotation.decide(timeline.stateAt(index, s, cost, deferred));
      if (later.kind === 'wait') continue;
      if (later.kind === 'cast') {
        const name = spellName(later.spellId!);
        const ready = timeline.stateAt(index).timeToReady(later.spellId!) <= 0;
        if (!isPressed(later)) waitLabel = `${ready ? 'Pool' : 'Wait'} for ${name}`;
        next = ` Its next press is ${name}, about ${s} s later (row ${later.row}: ${later.condition}).`;
      }
      break;
    }
    return {
      verdict: SimVerdict.DIFFER, wantedName: 'Wait', ...(waitLabel ? { waitLabel } : {}), alsoUsed: also, ...held,
      reason: `The sim would wait here${before}: ${now.reason}.${next}${extra}`,
    };
  }

  const wantedId = now.spellId!;
  return {
    verdict: SimVerdict.DIFFER, wantedId: Spell.get(wantedId)?.mainId ?? wantedId, wantedName: spellName(wantedId),
    row: now.row, alsoUsed: also, ...held,
    reason: `The sim would press ${spellName(wantedId)}${before} (row ${now.row}: ${now.condition}).${extra}`,
  };
}
