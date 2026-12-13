export const PSEUDO_SPELL_BASE = 10000000;

/**
 * Spells tracked as casts, keyed by their highest rank. Every rank, cost and timer comes from the
 * WoWSims Forever spell data (rogue-spell-data.generated.ts); see spell-data.ts for the table.
 * Ids checked against the Elder Tangleclaw test log where the log has them.
 */
export enum SpellId {
  NONE = 0,

  // Auto attacks. Forever's v1 API reports melee swings as ability 1 ("Melee").
  MELEE = 1,

  // Builders
  AMBUSH = 11269,
  BACKSTAB = 25300,
  GHOSTLY_STRIKE = 14278,
  HEMORRHAGE = 16511,
  MUTILATE = 1241584,
  RIPOSTE = 14251,
  SHANK = 1329549,
  SINISTER_STRIKE = 11294,

  // Finishers
  DEATH_MARK = 1325758,
  EVISCERATE = 31016,
  EXPOSE_ARMOR = 11198,
  KIDNEY_SHOT = 8643,
  RUPTURE = 11275,
  SLICE_AND_DICE = 6774,

  // Openers and utility
  BLIND = 2094,
  CHEAP_SHOT = 1833,
  DISTRACT = 1725,
  EVASION = 5277,
  FEINT = 25302,
  GARROTE = 11290,
  GOUGE = 11286,
  KICK = 1769,
  REDIRECT = 438040,
  SAP = 11297,
  SPRINT = 11305,
  STEALTH = 1787,
  VANISH = 1857,

  // Cooldowns
  ADRENALINE_RUSH = 13750,
  BLADE_FLURRY = 13877,
  COLD_BLOOD = 14177,
  PREMEDITATION = 14183,
  PREPARATION = 14185,

  // Racials and consumables (not in the sim's rogue spell data)
  BERSERKING = 26297,
  BLOOD_FURY = 20572,
  EUREKA = 1259812, // gnome racial (WoWSims Forever: 8 s, 2 min cooldown, -10% energy cost, +10% direct damage)
  THISTLE_TEA = 9512, // "Restore Energy"

  // Engineering explosives (off the GCD)
  DENSE_DYNAMITE = 23063,
  GOBLIN_SAPPER = 13241,
  THORIUM_GRENADE = 19769,

  // Damage-only ids (procs and secondary hits, attributed to a cast or tracked on their own)
  BLADE_FLURRY_HIT = 1230700, // what the Forever log records; the sim's own action id is 22482
  DEADLY_POISON = 25349,
  INSTANT_POISON = 11337,
  WOUND_POISON = 13224,
  OCCULT_POISON = 1214170,
}

// Map WCL ability IDS (ability.guid) to a local spell ID. Negative ids are WCL pseudo abilities.
export function mapSpellId(guid: number) {
  if (guid > 0) {
    return guid;
  }

  return PSEUDO_SPELL_BASE + Math.abs(guid);
}
