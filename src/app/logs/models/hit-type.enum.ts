// WCL hit types (checked on the Elder Tangleclaw test log: 0 miss, 6 glancing, 7 dodge, 8 parry).
export enum HitType {
  NONE = -1, // internal: a cast with no damage events
  MISS = 0,
  HIT = 1,
  CRIT = 2,
  ABSORB = 3,
  BLOCK = 4,
  CRIT_BLOCK = 5,
  GLANCING = 6,
  DODGE = 7,
  PARRY = 8,
  DEFLECT = 9,
  IMMUNE = 10,
  EVADE = 13,
  RESIST = 14,
  PARTIAL_RESIST = 16,
  CRIT_PARTIAL_RESIST = 17
}

/** Hit types that did no damage (the attack was avoided or the target was immune). */
export const FAILED_HIT_TYPES = [
  HitType.MISS, HitType.DODGE, HitType.PARRY, HitType.DEFLECT, HitType.IMMUNE, HitType.EVADE, HitType.RESIST
];

export function isFailedHit(hitType: HitType) {
  return FAILED_HIT_TYPES.includes(hitType);
}
