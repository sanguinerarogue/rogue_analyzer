import * as wcl from 'src/app/logs/interfaces';
import { ResourceType } from 'src/app/logs/interfaces';

/**
 * Everything M1 reads from a Forever log for one Rogue in one fight.
 * Unlike the cast analysis (LogsService.encounterEvents), nothing here is filtered by a spell table: every cast, aura and
 * resource change of the player is kept, so later milestones can decide what to use.
 */
export interface IFightData {
  logId: string;
  encounterId: number;
  playerId: number;
  start: number;
  end: number;
  combatant?: wcl.ICombatantData;
  /** All casts by the player (cast and begincast) */
  casts: wcl.ICastData[];
  /** All damage done by the player and their pets */
  damage: wcl.IDamageData[];
  /** All buff events on the player */
  buffs: wcl.IBuffData[];
  /** All debuff events the player put on enemies */
  enemyDebuffs: wcl.IDebuffData[];
  /** Energy and combo point gains (energize events) */
  energize: wcl.IEnergizeData[];
  /** Enemy deaths: key `<targetID>:<targetInstance>`, value = timestamp */
  deaths: { [key: string]: number };
  /**
   * Energy and combo point levels over the fight, from the Warcraft Logs resources table
   * ([timestamp, amount] pairs). Unlike the cast snapshots, this has the combo point level too.
   * Missing when the table couldn't be read.
   */
  resourceSeries?: IResourceSeries;
  /** The player's successful interrupts (Kick). Missing in older callers. */
  interrupts?: wcl.IInterruptData[];
  /** True if any event list hit the request cap and may be cut short */
  truncated: boolean;
}

export interface IResourceSeries {
  energy: [number, number][];
  comboPoints: [number, number][];
}

/** Level of a series just before `t` (points within `slackMs` before t are treated as caused by t). */
export function levelBefore(series: [number, number][], t: number, slackMs = 25): number | undefined {
  let level: number | undefined;
  for (const [ts, v] of series) {
    if (ts > t - slackMs) break;
    level = v;
  }
  return level;
}

export interface IResourcePoint {
  timestamp: number;
  amount: number;
  max: number;
}

/**
 * Energy or combo points over the fight, from the resource snapshots WCL attaches to the player's
 * casts and energize events, in time order.
 */
export function resourceTimeline(data: IFightData, type: ResourceType): IResourcePoint[] {
  const events: wcl.IEventData[] = [...data.casts, ...data.energize]
    .filter((e) => e.sourceID === data.playerId);

  return events
    .map((e) => {
      const r = e.classResources?.find((res) => res.type === type);
      return r ? { timestamp: e.timestamp, amount: r.amount, max: r.max } : undefined;
    })
    .filter((p): p is IResourcePoint => p !== undefined)
    .sort((a, b) => a.timestamp - b.timestamp);
}

export interface IResourceGain {
  abilityId: number;
  name: string;
  count: number;
  gained: number;
  wasted: number;
}

/** Energize events of one resource type, grouped by source ability */
export function resourceGains(data: IFightData, type: ResourceType): IResourceGain[] {
  const bySource = new Map<number, IResourceGain>();

  for (const e of data.energize) {
    if (e.resourceChangeType !== type || e.targetID !== data.playerId) {
      continue;
    }

    const gain = bySource.get(e.ability.guid) ??
      { abilityId: e.ability.guid, name: e.ability.name, count: 0, gained: 0, wasted: 0 };

    gain.count++;
    gain.gained += e.resourceChange - (e.waste ?? 0);
    gain.wasted += e.waste ?? 0;
    bySource.set(e.ability.guid, gain);
  }

  return [...bySource.values()].sort((a, b) => b.gained - a.gained);
}

export interface ICastCount {
  abilityId: number;
  name: string;
  count: number;
}

/** Completed casts grouped by ability, most used first */
export function castCounts(data: IFightData): ICastCount[] {
  const counts = new Map<number, ICastCount>();

  for (const cast of data.casts) {
    if (cast.type !== 'cast' || cast.sourceID !== data.playerId) {
      continue;
    }
    const c = counts.get(cast.ability.guid) ?? { abilityId: cast.ability.guid, name: cast.ability.name, count: 0 };
    c.count++;
    counts.set(cast.ability.guid, c);
  }

  return [...counts.values()].sort((a, b) => b.count - a.count);
}

export interface IAuraUptime {
  abilityId: number;
  name: string;
  /** milliseconds */
  uptime: number;
  /** 0..1 of the fight */
  percent: number;
  applications: number;
}

/**
 * Uptime per aura. An aura is "up" while it is on any target, so overlapping applications on
 * different targets count once. An aura whose first event is a remove or refresh was already up
 * when the fight started.
 */
export function auraUptimes(
  events: (wcl.IBuffData | wcl.IDebuffData)[],
  start: number,
  end: number
): IAuraUptime[] {
  const duration = Math.max(1, end - start);
  const byAura = new Map<number, {
    name: string;
    open: Map<string, number>;
    seen: Set<string>;
    intervals: [number, number][];
    applications: number;
  }>();

  const sorted = [...events].sort((a, b) => a.timestamp - b.timestamp);
  for (const e of sorted) {
    let aura = byAura.get(e.ability.guid);
    if (!aura) {
      aura = { name: e.ability.name, open: new Map(), seen: new Set(), intervals: [], applications: 0 };
      byAura.set(e.ability.guid, aura);
    }

    const key = `${e.targetID}:${e.targetInstance ?? 0}`;
    const firstSeen = !aura.seen.has(key);
    aura.seen.add(key);

    if (e.type === 'applybuff' || e.type === 'applydebuff') {
      aura.applications++;
      if (!aura.open.has(key)) {
        aura.open.set(key, e.timestamp);
      }
    } else if (e.type === 'removebuff' || e.type === 'removedebuff') {
      const from = aura.open.get(key) ?? (firstSeen ? start : undefined);
      if (from !== undefined) {
        aura.intervals.push([from, e.timestamp]);
      }
      aura.open.delete(key);
    } else if (!aura.open.has(key) && firstSeen) {
      aura.open.set(key, start);
    }
  }

  return [...byAura.entries()]
    .map(([abilityId, aura]) => {
      const intervals = aura.intervals.concat([...aura.open.values()].map((from) => [from, end] as [number, number]));
      const up = mergedLength(intervals, start, end);
      return { abilityId, name: aura.name, uptime: up, percent: up / duration, applications: aura.applications };
    })
    .sort((a, b) => b.percent - a.percent);
}

/** Total length of the union of intervals, clipped to [start, end] */
export function mergedLength(intervals: [number, number][], start: number, end: number) {
  const clipped = intervals
    .map(([a, b]) => [Math.max(a, start), Math.min(b, end)] as [number, number])
    .filter(([a, b]) => b > a)
    .sort((x, y) => x[0] - y[0]);

  let total = 0;
  let curStart = -Infinity;
  let curEnd = -Infinity;
  for (const [a, b] of clipped) {
    if (a > curEnd) {
      if (curEnd > curStart) total += curEnd - curStart;
      curStart = a;
      curEnd = b;
    } else {
      curEnd = Math.max(curEnd, b);
    }
  }
  if (curEnd > curStart) total += curEnd - curStart;
  return total;
}

export interface ITalentSummary {
  /** Points per tree (Assassination / Combat / Subtlety) when the log gives tree totals */
  treePoints?: number[];
  /** Individual talents when the log gives them point by point */
  talents?: { id: number; rank: number }[];
  /** Short text such as "0/41/20" or "23 talents" */
  text: string;
}

/**
 * Normalise the talent data in a combatantinfo event. Classic logs usually give three entries, one
 * per tree, with the points in `id`. A per-talent list (id + rank) is also accepted. The Forever
 * shape is confirmed on the data check page; the raw data is always shown there too.
 */
export function summarizeTalents(combatant?: wcl.ICombatantData): ITalentSummary {
  const raw = combatant?.talentTree?.length ? combatant.talentTree : combatant?.talents;
  if (!raw || raw.length === 0) {
    return { text: 'No talents in log' };
  }

  const perTalent = raw.some((t) => typeof t.rank === 'number');
  if (!perTalent && raw.length === 3 && raw.every((t) => Number.isInteger(t.id) && t.id >= 0 && t.id <= 71)) {
    const treePoints = raw.map((t) => t.id);
    return { treePoints, text: treePoints.join('/') };
  }

  const talents = raw.map((t) => ({ id: t.id, rank: typeof t.rank === 'number' ? t.rank : 1 }));
  const points = talents.reduce((sum, t) => sum + t.rank, 0);
  return { talents, text: `${talents.length} talents, ${points} points` };
}
