import { ICombatantData } from 'src/app/logs/interfaces';

/** Stats from the combatantinfo event. Forever logs have Agility, Stamina and Crit; no hit or expertise. */
export class ActorStats {
  agility?: number;
  strength?: number;
  stamina?: number;
  attackPower?: number;
  critRating?: number;
  hitRating?: number;

  constructor(event?: ICombatantData) {
    if (event) {
      this.agility = event.agility;
      this.strength = event.strength;
      this.stamina = event.stamina;
      this.attackPower = event.attackPower;
      this.critRating = event.critMelee;
      this.hitRating = event.hitMelee;
    }
  }
}
