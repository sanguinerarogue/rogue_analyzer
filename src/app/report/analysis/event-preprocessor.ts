import { Actor } from 'src/app/logs/models/actor';
import { IEncounterEvents } from 'src/app/logs/logs.service';
import { PlayerAnalysis } from 'src/app/report/models/player-analysis';
import { mapSpellId } from 'src/app/logs/models/spell-id.enum';
import { DamageType, Spell } from 'src/app/logs/models/spell-data';
import { IBuffData, IDamageData } from 'src/app/logs/interfaces';
import { EventAnalyzer } from 'src/app/report/analysis/event-analyzer';
import { matchTarget } from 'src/app/report/analysis/utils';
import { Buff } from 'src/app/logs/models/buff-data';

import * as wcl from 'src/app/logs/interfaces';

export class EventPreprocessor {
  private analysis: PlayerAnalysis;
  private inputEvents: IEncounterEvents;
  private actor: Actor;

  private casts!: wcl.ICastData[];
  private damage!: wcl.IDamageData[];
  private buffs!: wcl.IBuffData[];

  private static readonly INFER_CASTS_EVENT_COUNT = 5;

  constructor(analysis: PlayerAnalysis, events: IEncounterEvents) {
    this.analysis = analysis;
    this.actor = analysis.actor;
    this.inputEvents = events;
  }

  run(): IEncounterEvents {
    this.damage = this.inputEvents.damage
      .filter((e) => e.sourceID === this.actor.id)
      .map((e) => Object.assign({}, e, { read: false }));

    // infer missing casts
    this.casts = this.inferMissingCasts();

    // infer missing buffs
    this.buffs = this.inferMissingBuffs();

    return {
      buffs: this.buffs,
      debuffs: this.inputEvents.debuffs,
      casts: this.casts,
      damage: this.damage,
      deaths: this.inputEvents.deaths
    };
  }

  // sometimes casts that start before combat begins for the logger are omitted,
  // but the damage is recorded. Check the first few damage spells and create casts
  // if one is not found.
  private inferMissingCasts() {
    const casts = this.inputEvents.casts.slice();
    const spellIdsInferred: number[] = [];

    let instancesToCheck = this.damage.length >= EventPreprocessor.INFER_CASTS_EVENT_COUNT ?
      EventPreprocessor.INFER_CASTS_EVENT_COUNT - 1 :
      this.damage.length - 1;

    // find first damage cast so we can borrow its attack power if we find a missing cast
    const firstDamageCast = casts.find((c) =>
      c.type === 'cast' && Spell.dataBySpellId[mapSpellId(c.ability.guid)]?.damageType !== DamageType.NONE
    );

    for (let i = instancesToCheck; i >= 0; i--) {
      const instance = this.damage[i];

      if (instance.ability.guid < 0 || !Spell.dataBySpellId.hasOwnProperty(instance.ability.guid)) {
        instancesToCheck++;
        continue;
      }

      let castIndex = 0, match = false,
        nextCast = casts[castIndex],
        castSpell = nextCast && Spell.baseData(mapSpellId(nextCast.ability.guid));

      while (nextCast && nextCast.timestamp < instance.timestamp + EventAnalyzer.EVENT_LEEWAY) {
        const damageSpell = Spell.fromDamageId(instance.ability.guid);
        if (damageSpell?.mainId === castSpell?.mainId && matchTarget(this.analysis, nextCast, castSpell, instance, true)) {
          match = true;
          break;
        }
        nextCast = casts[++castIndex];
        castSpell = nextCast && Spell.baseData(mapSpellId(nextCast.ability.guid));
      }

      if (!match && !spellIdsInferred.includes(instance.ability.guid)) {
        casts.unshift({
          type: 'cast',
          ability: instance.ability,
          timestamp: this.inferCastTimestamp(instance),
          sourceID: instance.sourceID,
          targetID: instance.targetID,
          targetInstance: instance.targetInstance,
          hitPoints: 100,
          maxHitPoints: 100,
          read: false,
          merged: false,
          attackPower: firstDamageCast?.attackPower || 0 // we really have no idea, but it should be close to this
        });
        spellIdsInferred.push(instance.ability.guid);
      }
    }

    return casts;
  }

  private inferCastTimestamp(damage: IDamageData) {
    const spellData = Spell.baseData(mapSpellId(damage.ability.guid));

    if (spellData?.damageType === DamageType.DOT) {
      // First find the earliest tick we want to associate to our inferred cast,
      // then infer the cast time based on how frequently the spell ticks
      let timeToTick: number, earliestPossible: number;

      if (spellData.maxDuration) {
        timeToTick = (spellData.maxDuration / spellData.maxTicks) * 1000;
        earliestPossible = damage.timestamp - (spellData.maxDuration * 1000);
      } else {
        timeToTick = spellData.baseTickTime * 1000;
        earliestPossible = damage.timestamp - timeToTick;
      }

      const earliestInstance = this.damage.find((d) =>
        d.ability.guid === damage.ability.guid &&
        d.timestamp >= earliestPossible - EventAnalyzer.EVENT_LEEWAY &&
        d.targetID === damage.targetID &&
        d.targetInstance === damage.targetInstance
      ) as IDamageData;

      return Math.max(earliestInstance.timestamp - timeToTick, this.analysis.encounter.start);
    }

    return damage.timestamp;
  }

  private inferMissingBuffs() {
    // create fake buff events for tracked auras present at encounter start.
    const buffs: IBuffData[] = this.analysis.actorInfo.auras
      .filter((aura) => Buff.isTracked(aura.ability))
      .map((aura) => ({
        type: 'applybuff',
        timestamp: this.analysis.encounter.start - 1,
        sourceID: aura.source,
        targetID: this.analysis.actor.id,
        targetInstance: 0,
        ability: { guid: aura.ability, name: aura.name },
        read: false,
        merged: false
      }));

    // append in-combat events (buffs on the player; enemy debuffs are kept separately in `debuffs`)
    buffs.push(... this.inputEvents.buffs.slice());
    buffs.sort((a, b) => a.timestamp - b.timestamp);

    const active: {[id: number]: IBuffData} = {};
    const missing: IBuffData[] = [];

    // find buffs applied before combat (remove event, but no apply event)
    // and add them at the beginning of the fight
    for (const event of buffs) {
      switch (event.type) {
        case 'applybuff':
          active[event.ability.guid] = event;
          continue;

        case 'applybuffstack':
        case 'refreshbuff':
          // if we're applying or refreshing a buff we don't know about, add an application event
          // and manage stacks. Assume that a stackable buff is at max stacks if we get a refresh
          // if it weren't, we'd get `applybuffstack` instead.
          if (!active.hasOwnProperty(event.ability.guid) && !this.foundMissing(event, missing)) {
            missing.push(event);
          }
          continue;

        case 'removebuff':
        case 'removebuffstack':
          if (active.hasOwnProperty(event.ability.guid)) {
            delete active[event.ability.guid];
          } else if (!this.foundMissing(event, missing)) {
            missing.push(event);
          }
          continue;
      }
    }

    for (const event of missing) {
      const baseData = Buff.lookup(event.ability.guid);
      buffs.unshift({
        type: 'applybuff',
        timestamp: this.analysis.encounter.start - 1,
        targetID: event.targetID,
        targetInstance: event.targetInstance,
        ability: event.ability,
        stack: (event.stack === undefined ? baseData?.maxStack : event.stack - 1),
        read: false,
        merged: false
      });
    }

    return buffs;
  }

  private foundMissing(event: IBuffData, missing: IBuffData[]) {
    return missing.some((e) => e.ability.guid === event.ability.guid);
  }
}
