import { IBuffData, ICastData, ICombatantData, IEnergizeData, ResourceType } from 'src/app/logs/interfaces';
import {
  auraUptimes, castCounts, IFightData, mergedLength, resourceGains, resourceTimeline, summarizeTalents
} from 'src/app/logs/models/fight-data';

const PLAYER = 13;

function fight(partial: Partial<IFightData> = {}): IFightData {
  return {
    logId: 'bK27aDF8g3dm1M6z', encounterId: 14, playerId: PLAYER, start: 0, end: 10000,
    casts: [], damage: [], buffs: [], enemyDebuffs: [], energize: [], deaths: {}, truncated: false,
    ...partial,
  };
}

function aura(type: IBuffData['type'], timestamp: number, guid: number, targetID = PLAYER): IBuffData {
  return { type, timestamp, targetID, targetInstance: 0, ability: { guid, name: `Aura ${guid}` } } as IBuffData;
}

function cast(timestamp: number, guid: number, energy?: number, combo?: number): ICastData {
  const classResources = [];
  if (energy !== undefined) classResources.push({ type: ResourceType.ENERGY, amount: energy, max: 100 });
  if (combo !== undefined) classResources.push({ type: ResourceType.COMBO_POINTS, amount: combo, max: 5 });
  return {
    type: 'cast', timestamp, sourceID: PLAYER, targetID: 1, targetInstance: 0,
    ability: { guid, name: `Spell ${guid}` }, classResources,
  } as unknown as ICastData;
}

function energize(timestamp: number, guid: number, type: ResourceType, change: number, waste = 0): IEnergizeData {
  return {
    type: 'energize', timestamp, sourceID: PLAYER, targetID: PLAYER, targetInstance: 0,
    ability: { guid, name: `Gain ${guid}` }, resourceChange: change, resourceChangeType: type, waste,
  } as unknown as IEnergizeData;
}

describe('mergedLength', () => {
  it('merges overlapping intervals and clips to the fight', () => {
    expect(mergedLength([[0, 3000], [2000, 5000], [8000, 12000]], 0, 10000)).toBe(7000);
  });
});

describe('auraUptimes', () => {
  it('measures a simple apply/remove', () => {
    const [up] = auraUptimes([aura('applybuff', 1000, 5171), aura('removebuff', 6000, 5171)], 0, 10000);
    expect(up.percent).toBeCloseTo(0.5);
    expect(up.applications).toBe(1);
  });

  it('treats an aura removed before any apply as up from the start', () => {
    const [up] = auraUptimes([aura('removebuff', 4000, 5171)], 0, 10000);
    expect(up.uptime).toBe(4000);
  });

  it('keeps an aura still up at the end of the fight', () => {
    const [up] = auraUptimes([aura('applybuff', 7000, 5171)], 0, 10000);
    expect(up.uptime).toBe(3000);
  });

  it('counts a debuff on two targets at once only once', () => {
    const [up] = auraUptimes([
      aura('applybuff', 0, 1943, 1), aura('applybuff', 2000, 1943, 2),
      aura('removebuff', 4000, 1943, 1), aura('removebuff', 5000, 1943, 2),
    ], 0, 10000);
    expect(up.uptime).toBe(5000);
  });
});

describe('resource helpers', () => {
  const data = fight({
    casts: [cast(2000, 1752, 40, 1), cast(1000, 1752, 85, 0), cast(3000, 6774, 60)],
    energize: [
      energize(1500, 5171, ResourceType.ENERGY, 20, 5),
      energize(2500, 5171, ResourceType.ENERGY, 20),
      energize(2000, 1752, ResourceType.COMBO_POINTS, 1),
    ],
  });

  it('builds a time-ordered energy timeline from cast snapshots', () => {
    expect(resourceTimeline(data, ResourceType.ENERGY).map((p) => p.amount)).toEqual([85, 40, 60]);
    expect(resourceTimeline(data, ResourceType.COMBO_POINTS).map((p) => p.amount)).toEqual([0, 1]);
  });

  it('groups energy gains by source and counts waste', () => {
    const [gain] = resourceGains(data, ResourceType.ENERGY);
    expect(gain).toEqual({ abilityId: 5171, name: 'Gain 5171', count: 2, gained: 35, wasted: 5 });
  });

  it('counts casts by ability', () => {
    expect(castCounts(data)).toEqual([
      { abilityId: 1752, name: 'Spell 1752', count: 2 },
      { abilityId: 6774, name: 'Spell 6774', count: 1 },
    ]);
  });
});

describe('summarizeTalents', () => {
  it('reads tree totals', () => {
    const c = { talents: [{ id: 0 }, { id: 41 }, { id: 20 }] } as ICombatantData;
    expect(summarizeTalents(c)).toEqual({ treePoints: [0, 41, 20], text: '0/41/20' });
  });

  it('reads a per-talent list', () => {
    const c = { talentTree: [{ id: 13732, rank: 5 }, { id: 13848, rank: 2 }] } as unknown as ICombatantData;
    expect(summarizeTalents(c).text).toBe('2 talents, 7 points');
  });

  it('handles a log without talents', () => {
    expect(summarizeTalents(undefined).text).toBe('No talents in log');
  });
});
