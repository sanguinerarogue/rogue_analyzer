import { ICombatantAura, ICombatantData, ICombatantItem } from 'src/app/logs/interfaces';
import { ActorStats } from 'src/app/logs/models/actor-stats';
import { AuraId } from 'src/app/logs/models/aura-id.enum';

export class CombatantInfo {
  stats: ActorStats;
  gear: ICombatantItem[];
  auras: ICombatantAura[];
  faction: CombatantFaction;
  initFromLog = false;

  constructor(info?: ICombatantData) {
    this.gear = info?.gear || [];
    this.auras = info?.auras || [];
    this.stats = new ActorStats(info);
    this.faction = info?.faction || CombatantFaction.HORDE;
    this.initFromLog = typeof info !== 'undefined';
  }

  haveAura(id: AuraId) {
    return this.auras.some((aura) => aura.ability === id);
  }
}

export enum CombatantFaction {
  HORDE,
  ALLIANCE
}
