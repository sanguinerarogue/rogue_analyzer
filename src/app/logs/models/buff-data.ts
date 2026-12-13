import { AuraId } from 'src/app/logs/models/aura-id.enum';
import { IBuffData, IEventData } from 'src/app/logs/interfaces';
import { RogueLadderKey, RogueSpellData } from 'src/app/logs/models/rogue-spell-data.generated';

export enum BuffTrigger {
  CAST_END,
  ON_USE,
  EXTERNAL
}

export const BUFF_DEFAULTS: Partial<IBuffDetails> = {
  rankIds: [],
  duration: 0,
  stack: 0,
  maxStack: 0,
  trigger: BuffTrigger.EXTERNAL,
  summaryIcon: false,
  detailsIcon: true,
  debuff: false
};

function buff(params: Partial<IBuffDetails> = {}) {
  return Object.assign({}, BUFF_DEFAULTS, params) as IBuffDetails;
}

/**
 * Aura data from a WoWSims Forever ladder: the lower ranks' ids, duration and max stacks of the
 * highest rank. The highest rank must be the AuraId key.
 */
function fromSim(key: RogueLadderKey, params: Partial<IBuffDetails> = {}) {
  const ranks = RogueSpellData[key].ranks;
  const max = ranks[ranks.length - 1];

  return buff(Object.assign({
    rankIds: ranks.slice(0, -1).map((r) => r.id),
    duration: max.durationMs > 0 ? max.durationMs / 1000 : 0,
    maxStack: max.maxStacks
  }, params));
}

export class Buff {
  public static get(data: IEventData): IBuffDetails {
    const baseData = Buff.lookup(data.ability.guid);

    return Object.assign({}, baseData, {
      id: data.ability.guid,
      name: data.ability.name,
      icon: data.ability.abilityIcon,
      stack: data.stack || (baseData.maxStack > 0 ? 1 : 0)
    });
  }

  /** Data for an aura by any of its rank ids. */
  public static lookup(id: number): IBuffDetails {
    return Buff.dataByAuraId[id];
  }

  public static isTracked(id: number) {
    return Buff.dataByAuraId.hasOwnProperty(id);
  }

  public static isDebuff(id: number) {
    return Buff.dataByAuraId[id]?.debuff;
  }

  public static data: IBuffLookup = {
    // --- Buffs on the Rogue ---
    [AuraId.ADRENALINE_RUSH]: fromSim('AdrenalineRush', { trigger: BuffTrigger.ON_USE, summaryIcon: true }),
    [AuraId.BLADE_FLURRY]: fromSim('BladeFlurry', { trigger: BuffTrigger.ON_USE, summaryIcon: true }),
    [AuraId.BOOT_KNIFE]: buff({ duration: 10, trigger: BuffTrigger.CAST_END }),
    [AuraId.COLD_BLOOD]: fromSim('ColdBlood', { trigger: BuffTrigger.ON_USE, summaryIcon: true, duration: 0 }),
    [AuraId.EVASION]: fromSim('Evasion', { trigger: BuffTrigger.ON_USE }),
    [AuraId.GHOSTLY_STRIKE]: fromSim('GhostlyStrikeTriggered', { trigger: BuffTrigger.CAST_END }),
    [AuraId.POISED]: buff({ trigger: BuffTrigger.CAST_END }),
    [AuraId.REMORSELESS_ATTACKS]: fromSim('RemorselessAttacksTriggered', { trigger: BuffTrigger.CAST_END }),
    [AuraId.SLICE_AND_DICE]: fromSim('SliceAndDice', {
      trigger: BuffTrigger.CAST_END,
      summaryIcon: true,
      duration: 0 // depends on combo points spent
    }),
    [AuraId.SPRINT]: fromSim('Sprint', { trigger: BuffTrigger.ON_USE }),
    [AuraId.STEALTH]: fromSim('Stealth', { trigger: BuffTrigger.ON_USE }),
    [AuraId.VANISH]: buff({ rankIds: [11327], duration: 10, trigger: BuffTrigger.ON_USE }),
    [AuraId.VENOM]: fromSim('VenomTriggered', { trigger: BuffTrigger.CAST_END, summaryIcon: true }),

    // Racials and consumables
    [AuraId.BERSERKING]: buff({ rankIds: [20554, 26296], duration: 10, trigger: BuffTrigger.ON_USE, summaryIcon: true }),
    [AuraId.BLOOD_FURY]: buff({ duration: 15, trigger: BuffTrigger.ON_USE, summaryIcon: true }),
    [AuraId.EUREKA]: buff({ duration: 8, trigger: BuffTrigger.ON_USE, summaryIcon: true }),
    [AuraId.HOLY_STRENGTH]: buff({ duration: 15, summaryIcon: true }),

    // --- Debuffs the Rogue puts on enemies ---
    [AuraId.DEADLY_POISON]: fromSim('DeadlyPoison', { debuff: true }),
    [AuraId.DEATH_MARK]: fromSim('DeathMark', { debuff: true }),
    [AuraId.EXPOSE_ARMOR]: fromSim('ExposeArmor', { debuff: true }),
    [AuraId.GARROTE]: fromSim('Garrote', { debuff: true }),
    [AuraId.HEMORRHAGE]: fromSim('Hemorrhage', { debuff: true, maxStack: 0 }),
    [AuraId.OCCULT_POISON]: fromSim('OccultPoison', { debuff: true }),
    [AuraId.RUPTURE]: fromSim('Rupture', { debuff: true, duration: 0 }),
    [AuraId.WOUND_POISON]: fromSim('WoundPoison', { debuff: true }),

    // Other armor debuffs
    [AuraId.SUNDER_ARMOR]: buff({ rankIds: [7386, 7405, 8380, 11596], debuff: true, maxStack: 5, duration: 30 }),
    [AuraId.FAERIE_FIRE]: buff({ rankIds: [770, 778, 9749], debuff: true, duration: 40 }),
  }

  public static dataByAuraId: IBuffLookup =
    Object.keys(Buff.data).reduce((lookup, next) => {
      const auraId = parseInt(next), data = Buff.data[auraId];
      data.mainId = auraId;
      lookup[auraId] = data;

      for (const rankId of data.rankIds) {
        lookup[rankId] = data;
      }

      return lookup;
    }, {} as IBuffLookup);
}

interface IBuffLookup {
  [id: number]: IBuffDetails
}

export interface IBuffDetails {
  /** Id of the aura as it appears in the event (any rank). */
  id: number;
  /** Highest rank id (the AuraId key). */
  mainId: AuraId;
  rankIds: number[];
  name: string;
  icon?: string;
  debuff: boolean;
  /** Seconds at max rank; 0 when it varies (combo points) or is permanent. */
  duration: number;
  trigger: BuffTrigger;
  summaryIcon: boolean;
  detailsIcon: boolean;
  stack: number;
  maxStack: number;
}

export interface IBuffEvent {
  id: number,
  data: IBuffDetails,
  event: IBuffData
}
