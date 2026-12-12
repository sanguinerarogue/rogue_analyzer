/**
 * WarcraftLogs API response interfaces
 */

export interface IEncountersResponse {
  title: string;
  owner: string;
  friendlies: IActorData[];
  friendlyPets: IActorData[];
  fights: IEncounterData[];
  enemies: IActorData[];
  enemyPets: IActorData[];
}

export interface IEncounterData {
  id: number;
  name: string;
  start_time: number;
  end_time: number;
  durationSeconds: number;
  boss: number;
  originalBoss: number;
  kill?: boolean;
}

export interface IActorData {
  id: number;
  name: string;
  icon: string;
  type: string;
  petOwner?: number;
  fights: { id: number }[];
}

export interface IEventsResponse {
  events: IEventData[];
  count: number;
  nextPageTimestamp?: number;
}

/** report/tables/resources: one series per actor, data = [timestamp, amount] */
export interface IResourcesTableResponse {
  series?: { id: number; name: string; data: [number, number][] }[];
}

export interface IAbilityData {
  name: string;
  guid: number;
  /** Icon file name, e.g. "ability_rogue_slicedice.jpg" (see abilityIconUrl). */
  abilityIcon?: string;
}

export interface IEventData {
  type: 'combatantinfo' | 'cast' | 'begincast' | 'damage' | 'death' | 'energize' | 'resourcechange' | 'applybuff' | 'removebuff' | 'refreshbuff' | 'applybuffstack' | 'removebuffstack' | 'applydebuff' | 'applydebuffstack' | 'removedebuffstack' | 'removedebuff' | 'refreshdebuff' | 'interrupt';
  ability: IAbilityData;
  sourceID?: number;
  sourceInstance?: number;
  /** Resource snapshot of the source at this event (casts, energize); WCL resource types below */
  classResources?: IClassResource[];
  fight?: number;
  stack?: number;
  timestamp: number;
  targetID: number;
  targetInstance: number;
  read: boolean;
  merged: boolean;
}

export interface ICastData extends IEventData {
  type: 'cast' | 'begincast';
  sourceID: number;
  spellPower?: number;
  attackPower?: number;
  hitPoints: number;
  maxHitPoints: number;
}

export interface IDamageData extends IEventData {
  type: 'damage';
  sourceID: number;
  amount: number;
  hitType: number;
  absorbed?: number;
  resisted?: number;
  tick: boolean;
}

export interface IDeathData extends IEventData {
  type: 'death';
}

/** A successful interrupt: `ability` is the interrupting spell (Kick), `extraAbility` the spell it stopped */
export interface IInterruptData extends IEventData {
  type: 'interrupt';
  sourceID: number;
  extraAbility?: IAbilityData;
}

export interface IBuffData extends IEventData {
  type: 'applybuff' | 'removebuff' | 'refreshbuff' | 'applybuffstack' | 'removebuffstack';
  sourceID?: number;
}

export interface IDebuffData extends IEventData {
  type: 'applydebuff' | 'removedebuff' | 'refreshdebuff' | 'applydebuffstack' | 'removedebuffstack'
}

export interface ICombatantData extends IEventData {
  type: 'combatantinfo';
  faction: number;
  intellect?: number;
  spirit?: number;
  stamina?: number;
  critSpell?: number;
  hasteSpell?: number;
  hitSpell?: number;
  agility?: number;
  strength?: number;
  critMelee?: number;
  hasteMelee?: number;
  hitMelee?: number;
  expertise?: number;
  attackPower?: number;
  gear: ICombatantItem[];
  auras: ICombatantAura[];
  /**
   * Talents. Classic-style logs give one entry per tree ({ id: points }); some give one entry per
   * talent. The exact Forever shape is checked on the data check page (M1), see talents.ts.
   */
  talents?: ICombatantTalent[];
  talentTree?: ICombatantTalent[];
}

export interface ICombatantTalent {
  id: number;
  icon?: string;
  rank?: number;
  [key: string]: unknown;
}

/** WCL resource types (classResources[].type, energize resourceChangeType) */
export enum ResourceType {
  MANA = 0,
  RAGE = 1,
  FOCUS = 2,
  ENERGY = 3,
  COMBO_POINTS = 4,
}

export interface IClassResource {
  type: number;
  amount: number;
  max: number;
  cost?: number;
}

/** Forever logs call these "resourcechange"; other WCL logs use "energize" */
export interface IEnergizeData extends IEventData {
  type: 'energize' | 'resourcechange';
  sourceID: number;
  targetID: number;
  resourceChange: number;
  resourceChangeType: number;
  otherResourceChange?: number;
  maxResourceAmount?: number;
  /** amount lost to the resource cap */
  waste?: number;
}

export interface ICombatantAura {
  source: number;
  ability: number;
  name: string;
  stacks: number;
}

export interface ICombatantItem {
  id: number;
  slot?: number;
  itemLevel?: number;
  icon?: string;
  name?: string;
  permanentEnchant?: number;
  temporaryEnchant?: number;
  gems?: { id: number }[];
}

export interface IActorStats {
  Agility?: IStatValue;
  Crit?: IStatValue;
  Expertise?: IStatValue;
  Haste?: IStatValue;
  Hit?: IStatValue;
  Intellect?: IStatValue;
  Spirit?: IStatValue;
  Stamina?: IStatValue;
  Strength?: IStatValue;
}

export interface IActorItem {
  id: number;
  slot: number;
  name: string;
}

export interface IStatValue {
  min: number;
  max: number;
}
