import { SpellId } from 'src/app/logs/models/spell-id.enum';
import { RogueLadderKey, RogueSpellData } from 'src/app/logs/models/rogue-spell-data.generated';
import { IGeneratedRank } from 'src/app/logs/models/rogue-spell-data.types';

/** Rogue global cooldown in seconds (GCDMs 1000 on every Rogue ability in the WoWSims Forever data). */
export const GCD_SECONDS = 1;

export enum DamageType {
  NONE,
  DIRECT,
  DOT,
  AOE
}

export enum ComboPointRole {
  NONE,
  BUILDER,
  FINISHER
}

export const SPELL_DEFAULTS: Partial<ISpellData> = {
  name: '',
  rankIds: {},
  damageIds: [],
  maxDamageInstances: 0,
  maxDuration: 0,
  maxTicks: 0,
  baseTickTime: 0,
  cooldown: 0,
  gcd: true,
  energy: 0,
  comboPoints: 0,
  role: ComboPointRole.NONE,
  multiTarget: false,
};

function data(params: Partial<ISpellData> = {}): ISpellData {
  return Object.assign({}, SPELL_DEFAULTS, params) as ISpellData;
}

/**
 * Ranks in the WoWSims ladders that players can't learn on WoW Forever (Classic book ranks), so the
 * highest learnable rank is the one below. Confirmed by the owner: Eviscerate 9, Backstab 9, Feint 5.
 * Deadly Poison V is the same kind of book rank (the test log uses rank IV); poisons are auras only
 * today, so it matters only if poison applications are ever checked for rank.
 */
export const NOT_ON_FOREVER = new Set<number>([
  31016, // Eviscerate rank 9
  25300, // Backstab rank 9
  25302, // Feint rank 5
  25349, // Deadly Poison V
]);

/**
 * Spell data for a Rogue ability, read from the WoWSims Forever ladder of the same name: every rank
 * id, the max rank's energy cost, cooldown, GCD, duration and combo points. `params` adds what the
 * game files don't say (how the damage arrives, builder/finisher role) and can override the rest.
 */
function fromSim(key: RogueLadderKey, params: Partial<ISpellData> = {}): ISpellData {
  const ranks: IGeneratedRank[] = RogueSpellData[key].ranks;
  const max = ranks[ranks.length - 1];

  const rankIds: {[id: number]: number} = {};
  ranks.slice(0, -1).forEach((r, i) => rankIds[r.id] = i + 1);

  return data(Object.assign({
    name: max.name.replace(/ [IVX]+$/, ''),
    simLadder: key,
    rankIds,
    // Highest rank a player can have on Forever; a lower rank counts as downranked.
    maxRank: ranks.length > 1 ? ranks.filter((r) => !NOT_ON_FOREVER.has(r.id)).length : undefined,
    cooldown: Math.max(max.cooldownMs, max.categoryCooldownMs) / 1000,
    gcd: max.gcdMs > 0,
    energy: max.energy,
    comboPoints: max.comboPoints,
    role: max.comboPoints > 0 ? ComboPointRole.BUILDER : ComboPointRole.NONE,
    maxDuration: max.durationMs > 0 ? max.durationMs / 1000 : 0,
  }, params));
}

/** Talent: Garrote lasts 9s longer, Rupture 6s (WoWSims Forever spell data, 1329256; the same in real logs) */
const BLOOD_SPLATTER = 1329256;

export class Spell {
  public static baseData(id: number) {
    return Spell.dataBySpellId[id];
  }

  public static get(id: number): ISpellData {
    return Spell.dataBySpellId[id];
  }

  /**
   * Ticks a DoT cast should deal: from the combo points spent for finishers whose length scales with them
   * (Rupture), else the spell's max. Unknown combo points fall back to the max. A talent that lengthens the DoT
   * (Blood Splatter) adds its ticks on top; without talents in the log, nothing is added.
   */
  public static dotTicks(data: ISpellData, comboPoints?: number, talents?: Map<number, number>): number {
    const extra = data.talentTicks && (talents?.get(data.talentTicks.talentId) ?? 0) > 0 ? data.talentTicks.ticks : 0;
    if (data.ticksPerComboPoint && comboPoints !== undefined && comboPoints > 0) {
      return Math.min(data.maxTicks, data.ticksPerComboPoint.base + data.ticksPerComboPoint.perPoint * comboPoints) + extra;
    }
    return data.maxTicks + extra;
  }

  public static rank(id: number, data: ISpellData) {
    if (id === data.mainId) {
      // The ladder's top rank, which can be above maxRank when it isn't learnable on Forever.
      return data.maxRank === undefined ? undefined : Object.keys(data.rankIds).length + 1;
    }

    return data.rankIds[id];
  }

  /**
   * A cast of a spell the Rogue table doesn't know: listed in the cast list as "unresolved", never judged. Registered
   * once per id, off the GCD, with no damage attached.
   */
  public static registerUnresolved(id: number, name: string): ISpellData {
    if (!Spell.dataBySpellId[id]) {
      const entry = data({ name, damageType: DamageType.NONE, gcd: false, unresolved: true });
      entry.mainId = id;
      Spell.data[id] = entry;
      Spell.dataBySpellId[id] = entry;
    }
    return Spell.dataBySpellId[id];
  }

  public static fromDamageId(id: number): ISpellData|undefined {
    if (this.dataBySpellId.hasOwnProperty(id)) {
      return this.dataBySpellId[id];
    }

    return Object.values(this.data).find((spell) => spell.damageIds.includes(id));
  }

  public static data: {[spellId: number]: ISpellData} = {
    // --- Builders ---
    [SpellId.AMBUSH]: fromSim('Ambush', { damageType: DamageType.DIRECT, maxDamageInstances: 1 }),
    [SpellId.BACKSTAB]: fromSim('Backstab', { damageType: DamageType.DIRECT, maxDamageInstances: 1 }),
    [SpellId.GHOSTLY_STRIKE]: fromSim('GhostlyStrike', {
      damageType: DamageType.DIRECT,
      maxDamageInstances: 1,
      maxDuration: 0 // the 7s is the dodge buff, not damage
    }),
    [SpellId.HEMORRHAGE]: fromSim('Hemorrhage', {
      damageType: DamageType.DIRECT,
      maxDamageInstances: 1,
      maxDuration: 0 // the 15s is the debuff, not damage
    }),
    [SpellId.MUTILATE]: fromSim('Mutilate', {
      damageType: DamageType.DIRECT,
      // main hand and off hand hits come from the triggered spells
      damageIds: RogueSpellData.MutilateTriggered.ranks.map((r) => r.id),
      maxDamageInstances: 2
    }),
    [SpellId.RIPOSTE]: fromSim('Riposte', {
      damageType: DamageType.DIRECT,
      maxDamageInstances: 1,
      maxDuration: 0,
    }),
    [SpellId.SHANK]: fromSim('Shank', {
      damageType: DamageType.DIRECT,
      maxDamageInstances: 1,
      // Shank's combo points arrive through Boot Knife (talent), not the cast itself
      role: ComboPointRole.BUILDER
    }),
    [SpellId.SINISTER_STRIKE]: fromSim('SinisterStrike', { damageType: DamageType.DIRECT, maxDamageInstances: 1 }),

    // --- Finishers ---
    [SpellId.DEATH_MARK]: fromSim('DeathMark', {
      // Stores damage for 6s, then pays it out in one hit at the end.
      damageType: DamageType.DOT,
      role: ComboPointRole.FINISHER,
      maxDamageInstances: 1,
      maxTicks: 1,
      baseTickTime: 6
    }),
    [SpellId.EVISCERATE]: fromSim('Eviscerate', {
      damageType: DamageType.DIRECT,
      role: ComboPointRole.FINISHER,
      maxDamageInstances: 1
    }),
    [SpellId.EXPOSE_ARMOR]: fromSim('ExposeArmor', { damageType: DamageType.NONE, role: ComboPointRole.FINISHER }),
    [SpellId.KIDNEY_SHOT]: fromSim('KidneyShot', { damageType: DamageType.NONE, role: ComboPointRole.FINISHER }),
    [SpellId.RUPTURE]: fromSim('Rupture', {
      // 3 base ticks + 1 per combo point, every 2s (sim: BaseTickCount = baseTicks + points): 8s at 1 point,
      // 16s at 5. The max values below are for 5 points; Spell.dotTicks gives a cast's own count (M4).
      damageType: DamageType.DOT,
      role: ComboPointRole.FINISHER,
      maxDuration: 16,
      maxDamageInstances: 8,
      maxTicks: 8,
      baseTickTime: 2,
      ticksPerComboPoint: { base: 3, perPoint: 1 },
      talentTicks: { talentId: BLOOD_SPLATTER, ticks: 3 } // +6s
    }),
    [SpellId.SLICE_AND_DICE]: fromSim('SliceAndDice', { damageType: DamageType.NONE, role: ComboPointRole.FINISHER }),

    // --- Openers and utility ---
    [SpellId.BLIND]: fromSim('Blind', { damageType: DamageType.NONE }),
    [SpellId.CHEAP_SHOT]: fromSim('CheapShot', { damageType: DamageType.NONE }),
    [SpellId.DISTRACT]: fromSim('Distract', { damageType: DamageType.NONE }),
    [SpellId.EVASION]: fromSim('Evasion', { damageType: DamageType.NONE }),
    [SpellId.FEINT]: fromSim('Feint', { damageType: DamageType.NONE }),
    [SpellId.GARROTE]: fromSim('Garrote', {
      damageType: DamageType.DOT,
      maxDamageInstances: 6,
      maxTicks: 6,
      baseTickTime: 3,
      talentTicks: { talentId: BLOOD_SPLATTER, ticks: 3 } // +9s: 27s instead of 18s
    }),
    [SpellId.GOUGE]: fromSim('Gouge', { damageType: DamageType.DIRECT, maxDamageInstances: 1, maxDuration: 0 }),
    [SpellId.KICK]: fromSim('Kick', { damageType: DamageType.DIRECT, maxDamageInstances: 1, maxDuration: 0 }),
    [SpellId.REDIRECT]: fromSim('Redirect', { damageType: DamageType.NONE }),
    [SpellId.SAP]: fromSim('Sap', { damageType: DamageType.NONE }),
    [SpellId.SPRINT]: fromSim('Sprint', { damageType: DamageType.NONE }),
    [SpellId.STEALTH]: fromSim('Stealth', { damageType: DamageType.NONE }),
    [SpellId.VANISH]: fromSim('Vanish', { damageType: DamageType.NONE }),

    // --- Cooldowns ---
    [SpellId.ADRENALINE_RUSH]: fromSim('AdrenalineRush', { damageType: DamageType.NONE }),
    [SpellId.BLADE_FLURRY]: fromSim('BladeFlurry', { damageType: DamageType.NONE }),
    [SpellId.COLD_BLOOD]: fromSim('ColdBlood', { damageType: DamageType.NONE, maxDuration: 0 }),
    [SpellId.PREMEDITATION]: fromSim('Premeditation', { damageType: DamageType.NONE }),
    [SpellId.PREPARATION]: fromSim('Preparation', { damageType: DamageType.NONE }),

    // --- Racials and consumables (not in the sim's rogue spell data) ---
    [SpellId.BERSERKING]: data({
      name: 'Berserking',
      rankIds: { [20554]: 1, [26296]: 2 },
      damageType: DamageType.NONE,
      cooldown: 180,
      gcd: false
    }),
    [SpellId.BLOOD_FURY]: data({ name: 'Blood Fury', damageType: DamageType.NONE, cooldown: 120, gcd: false }),
    // Gnome racial; cooldown from WoWSims Forever's spell data (sim/core/spelldata, 1259812: CooldownMs 120000)
    [SpellId.EUREKA]: data({ name: 'Eureka!', damageType: DamageType.NONE, cooldown: 120, gcd: false }),
    [SpellId.THISTLE_TEA]: data({ name: 'Thistle Tea', damageType: DamageType.NONE, cooldown: 60, gcd: false }),

    // --- Engineering ---
    [SpellId.DENSE_DYNAMITE]: data({
      name: 'Dense Dynamite',
      damageType: DamageType.AOE,
      maxDamageInstances: 20,
      gcd: false,
      multiTarget: true
    }),
    [SpellId.GOBLIN_SAPPER]: data({
      name: 'Goblin Sapper Charge',
      damageType: DamageType.AOE,
      maxDamageInstances: 20,
      gcd: false,
      multiTarget: true
    }),
    [SpellId.THORIUM_GRENADE]: data({
      name: 'Thorium Grenade',
      damageType: DamageType.AOE,
      maxDamageInstances: 20,
      gcd: false,
      multiTarget: true
    }),
  }

  public static dataBySpellId: {[spellId: number]: ISpellData} =
    Object.keys(Spell.data).reduce((lookup, next) => {
      const spellId = parseInt(next),
        data: ISpellData = Spell.data[spellId];

      data.mainId = spellId;
      lookup[spellId] = data;

      for (let rankId of Object.keys(data.rankIds)) {
        lookup[parseInt(rankId)] = data;
      }

      return lookup;
    }, {} as {[spellId: number]: ISpellData});
}

export interface ISpellData {
  mainId: number;
  name: string;
  /** Key of the WoWSims Forever ladder this came from, if any. */
  simLadder?: RogueLadderKey;
  damageType: DamageType;
  rankIds: {[id: number]: number };
  maxRank: number|undefined;
  damageIds: number[];
  maxDamageInstances: number;
  maxDuration: number;
  baseTickTime: number;
  maxTicks: number;
  /** Seconds, the longer of the spell and category cooldown. */
  cooldown: number;
  gcd: boolean;
  /** Energy cost of the max rank. */
  energy: number;
  /** Combo points the cast awards by itself. */
  comboPoints: number;
  role: ComboPointRole;
  multiTarget: boolean;
  /** DoT finishers whose tick count depends on combo points spent: ticks = base + perPoint x points. */
  ticksPerComboPoint?: { base: number; perPoint: number };
  /** Ticks a talent adds to the DoT (by talent spell id). */
  talentTicks?: { talentId: number; ticks: number };
  maxInstancesPerDamageId?: {[id: number]: number};
  /** Not in the Rogue table: shown in the cast list only (see Spell.registerUnresolved) */
  unresolved?: boolean;
}
