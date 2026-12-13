import { LogSummary } from 'src/app/logs/models/log-summary';
import { CombatantInfo } from 'src/app/logs/models/combatant-info';
import { PlayerAnalysis } from 'src/app/report/models/player-analysis';
import { LogsService } from 'src/app/logs/logs.service';
import { IFightData } from 'src/app/logs/models/fight-data';
import { SimVerdict } from 'src/app/report/sim/sim-compare';
import { talentRanks } from 'src/app/logs/models/talent-ids';

const PLAYER = 13, BOSS = 50, START = 1000, END = 181000;

const log = new LogSummary('bK27aDF8g3dm1M6z', {
  title: 't', owner: 'o', friendlyPets: [], enemyPets: [],
  enemies: [{ id: BOSS, name: 'Elder Tangleclaw', type: 'Boss', icon: 'Boss', fights: [{ id: 14 }] }],
  fights: [{ id: 14, name: 'Elder Tangleclaw', start_time: START, end_time: END, durationSeconds: 180, boss: 1, originalBoss: 0 }],
  friendlies: [{ id: PLAYER, name: 'Stabby', type: 'Rogue', icon: 'Rogue-Combat', fights: [{ id: 14 }] }],
} as any);

/** Combat Sinister Strike talents as the test log lists them (Warcraft Logs talent entries). */
const COMBAT_TALENTS = [
  [130449, 2], [130437, 3], [130444, 1], [130445, 2], [130450, 3], [130451, 5], [130453, 1], [130455, 2], [130461, 2],
  [130456, 5], [130457, 1], [130459, 3], [130465, 2], [130466, 3], [130467, 1], [130468, 3], [130469, 5], [130470, 2],
  [130488, 2], [133482, 1], [141297, 2],
].map(([id, rank]) => ({ id, rank, nodeID: 0 }));

const ability = (guid: number, name: string) => ({ guid, name, abilityIcon: `${guid}.jpg` });

function cast(timestamp: number, guid: number, name: string, energy: number, cost: number, combo?: number) {
  const classResources: any[] = [{ type: 3, amount: energy, max: 100, cost }];
  if (combo !== undefined) classResources.push({ type: 4, amount: combo, max: 5, cost: combo });
  return { type: 'cast', timestamp, sourceID: PLAYER, targetID: BOSS, targetInstance: 0,
    ability: ability(guid, name), attackPower: 1800, hitPoints: 1, maxHitPoints: 1, classResources } as any;
}

const buff = (timestamp: number, type: string, guid: number, name: string) =>
  ({ type, timestamp, sourceID: PLAYER, targetID: PLAYER, targetInstance: 0, ability: ability(guid, name) } as any);

function analyze(partial: Partial<IFightData>, talents: any[] | null = COMBAT_TALENTS) {
  const data: IFightData = {
    logId: log.id, encounterId: 14, playerId: PLAYER, start: START, end: END,
    casts: [], damage: [], buffs: [], enemyDebuffs: [], energize: [], deaths: {}, truncated: false,
    combatant: { type: 'combatantinfo', talentTree: talents ?? undefined, gear: [], auras: [] } as any,
    ...partial,
  };
  return new PlayerAnalysis(log, 14, 'Stabby', new CombatantInfo(), LogsService.encounterEvents(data), data);
}

describe('talentRanks', () => {
  it('maps the test log talents to talent spell ids (21 talents, 51 points)', () => {
    const t = talentRanks({ talentTree: COMBAT_TALENTS } as any)!;
    expect(t.unmappedTalentIds).toEqual([]);
    expect(t.ranks.size).toBe(21);
    expect([...t.ranks.values()].reduce((a, b) => a + b, 0)).toBe(51);
    expect(t.ranks.get(14165)).toBe(3); // Improved Slice and Dice
    expect(t.ranks.get(13750)).toBe(1); // Adrenaline Rush
    expect(t.ranks.has(14278)).toBe(false); // no Ghostly Strike
  });
});

describe('Sim comparison (M5) with the WoWSims Forever default rotation', () => {
  const data: Partial<IFightData> = {
    casts: [
      cast(1200, 1857, 'Vanish', 100, 0),
      cast(1300, 1329549, 'Shank', 70, 5),
      cast(2000, 11294, 'Sinister Strike', 60, 45),
      cast(3000, 6774, 'Slice and Dice', 60, 25, 1),
      cast(4000, 11294, 'Sinister Strike', 60, 45),
      cast(5000, 11300, 'Eviscerate', 60, 35, 1),
      cast(6000, 11294, 'Sinister Strike', 60, 45),
      cast(7000, 11300, 'Eviscerate', 35, 35, 5),
      cast(8000, 1769, 'Kick', 60, 25),
      cast(8500, 12345, 'Mystery Potion', 60, 0),
      cast(15500, 6774, 'Slice and Dice', 90, 25, 1), // above 80 energy: no Shank
    ],
    damage: [
      { type: 'damage', timestamp: 1800, sourceID: PLAYER, targetID: BOSS, targetInstance: 0, ability: ability(1, 'Melee'), amount: 0, hitType: 8 } as any,
      { type: 'damage', timestamp: 2500, sourceID: PLAYER, targetID: BOSS, targetInstance: 0, ability: ability(1, 'Melee'), amount: 300, hitType: 1 } as any,
    ],
    interrupts: [
      { type: 'interrupt', timestamp: 8010, sourceID: PLAYER, targetID: BOSS, targetInstance: 0, ability: ability(1769, 'Kick'),
        extraAbility: ability(9, 'Totem Bolt') } as any,
    ],
    buffs: [
      buff(3005, 'applybuff', 6774, 'Slice and Dice'),
      buff(15505, 'refreshbuff', 6774, 'Slice and Dice'),
    ],
    resourceSeries: {
      energy: [],
      comboPoints: [[1000, 0], [2010, 1], [3010, 0], [4010, 1], [5010, 0], [5500, 5], [6010, 5], [6900, 5], [15000, 1], [15510, 0]],
    },
  };
  const analysis = analyze(data);
  const casts = analysis.report.casts;
  const at = (ts: number) => casts.find((c) => c.castStart === ts)!;

  it('does not judge off-GCD casts', () => {
    expect(at(1200).sim?.verdict).toBe(SimVerdict.NOT_JUDGED);
  });

  it('matches Shank on cooldown, Sinister Strike below 5 CP and Slice and Dice when it is down', () => {
    expect(at(1300).sim?.verdict).toBe(SimVerdict.MATCH);
    expect(at(2000).sim?.verdict).toBe(SimVerdict.MATCH);
    expect(at(3000).sim?.verdict).toBe(SimVerdict.MATCH);
    expect(at(4000).sim?.verdict).toBe(SimVerdict.MATCH);
  });

  it('wants Sinister Strike instead of a 1-point Eviscerate', () => {
    const sim = at(5000).sim!;
    expect(sim.verdict).toBe(SimVerdict.DIFFER);
    expect(sim.wantedName).toBe('Sinister Strike');
  });

  it('wants Eviscerate at 5 combo points, and flags the ready Cold Blood once', () => {
    const sim = at(6000).sim!;
    expect(sim.verdict).toBe(SimVerdict.DIFFER);
    expect(sim.wantedName).toBe('Eviscerate');
    expect(sim.alsoUsed).toEqual([]); // Cold Blood is set aside (deferrable)
    expect(sim.reason).toContain('Cold Blood ready');
    expect(sim.reason).toContain('noted once on the scorecard');
    expect(sim.heldCooldowns).toEqual(['Cold Blood']);
  });

  it('flags each held cooldown only once while it stays ready', () => {
    for (const name of ['Cold Blood', 'Adrenaline Rush']) {
      const mentions = casts.filter((c) => c.sim?.reason.includes(`${name} ready`) || c.sim?.reason.includes(`${name} and`));
      expect(mentions.length).toBe(1);
    }
  });

  it('judges a cast on the next row when the only difference is a held cooldown, and notes the cooldown', () => {
    const sim = at(7000).sim!;
    expect(sim.verdict).toBe(SimVerdict.MATCH);
    expect(sim.heldCooldowns).toEqual(['Adrenaline Rush']);
    expect(sim.reason).toContain('Adrenaline Rush ready');
  });

  it('lists each held cooldown once on the scorecard', () => {
    const item = analysis.scorecard?.items.find((i) => i.key === 'held-cooldowns');
    expect(item?.value).toContain('Adrenaline Rush');
    expect(item?.value).toContain('Cold Blood');
    expect(item?.value).not.toContain('×');
  });

  it('counts a Slice and Dice refresh half a second early as a match (1 s tolerance)', () => {
    const sim = at(15500).sim!;
    expect(sim.verdict).toBe(SimVerdict.MATCH);
    expect(sim.withinTolerance).toBe(true);
  });

  it('shows the low combo point finisher flag only when the sim disagrees', () => {
    expect(at(5000).flags.map((f) => f.kind)).toContain('low-cp');
    expect(at(7000).flags.map((f) => f.kind)).not.toContain('low-cp'); // 5 points
  });

  it('flags parried auto-attacks on the next GCD cast', () => {
    expect(at(2000).flags.find((f) => f.kind === 'parried')?.label).toBe('Melee parried ×1');
    expect(at(3000).flags.map((f) => f.kind)).not.toContain('parried');
  });

  it('shows Kick interrupts without judging, and lists unknown spells as unresolved', () => {
    expect(at(8000).sim?.verdict).toBe(SimVerdict.NOT_JUDGED);
    expect(at(8000).flags.find((f) => f.kind === 'interrupt')?.label).toBe('Interrupted Totem Bolt');
    expect(at(8500).sim?.verdict).toBe(SimVerdict.NOT_JUDGED);
    expect(at(8500).flags.map((f) => f.label)).toContain('Unresolved');
  });

  it("can't judge talent rows when the log has no talents", () => {
    const noTalents = analyze(data, null).report.casts;
    const verdicts = noTalents.map((c) => c.sim?.verdict);
    expect(verdicts).toContain(SimVerdict.CANT_JUDGE);
    expect(verdicts).not.toContain(SimVerdict.DIFFER);
  });
});

describe('Held cooldowns and Eureka! (the owner, 2026-12-13)', () => {
  it('does not pool energy for Eureka! (gnome racial) after it was used', () => {
    const casts = analyze({
      casts: [
        cast(1100, 13750, 'Adrenaline Rush', 100, 0),
        cast(1150, 1259812, 'Eureka!', 100, 0),
        cast(2200, 11294, 'Sinister Strike', 60, 45),
        cast(3200, 11294, 'Sinister Strike', 55, 45),
        cast(4200, 11294, 'Sinister Strike', 50, 45),
      ],
      resourceSeries: { energy: [], comboPoints: [[1000, 0], [2210, 1], [3210, 2], [4210, 3]] },
    }).report.casts;
    expect(casts.find((c) => c.name === 'Eureka!')?.sim?.verdict).toBe(SimVerdict.NOT_JUDGED);
    const verdicts = casts.filter((c) => c.name === 'Sinister Strike').map((c) => c.sim?.wantedName);
    expect(verdicts).not.toContain('Wait');
  });

  it('flags a ready Vanish once, then judges the rest of the casts with it set aside', () => {
    const casts = analyze({
      casts: [
        cast(1300, 1329549, 'Shank', 70, 5),
        cast(2300, 11294, 'Sinister Strike', 80, 45),
        cast(3300, 11294, 'Sinister Strike', 80, 45),
        cast(4300, 11294, 'Sinister Strike', 80, 45),
      ],
      resourceSeries: { energy: [], comboPoints: [[1000, 0], [2310, 1], [3310, 2], [4310, 3]] },
    }).report.casts;
    const vanish = casts.filter((c) => c.sim?.reason.includes('Vanish ready'));
    expect(vanish.length).toBe(1);
    expect(vanish[0].sim?.reason).toContain('row 4');
    expect(casts.filter((c) => c.sim?.wantedName === 'Garrote')).toEqual([]);
  });

  it('turns on "Use Expose Armor" when the player casts Expose Armor', () => {
    const base = [
      cast(1300, 1329549, 'Shank', 70, 5),
      cast(2300, 11294, 'Sinister Strike', 80, 45),
    ];
    const ea = cast(4300, 11198, 'Expose Armor', 60, 25, 5);
    const resourceSeries = { energy: [], comboPoints: [[1000, 0], [2310, 1], [3000, 5], [4310, 0]] as [number, number][] };
    const withEa = analyze({ casts: [...base, ea], resourceSeries }).report.casts;
    expect(withEa.find((c) => c.castStart === 4300)?.sim?.verdict).toBe(SimVerdict.MATCH);
  });
});
