import { ICombatantData } from 'src/app/logs/interfaces';

/**
 * Forever logs list talents in combatantinfo.talentTree as Warcraft Logs talent entries ({ id, rank, nodeID }). The
 * entry id is Warcraft Logs' own number, not a spell id. This table maps each entry to the talent's spell id, the
 * `talent_spell_id` WoWSims Forever uses for `talentIsKnown` (proto/rogue.proto, RogueTalents).
 *
 * Read from Warcraft Logs' talent tree on the Elder Tangleclaw test log (report bK27aDF8g3dm1M6z, Rogue talent change
 * set 2, "forever" style), 2026-12-12: all 54 Rogue talents. If Warcraft Logs adds a talent change set, unknown entry
 * ids show up in `unmappedTalentIds` and on the data check page.
 */
export const WCL_TALENT_ENTRY_TO_SPELL: { [entryId: number]: number } = {
  // Assassination
  130471: 13741,   // Improved Gouge
  130452: 14144,   // Remorseless Attacks
  130451: 14138,   // Malice
  130450: 14156,   // Ruthlessness
  130446: 14168,   // Improved Expose Armor
  130468: 14165,   // Improved Slice and Dice
  130449: 14983,   // Vigor
  130447: 1329256, // Blood Splatter
  130445: 14128,   // Lethality
  130443: 16513,   // Vile Poisons
  130444: 14177,   // Cold Blood
  130442: 14113,   // Improved Poisons
  141295: 14179,   // Relentless Strikes
  130441: 1329328, // Venom
  130440: 14174,   // Improved Kidney Shot
  130439: 14186,   // Seal Fate
  130438: 399956,  // Mutilate
  // Combat
  130437: 14162,   // Coup de Grace
  130470: 13732,   // Efficient Strikes
  140697: 13712,   // Lightning Reflexes
  130448: 1224716, // Puncturing Wounds
  130467: 13713,   // Deflection
  130466: 13705,   // Precision
  130461: 13743,   // Improved Sprint
  130465: 13742,   // Endurance
  130464: 14251,   // Riposte
  130488: 1329265, // Composure
  130462: 13754,   // Improved Kick
  133482: 1310711, // Flawless Execution
  130455: 30919,   // Weapon Expertise
  130459: 18427,   // Aggression
  141297: 13715,   // Dual Wield Specialization
  130457: 13877,   // Blade Flurry
  130456: 13960,   // Hack and Slash
  130469: 1329284, // Flash of Steel
  130453: 13750,   // Adrenaline Rush
  // Subtlety
  130480: 13983,   // Setup
  130490: 13958,   // Master of Deception
  130489: 14057,   // Opportunity
  130474: 14082,   // Dirty Deeds
  130485: 13975,   // Camouflage
  130478: 14079,   // Improved Ambush
  130486: 1224782, // Dirty Tricks
  130484: 13976,   // Initiative
  130472: 14183,   // Premeditation
  130481: 14171,   // Serrated Blades
  130482: 13981,   // Elusiveness
  130483: 14278,   // Ghostly Strike
  137865: 1310728, // Quick Getaway
  130476: 30894,   // Heightened Senses
  130475: 14185,   // Preparation
  130477: 16511,   // Hemorrhage
  130479: 1329286, // Boot Knife
  137864: 1316709, // Death Mark
};

/** Talent trees, as talent spell ids (same order as the table above). The build is the tree with the most points. */
export type TalentTree = 'assassination' | 'combat' | 'subtlety';
export const TALENT_TREES: Record<TalentTree, number[]> = {
  assassination: [13741, 14144, 14138, 14156, 14168, 14165, 14983, 1329256, 14128, 16513, 14177, 14113, 14179, 1329328, 14174, 14186, 399956],
  combat: [14162, 13732, 13712, 1224716, 13713, 13705, 13743, 13742, 14251, 1329265, 13754, 1310711, 30919, 18427, 13715, 13877, 13960, 1329284, 13750],
  subtlety: [13983, 13958, 14057, 14082, 13975, 14079, 1224782, 13976, 14183, 14171, 13981, 14278, 1310728, 30894, 14185, 16511, 1329286, 1316709],
};

/** Every talent spell id WoWSims Forever knows for the Rogue. */
export const ROGUE_TALENT_SPELL_IDS = new Set(Object.values(WCL_TALENT_ENTRY_TO_SPELL));

export interface ITalentRanks {
  /** Talent spell id -> points */
  ranks: Map<number, number>;
  /** Entry ids in the log that the table doesn't know */
  unmappedTalentIds: number[];
}

/**
 * Talent points by talent spell id, from a combatantinfo event. Undefined when the log has no per-talent list (then
 * nothing that depends on talents can be judged). An id that is already a talent spell id is accepted as is.
 */
export function talentRanks(combatant?: ICombatantData): ITalentRanks | undefined {
  const raw = combatant?.talentTree?.length ? combatant.talentTree : combatant?.talents;
  if (!raw || raw.length === 0 || !raw.some((t) => typeof t.rank === 'number')) {
    return undefined;
  }

  const ranks = new Map<number, number>();
  const unmappedTalentIds: number[] = [];
  for (const t of raw) {
    const spellId = WCL_TALENT_ENTRY_TO_SPELL[t.id] ?? (ROGUE_TALENT_SPELL_IDS.has(t.id) ? t.id : undefined);
    if (spellId === undefined) {
      unmappedTalentIds.push(t.id);
      continue;
    }
    ranks.set(spellId, typeof t.rank === 'number' ? t.rank : 1);
  }

  return { ranks, unmappedTalentIds };
}
