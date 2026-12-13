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
   * Differ only because a deferrable cooldown was ready (the sim presses it first): with it set aside, the cast matches
   * the rest of the rotation. Only on the first such cast of each ready window.
   */
  heldCooldowns?: string[];
}

export const SIM_RULES = {
  /** Same decision within this many seconds counts as a match (docs/SCOPE.md: energy ticks, reaction time) */
  toleranceSec: 1,
};

/**
 * Cooldowns a player may hold for another target or a later moment (the owner, 2026-12-13): Vanish (and with it the
 * Garrote it opens), Adrenaline Rush, Blade Flurry, Cold Blood, Preparation, and the racials. They're always set aside
 * when judging other casts; the first cast of each ready window where the rotation would use one is flagged once.
 * Trinkets aren't listed: the rotation only uses them through "autocast other cooldowns", which is never judged.
 */
export const DEFERRABLE: number[] = [
  SpellId.VANISH, SpellId.ADRENALINE_RUSH, SpellId.BLADE_FLURRY, SpellId.COLD_BLOOD, SpellId.PREPARATION,
  SpellId.BLOOD_FURY, SpellId.BERSERKING, SpellId.EUREKA,
];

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

  const flagged = new Map<string, number>();
  casts.forEach((cast, i) => cast.sim = judge(cast, i, timeline, rotation, flagged));
}

function judge(cast: CastDetails, index: number, timeline: FightTimeline, rotation: AplEvaluator,
               flagged: Map<string, number>): ISimComparison {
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

  // The owner's deferrable cooldowns (Vanish, Adrenaline Rush, Blade Flurry, Cold Blood, Preparation, racials) are
  // always set aside, except the one pressed now: a player may save them for another target or a later moment.
  const deferred = DEFERRABLE.filter((id) => spellFamily(id) !== pressed);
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
    `${flagNow.join(' and ')} ready: the sim would use ${flagNow.length > 1 ? 'them' : 'it'} now ` +
    `(${flagNow.length > 1 ? flagNow.map((n, i) => `${n}: ${heldText[i]}`).join('; ') : heldText[0]}). ` +
    `Flagged once until used; the rest of the fight is judged with ${flagNow.length > 1 ? 'them' : 'it'} set aside.` : '';

  if (isPressed(now)) {
    if (flagNow.length) {
      return {
        verdict: SimVerdict.DIFFER, wantedId: Spell.get(wantedHeld(full, flagNow))?.mainId, wantedName: flagNow[0],
        row: now.row, alsoUsed: [], heldCooldowns: flagNow,
        reason: `${heldReason} Apart from that, ${cast.name} matches the rotation (row ${now.row}).`,
      };
    }
    return rest.shift === 0 ?
      { verdict: SimVerdict.MATCH, row: now.row, reason: `Rotation row ${now.row}: ${now.condition}.`, alsoUsed: names(now) } :
      {
        verdict: SimVerdict.MATCH, row: now.row, withinTolerance: true, alsoUsed: names(now),
        reason: `The sim makes this press ${tol} s ${rest.shift < 0 ? 'earlier' : 'later'} (row ${now.row}: ${now.condition}).`,
      };
  }

  if (now.kind === 'unknown') {
    return { verdict: SimVerdict.CANT_JUDGE, row: now.row, reason: `Can't judge: the log doesn't tell ${now.reason}.`, alsoUsed: [] };
  }

  const also = names(now);
  const before = also.length ? ` after ${also.join(', ')}` : '';
  const extra = heldReason ? ` ${heldReason}` : '';
  if (now.kind === 'wait' && heldNow.length && !also.length && now.reason === 'no row of the rotation fires') {
    // The rotation leans on the held cooldown here (e.g. Hemorrhage waits for a Garrote from Vanish): with it set
    // aside nothing fires, so there's nothing to compare the press with.
    const heldNames = heldNow.map((fam) => spellName(wanted.find((w) => spellFamily(w) === fam)!));
    return {
      verdict: SimVerdict.CANT_JUDGE, alsoUsed: [],
      reason: `Can't judge: with ${heldNames.join(' and ')} set aside, no row of the rotation fires.${extra}`,
    };
  }
  if (now.kind === 'wait') {
    return {
      verdict: SimVerdict.DIFFER, wantedName: 'Wait', alsoUsed: also,
      reason: `The sim would wait here${before}: ${now.reason}.${extra}`,
    };
  }

  const wantedId = now.spellId!;
  return {
    verdict: SimVerdict.DIFFER, wantedId: Spell.get(wantedId)?.mainId ?? wantedId, wantedName: spellName(wantedId),
    row: now.row, alsoUsed: also,
    reason: `The sim would press ${spellName(wantedId)}${before} (row ${now.row}: ${now.condition}).${extra}`,
  };
}

function wantedHeld(full: IAplDecision, names: string[]): number {
  const ids = full.kind === 'cast' ? [...full.alsoUsed, full.spellId!] : full.alsoUsed;
  return ids.find((id) => spellName(id) === names[0]) ?? ids[0];
}

