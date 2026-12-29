import { IFightData } from 'src/app/logs/models/fight-data';
import { SpellId } from 'src/app/logs/models/spell-id.enum';
import { ITalentRanks, talentRanks, TALENT_TREES, TalentTree } from 'src/app/logs/models/talent-ids';
import { spellFamily } from 'src/app/report/sim/fight-timeline';

/**
 * Every special case the analyzer applies on top of the WoWSims rotation file and the scorecard defaults, in one
 * place (docs/RULES.md, "Rule layers"). A rule layer is plain data: when it applies, and what it changes. Layers are
 * applied in order (base, then what the log shows about the player, then the build, then the boss), so a later
 * layer wins. Add a new special case as a layer here, never as an `if` in the sim or scorecard code.
 */

/** What a layer can look at: facts from the log, never a user setting (build comes from talents only). */
export interface IFightFacts {
  /** Talent points, undefined when the log has none */
  talents?: ITalentRanks;
  /** Tree with the most talent points */
  build?: TalentTree;
  /** Warcraft Logs encounter id (boss-specific layers) */
  encounterId?: number;
  /** Spell families the player cast in the fight (`spellFamily` names) */
  cast: Set<string>;
}

/** How one scorecard tile is graded */
export interface ITileRule {
  /** false: shown, not graded; `why` says why */
  graded?: boolean;
  /** Shown even when the player never used the ability */
  always?: boolean;
  good?: number;
  okay?: number;
  why?: string;
}

export interface IRuleLayer {
  key: string;
  /** One sentence for the owner, shown under the scorecard when the layer applies */
  why: string;
  when?: (f: IFightFacts) => boolean;
  /** Rotation variables forced to a value (by name in the rotation file) */
  variables?: Record<string, boolean>;
  /** Cooldowns a player may hold: set aside when judging, noted once per ready window */
  deferrable?: number[];
  /** Casts that aren't judged against the rotation, with the reason shown on the cast */
  notJudged?: { spells: number[]; reason: string };
  /** Scorecard tiles by key: snd, rupture, garrote (the tiles built with `ruleItem` in scorecard.ts) */
  tiles?: Record<string, ITileRule>;
}

/** The result of applying every layer that holds for a fight */
export interface IFightRules {
  facts: IFightFacts;
  variables: Map<string, boolean>;
  deferrable: number[];
  /** Spell family -> reason */
  notJudged: Map<string, string>;
  tiles: Map<string, ITileRule>;
  /** Layers that applied beyond the base, for the scorecard's "Rules" line */
  applied: IRuleLayer[];
}

const IMPROVED_SLICE_AND_DICE = 14165;

export const RULE_LAYERS: IRuleLayer[] = [
  // --- Base: every Rogue --------------------------------------------------------------------------------------------
  {
    key: 'base',
    why: 'Defaults for every Rogue.',
    // The owner, 2026-12-13: may be saved for another target or a later moment. Trinkets aren't listed: the rotation
    // only uses them through "autocast other cooldowns", which is never judged.
    deferrable: [
      SpellId.VANISH, SpellId.ADRENALINE_RUSH, SpellId.BLADE_FLURRY, SpellId.COLD_BLOOD, SpellId.PREPARATION,
      SpellId.BLOOD_FURY, SpellId.BERSERKING, SpellId.EUREKA,
    ],
    // The owner, 2026-12-12: utility casts are shown, not judged.
    notJudged: {
      spells: [
        SpellId.BLIND, SpellId.DISTRACT, SpellId.EVASION, SpellId.FEINT, SpellId.GOUGE, SpellId.KICK, SpellId.SAP,
        SpellId.SPRINT, SpellId.STEALTH, SpellId.REDIRECT, SpellId.KIDNEY_SHOT, SpellId.CHEAP_SHOT,
      ],
      reason: 'Utility, not part of the damage rotation.',
    },
    tiles: {
      snd: { good: 0.90, okay: 0.80 },
      rupture: { good: 0.85, okay: 0.70 },
      garrote: { graded: false, why: 'only from stealth, so not graded' },
    },
  },

  // --- What the log shows about the player ----------------------------------------------------------------------------
  {
    key: 'expose-armor-duty',
    why: 'Casts Expose Armor, so the rotation\'s "Use Expose Armor" is on.',
    when: (f) => f.cast.has('ExposeArmor'), // the owner, 2026-12-13
    variables: { 'Use Expose Armor': true },
  },
  {
    key: 'use-snd',
    why: '3/3 Improved Slice and Dice, so the rotation\'s "Use Slice and Dice" is on.',
    // The rotation file has it off; the sim's own page turns it on from the talent (WoWSims, 2026-12-15).
    when: (f) => f.talents?.ranks.get(IMPROVED_SLICE_AND_DICE) === 3,
    variables: { 'Use Slice and Dice': true },
  },
  {
    key: 'no-improved-snd',
    why: 'No Improved Slice and Dice talent, so Slice and Dice uptime isn\'t graded.',
    // The rotation only keeps Slice and Dice up with the talent (the owner, 2026-12-13).
    when: (f) => f.talents !== undefined && (f.talents.ranks.get(IMPROVED_SLICE_AND_DICE) ?? 0) === 0,
    tiles: { snd: { graded: false, why: 'no Improved Slice and Dice, so not graded' } },
  },

  // --- Build (most talent points) -------------------------------------------------------------------------------------
  {
    key: 'subtlety',
    why: 'Subtlety: Slice and Dice is optional; Garrote uptime (from stealth and Ghostly Strike) is graded.',
    when: (f) => f.build === 'subtlety', // the owner, 2026-12-13
    // The rotation's Slice and Dice row fires when Slice and Dice is down; forcing its trigger off removes the row
    // and leaves everything else as is ("SnD Fall Imminent" is already off: "Prio Slice and Dice" is false).
    variables: { 'At or Below SnD Clipping Threshold': false },
    notJudged: { spells: [SpellId.SLICE_AND_DICE], reason: 'Slice and Dice is optional for Subtlety: not judged.' },
    tiles: {
      snd: { graded: false, why: 'optional for Subtlety, so not graded' },
      garrote: { graded: true, always: true, good: 0.85, okay: 0.70, why: 'key for Subtlety' }, // Claude's pick: same as Rupture
    },
  },

  // --- Bosses (by encounter id): none yet ---------------------------------------------------------------------------
];

/** Facts about one player in one fight */
export function fightFacts(data: IFightData, encounterId?: number): IFightFacts {
  const talents = talentRanks(data.combatant);
  const cast = new Set(data.casts
    .filter((c) => c.type === 'cast' && c.sourceID === data.playerId)
    .map((c) => spellFamily(c.ability.guid)));
  return { talents, build: buildOf(talents), encounterId, cast };
}

/** The tree with the most points; undefined without talents or on a tie. */
export function buildOf(talents?: ITalentRanks): TalentTree | undefined {
  if (!talents) return undefined;
  const points = (Object.keys(TALENT_TREES) as TalentTree[])
    .map((tree) => ({ tree, n: TALENT_TREES[tree].reduce((sum, id) => sum + (talents.ranks.get(id) ?? 0), 0) }))
    .sort((a, b) => b.n - a.n);
  return points[0].n > 0 && points[0].n > points[1].n ? points[0].tree : undefined;
}

/** Apply every layer that holds, in order. */
export function fightRules(facts: IFightFacts, layers: IRuleLayer[] = RULE_LAYERS): IFightRules {
  const rules: IFightRules = {
    facts, variables: new Map(), deferrable: [], notJudged: new Map(), tiles: new Map(), applied: [],
  };
  for (const layer of layers) {
    if (layer.when && !layer.when(facts)) continue;
    if (layer.when) rules.applied.push(layer);
    for (const [name, value] of Object.entries(layer.variables ?? {})) rules.variables.set(name, value);
    if (layer.deferrable) rules.deferrable = [...new Set([...rules.deferrable, ...layer.deferrable])];
    for (const id of layer.notJudged?.spells ?? []) rules.notJudged.set(spellFamily(id), layer.notJudged!.reason);
    for (const [key, tile] of Object.entries(layer.tiles ?? {})) rules.tiles.set(key, { ...rules.tiles.get(key), ...tile });
  }
  return rules;
}

/** Rules for a fight when nothing is known about it (tests, older callers) */
export function defaultRules(): IFightRules {
  return fightRules({ cast: new Set() });
}
