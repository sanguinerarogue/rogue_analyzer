// Shape of src/app/logs/models/rogue-spell-data.generated.ts (written by tools/gen-rogue-spell-data.mjs).

/** One rank of a Rogue spell as the WoWSims Forever game-file data states it. */
export interface IGeneratedRank {
  id: number;
  name: string;
  /** "Rank 4", "Racial", "Passive" or empty. */
  rank: string;
  /** Energy cost (0 when none). */
  energy: number;
  /** Combo points the spell awards by itself (builders). */
  comboPoints: number;
  castTimeMs: number;
  /** Aura or DoT duration; -1 is permanent. */
  durationMs: number;
  cooldownMs: number;
  categoryCooldownMs: number;
  /** 0 when the spell is off the global cooldown. */
  gcdMs: number;
  /** Highest stack count (0 = one application). */
  maxStacks: number;
}

/** A ladder of ranks, lowest first. Talents are one spell whose ranks live in a curve. */
export interface IGeneratedLadder {
  talent: boolean;
  talentRanks?: number;
  ranks: IGeneratedRank[];
}
