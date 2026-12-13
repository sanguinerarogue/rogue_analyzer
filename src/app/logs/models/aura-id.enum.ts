/**
 * Auras tracked on the Rogue and on enemies. Rogue ids come from the WoWSims Forever spell data
 * (rogue-spell-data.generated.ts); ids marked "log" were seen on the Elder Tangleclaw test log.
 * Ranked auras list every rank in buff-data.ts (AURA_RANKS).
 */
export enum AuraId {
  // --- Buffs on the Rogue ---
  ADRENALINE_RUSH = 13750,   // log
  BLADE_FLURRY = 13877,      // log
  BOOT_KNIFE = 1329285,      // Boot Knife talent: combo points held for the next Shank
  COLD_BLOOD = 14177,        // log
  EVASION = 5277,
  GHOSTLY_STRIKE = 1329326,  // Forever's Ghostly Strike buff
  POISED = 1328826,          // log (Composure talent)
  REMORSELESS_ATTACKS = 14143,
  SLICE_AND_DICE = 6774,     // log
  SPRINT = 11305,            // log
  STEALTH = 1787,            // log
  VANISH = 11329,            // rank 2 buff (rank 1: 11327)
  VENOM = 1310703,           // Venom talent buff from Shank

  // Racials and consumables
  BERSERKING = 26297,
  BLOOD_FURY = 20572,
  EUREKA = 1259812,          // gnome racial
  HOLY_STRENGTH = 20007,     // log (Crusader)

  // --- Debuffs the Rogue puts on enemies ---
  DEADLY_POISON = 25349,     // log has rank IV (11354)
  DEATH_MARK = 1325758,
  EXPOSE_ARMOR = 11198,
  GARROTE = 11290,
  HEMORRHAGE = 16511,
  OCCULT_POISON = 1214170,
  RUPTURE = 11275,
  WOUND_POISON = 13224,

  // Other armor debuffs that replace Expose Armor
  SUNDER_ARMOR = 11597,      // log
  FAERIE_FIRE = 9907,        // log
}
