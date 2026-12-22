import { Buff, BuffTrigger, IBuffDetails, IBuffEvent } from 'src/app/logs/models/buff-data';
import { CastDetails } from 'src/app/report/models/cast-details';
import { DamageType, GCD_SECONDS, ISpellData, Spell } from 'src/app/logs/models/spell-data';
import { DamageInstance } from 'src/app/report/models/damage-instance';
import { isFailedHit } from 'src/app/logs/models/hit-type.enum';
import { IBuffData, ICastData, IDamageData, IEventData } from 'src/app/logs/interfaces';
import { IDeathLookup } from 'src/app/logs/logs.service';
import { mapSpellId } from 'src/app/logs/models/spell-id.enum';
import { matchTarget } from 'src/app/report/analysis/utils';
import { PlayerAnalysis } from 'src/app/report/models/player-analysis';
import { ResourceType } from 'src/app/logs/interfaces';
import { levelBefore } from 'src/app/logs/models/fight-data';
import { talentRanks } from 'src/app/logs/models/talent-ids';

export class EventAnalyzer {
  public static EVENT_LEEWAY = 100; // in milliseconds. Allow damage to occur just slightly later than "should" be
                                    // possible given strict debuff times. Blah blah server doesn't keep time exactly.

  private analysis: PlayerAnalysis;

  private buffData!: IBuffData[];
  private castData!: ICastData[];
  private damageData!: IDamageData[];
  private deaths!: IDeathLookup;
  private damageBySpell!: {[spellId: number]: IDamageData[]};
  private events!: IEventData[];

  // tracks currently active buffs
  private buffs: IBuffEvent[] = [];

  // combo point levels over the fight (resources table), sorted
  private comboSeries: [number, number][];

  // talent spell id -> points
  private talents?: Map<number, number>;

  constructor(analysis: PlayerAnalysis) {
    this.analysis = analysis;

    // initialize event data
    this.buffData = analysis.events.buffs;
    this.castData = analysis.events.casts;
    this.damageData = analysis.events.damage;
    this.deaths = analysis.events.deaths;

    // partition damage events by spell ID for association with casts
    this.initializeDamageBuckets();

    // Merge buff and cast data into a single array to process
    this.events = this.mergeEvents();

    this.comboSeries = [...(analysis.fightData?.resourceSeries?.comboPoints ?? [])].sort((a, b) => a[0] - b[0]);
    this.talents = talentRanks(analysis.fightData?.combatant)?.ranks;
  }

  /**
   * Compile WCL events into Casts suitable for analysis
   */
  public createCasts(): CastDetails[] {
    let event: IEventData,
      currentCast: ICastData,
      castBuffs: IBuffEvent[] = [],
      startingCast: ICastData|null = null;

    const casts: CastDetails[] = [];

    while (this.events.length > 0) {
      event = this.events.shift() as IEventData;

      switch (event.type) {
        case 'applybuff':
        case 'applybuffstack':
        case 'applydebuff':
          this.applyBuff(event as IBuffData, Buff.get(event));
          continue;

        case 'removebuff':
        case 'removedebuff':
        case 'removebuffstack':
          this.removeBuff(event as IBuffData);
          continue;

        case 'begincast':
          startingCast = event as ICastData;
          castBuffs = this.buffs.slice();
          continue;

        case 'refreshbuff':
        case 'refreshdebuff':
          continue;
      }

      // after fall-through we are processing only a cast and no other event type
      currentCast = event as ICastData;
      const castId = mapSpellId(currentCast.ability.guid);

      // if the completed cast isn't the one we started, remove starting info
      // note that starting cast events don't have the target info but we shouldn't need to match it
      // because if we switch targets we'll have a new begincast event anyway
      if (startingCast && currentCast.ability.guid !== startingCast.ability.guid) {
        startingCast = null;
        castBuffs = [];
      }

      // buffs active when the cast completed (or started, for the rare spell with a cast time)
      if (!startingCast) {
        castBuffs = this.buffs.slice();
      }

      const spellData = Spell.get(castId);
      const rank = Spell.rank(castId, spellData);
      const details = new CastDetails({
        castId,
        spellId: spellData.mainId,
        rank,
        downranked: rank !== undefined && spellData.maxRank !== undefined && rank < spellData.maxRank,
        ability: currentCast.ability,
        sourceId: currentCast.sourceID,
        targetId: currentCast.targetID,
        targetInstance: currentCast.targetInstance,
        castStart: startingCast?.timestamp || currentCast.timestamp,
        castEnd: currentCast.timestamp,
        buffs: castBuffs.map((b) => b.data),
        attackPower: currentCast.attackPower ?? 0,
        gcd: spellData.gcd ? GCD_SECONDS : 0
      });
      this.setResources(details, currentCast);
      casts.push(details);

      if (spellData.damageType !== DamageType.NONE) {
        if (spellData.damageType === DamageType.DIRECT) {
          this.setDamage(details, spellData);
        } else {
          this.setMultiInstanceDamage(details);

          // check for lost ticks to enemy death
          this.setTruncationByDeath(details, spellData);
        }
      }

      startingCast = null;
    }

    return casts;
  }

  /**
   * Energy from the cast event's resource snapshot. Combo points: a finisher's snapshot carries the points
   * it spent (amount and cost); otherwise the level just before the cast in the resources table.
   */
  private setResources(details: CastDetails, cast: ICastData) {
    const energy = cast.classResources?.find((r) => r.type === ResourceType.ENERGY);
    if (energy) {
      details.energy = energy.amount;
      details.energyCost = energy.cost;
      details.energyMax = energy.max;
    }

    const combo = cast.classResources?.find((r) => r.type === ResourceType.COMBO_POINTS);
    let points: number | undefined;
    if (combo && details.isFinisher) {
      points = combo.cost ?? combo.amount;
    } else if (this.comboSeries.length > 0) {
      points = levelBefore(this.comboSeries, cast.timestamp) ?? 0;
    }
    details.setComboPoints(points, this.talents);
  }

  // merge buff events into cast data in order, so we can just loop over the combined set to process
  private mergeEvents(): IEventData[] {
    if (!this.buffData || this.buffData.length === 0) {
      return [... this.castData];
    }

    const events: IEventData[] = [];


    let buffIndex = 0, unmergedIndex: number|undefined = undefined, nextBuff = this.buffData[buffIndex],
      castIndex = 0, lastCast: ICastData|undefined = undefined, nextCast = this.castData[castIndex];

    do {
      // evaluate all buffs up to the next cast
      let previouslyMerged: { [buffId: number]: boolean } = {};
      while (nextBuff && (!nextCast || nextBuff.timestamp <= nextCast.timestamp)) {
        // skip previously merged buffs, as well as refreshes (which are no-ops anyway)
        if (nextBuff.merged || ['refreshbuff', 'refreshdebuff'].includes(nextBuff.type)) {
          nextBuff = this.buffData[++buffIndex];
          continue;
        }

        if (!nextCast || (!previouslyMerged[nextBuff.ability.guid] && this.buffHasPriority(nextBuff, nextCast, lastCast))) {
          nextBuff.merged = true;
          previouslyMerged[nextBuff.ability.guid] = true;
          events.push(nextBuff);
        } else if (unmergedIndex === undefined) {
          unmergedIndex = buffIndex;
        }

        nextBuff = this.buffData[++buffIndex];
      }

      // add the next cast
      if (nextCast) {
        events.push(nextCast);
        lastCast = nextCast;
        nextCast = this.castData[++castIndex];
      }

      if (unmergedIndex !== undefined && unmergedIndex < buffIndex) {
        buffIndex = unmergedIndex;
        nextBuff = this.buffData[buffIndex];
      }

      unmergedIndex = undefined;
    } while (nextBuff || nextCast);

    return events;
  }

  // should buff be applied before this cast?
  private buffHasPriority(buff: IBuffData, nextCast: ICastData, lastCast?: ICastData) {
    const data = Buff.lookup(buff.ability.guid);
    switch (data?.trigger) {
      case BuffTrigger.CAST_END:
        // if this buff didn't happen at the same time as the next cast, then it only applies if the buff was first
        if (buff.timestamp !== nextCast.timestamp) {
          return buff.timestamp < nextCast.timestamp;
        }

        // if the last cast wasn't at the same timestamp as the buff,
        // then the last cast couldn't have triggered the buff
        return (lastCast?.timestamp === buff.timestamp);

      case BuffTrigger.ON_USE:
        // On use abilities are generally off-CD and can be started at the same timestamp as the cast
        return buff.timestamp <= nextCast.timestamp;

      default:
        // External buffs need to occur before the cast starts.
        return buff.timestamp < nextCast.timestamp;
    }
  }

  private initializeDamageBuckets() {
    this.damageBySpell = Object.keys(Spell.data)
      .reduce((lookup, spellId) => {
        lookup[parseInt(spellId)] = [];
        return lookup;
      }, {} as {[spellId: number]: IDamageData[]});

    for (const event of this.damageData) {
      const data = Spell.fromDamageId(mapSpellId(event.ability.guid));

      if (data && this.damageBySpell.hasOwnProperty(data.mainId)) {
        this.damageBySpell[data.mainId].push(event);
      }
    }
  }

  private applyBuff(event: IBuffData, data: IBuffDetails) {
    const buff = { id: event.ability.guid, data, event };
    const index = this.buffs.findIndex((b) => b.id === event.ability.guid);

    if (index >= 0) {
      this.buffs.splice(index, 1, buff);
    } else {
      this.buffs.push({ id: event.ability.guid, data, event });
    }
  }

  private removeBuff(event: IBuffData) {
    const index = this.buffs.findIndex((b) => b.id === event.ability.guid);
    if (index >= 0) {
      switch(event.type) {
        case 'removebuff':
          this.buffs.splice(index, 1);
          break;

        case 'removebuffstack':
          this.buffs[index].event = event;
          this.buffs[index].data = Buff.get(event);
      }
    }
  }

  private setDamage(cast: CastDetails, spellData: ISpellData) {
      if (this.damageBySpell.hasOwnProperty(cast.spellId)) {
        const event = this.damageBySpell[cast.spellId].find((d) =>
          this.matchDamage(cast, spellData, d, cast.castEnd, true));

        if (event) {
          cast.targetId = event.targetID;
          cast.setInstances([new DamageInstance((event))]);
          event.read = true;
          return;
        }
      }
  }

  private setMultiInstanceDamage(cast: CastDetails) {
    const spellData = Spell.get(cast.spellId);
    let i = 0;
    let instances: DamageInstance[] = [];
    let instancesById: {[id: number]: number} = {};
    let nextCast: ICastData|null;
    let nextDamage: IDamageData|null;
    let maxDamageTimestamp = cast.maxDuration > 0 ?
      cast.castEnd + (cast.maxDuration * 1000) + (cast.maxInstances * EventAnalyzer.EVENT_LEEWAY) :
      this.analysis.encounter.end;

    const damageEvents = this.damageBySpell[cast.spellId] || [];

    if (cast.targetId && this.analysis.getActorName(cast.targetId) === undefined) {
      // cast on "Unknown Actor" in WCL. Try to infer the target first
      // look for a damage event around the time we should expect a hit for the spell
      // and infer the actual target from that instance, if found.
      const delta = cast.maxDuration > 0 ? (cast.maxDuration / cast.maxInstances) * 1000 : 3000;
      const firstDamageTimestamp = cast.castEnd + delta + EventAnalyzer.EVENT_LEEWAY;
      const firstInstance = damageEvents.find((e) =>
        this.matchDamage(cast, spellData, e, firstDamageTimestamp, true));

      if (firstInstance) {
        cast.targetId = firstInstance.targetID;
      }
    }

    do {
      nextCast = this.events.length > i ? (this.events[i] as ICastData) : null;
      if (nextCast === null || this.castIsReplacement(cast, spellData, nextCast, damageEvents)) {
        if (nextCast) {
          maxDamageTimestamp = nextCast.timestamp;
        }
        break;
      }
      i++;
    } while (nextCast.timestamp <= maxDamageTimestamp + EventAnalyzer.EVENT_LEEWAY);

    // Process damage instances for this spell within the window
    nextDamage = damageEvents[0];
    let count = 0;
    i = 0;

    while (nextDamage && (!cast.maxInstances || count < cast.maxInstances)) {
      if (this.matchDamage(cast, spellData, nextDamage, maxDamageTimestamp)) {
        // Each individual damage instance for AoE can miss individually, so we just count them all without condition
        //
        // But for a dot, a full miss can only happen on the first instance, and means the cast failed
        // We want to keep the damage instance for the failure in that case, but only if it's the first instance.
        // Otherwise we can encounter a failure in a string of dot damage instances and it just means some
        // *future* cast failed, and we should ignore it for the cast currently processing.
        const damageId = mapSpellId(nextDamage.ability.guid);

        const maxForDamageId = spellData.maxInstancesPerDamageId ?
          spellData.maxInstancesPerDamageId[damageId] :
          cast.maxInstances;
        const countForDamageId = instancesById[damageId] || 0;
        const failed = this.failed(nextDamage);

        if ((!maxForDamageId || countForDamageId < maxForDamageId) &&
          (spellData.damageType === DamageType.AOE || countForDamageId === 0 || !failed)) {
          instances.push(new DamageInstance(nextDamage));

          if (instancesById.hasOwnProperty(damageId)) {
            instancesById[damageId]++;
          } else {
            instancesById[damageId] = 1;
          }

          nextDamage.read = true;
          count++;
        }
      }
      nextDamage = damageEvents[++i];
    }

    cast.setInstances(instances);
  }

  // if a DoT didn't get all ticks,
  // check to see if it was truncated by the target's death
  private setTruncationByDeath(cast: CastDetails, spellData: ISpellData) {
    const key = `${cast.targetId}:${cast.targetInstance}`;
    const targetDeathTimestamp = this.deaths[key] || this.analysis.encounter.end;
    const checkTruncation = spellData.damageType === DamageType.DOT;

    if (checkTruncation && cast.hits < cast.maxInstances && targetDeathTimestamp) {
      const lastTick = cast.lastDamageTimestamp || cast.castEnd;
      const nextTickBy = lastTick + ((cast.maxDuration / cast.maxInstances) * 1000);

      if (targetDeathTimestamp < nextTickBy + EventAnalyzer.EVENT_LEEWAY) {
        cast.truncated = true;
      }
    }
  }

  // next replaces the current cast if ALL of these conditions are true
  // -- the cast completed (type is 'cast', not 'begincast')
  // -- on the same kind of mob (targetID)
  // -- on the same instance of that mob (e.g. in WCL "Spellbinder 3" is a different instance from "Spellbinder 2"
  // -- and the cast was not resisted (requires finding an associated damage instance)
  private castIsReplacement(cast: CastDetails, spellData: ISpellData, next: ICastData, events: IDamageData[]) {
    // check for matching target
    if (next.type !== 'cast' || Spell.baseData(next.ability.guid).mainId !== cast.spellId ||
      next.targetID !== cast.targetId || next.targetInstance !== cast.targetInstance) {
      return false;
    }

    // check for resist/immune
    const failed = events.find((e) =>
      this.failed(e) && matchTarget(this.analysis, next, spellData, e) &&
        e.timestamp > next.timestamp - 50 && e.timestamp < next.timestamp + 50
    );
    if (failed) {
      return false;
    }

    return true;
  }

  private failed(event: IDamageData) {
    // misses, dodges, parries and resists all mean the cast did nothing.
    return isFailedHit(event.hitType);
  }

  private matchDamage(cast: CastDetails,
                      spellData: ISpellData,
                      next: IDamageData,
                      maxTimestamp: number,
                      allowUnknown = false) {
    if (next.read || !matchTarget(this.analysis, cast, spellData, next, allowUnknown)) {
      return false;
    }

    // damage must take place in the proper window
    // for dots, allow EVENT_LEEWAY for each tick
    const leeway = spellData.maxDamageInstances > 1 ?
      (spellData.maxDamageInstances * EventAnalyzer.EVENT_LEEWAY) :
      EventAnalyzer.EVENT_LEEWAY;

    if (next.timestamp < (cast.castEnd - EventAnalyzer.EVENT_LEEWAY) || next.timestamp > (maxTimestamp + leeway)) {
      return false;
    }

    return true;
  }
}
