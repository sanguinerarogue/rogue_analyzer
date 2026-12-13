import { IFightData } from 'src/app/logs/models/fight-data';
import { SpellId } from 'src/app/logs/models/spell-id.enum';
import { AuraId } from 'src/app/logs/models/aura-id.enum';
import {
  buildScorecard, energyCap, Grade, grade, levelBefore, meleeDowntime, possibleUses, primaryTarget, SCORECARD_RULES,
  stackProfile
} from 'src/app/report/scorecard/scorecard';
import { fightFacts, fightRules } from 'src/app/report/rules/fight-rules';

const PLAYER = 13, BOSS = 49, TOTEM = 54, START = 0, END = 100000;

const ability = (guid: number, name: string) => ({ guid, name });

function fight(partial: Partial<IFightData> = {}): IFightData {
  return {
    logId: 'bK27aDF8g3dm1M6z', encounterId: 14, playerId: PLAYER, start: START, end: END,
    casts: [], damage: [], buffs: [], enemyDebuffs: [], energize: [], deaths: {}, truncated: false,
    ...partial,
  };
}

const cast = (timestamp: number, guid: number, name: string, target = BOSS) =>
  ({ type: 'cast', timestamp, sourceID: PLAYER, targetID: target, targetInstance: 0, ability: ability(guid, name) }) as any;
const hit = (timestamp: number, guid: number, name: string, amount: number, target = BOSS) =>
  ({ type: 'damage', timestamp, sourceID: PLAYER, targetID: target, targetInstance: 0, ability: ability(guid, name), amount, hitType: 1 }) as any;
const buff = (type: string, timestamp: number, guid: number, name: string) =>
  ({ type, timestamp, sourceID: PLAYER, targetID: PLAYER, targetInstance: 0, ability: ability(guid, name) }) as any;
const debuff = (type: string, timestamp: number, guid: number, name: string, stack?: number, target = BOSS) =>
  ({ type, timestamp, sourceID: PLAYER, targetID: target, ability: ability(guid, name), stack }) as any;

describe('grade', () => {
  it('grades higher-is-better and lower-is-better thresholds', () => {
    const snd = { good: 0.90, okay: 0.80 };
    expect(grade(0.95, snd)).toBe(Grade.GOOD);
    expect(grade(0.85, snd)).toBe(Grade.OKAY);
    expect(grade(0.5, snd)).toBe(Grade.POOR);
    expect(grade(0.01, SCORECARD_RULES.energyCapTime)).toBe(Grade.GOOD);
    expect(grade(0.04, SCORECARD_RULES.energyCapTime)).toBe(Grade.OKAY);
    expect(grade(0.2, SCORECARD_RULES.energyCapTime)).toBe(Grade.POOR);
  });
});

describe('meleeDowntime', () => {
  it('ignores normal spacing and counts long gaps less one spacing', () => {
    const swings = [];
    for (let t = 500; t <= 20000; t += 1000) swings.push(t);
    for (let t = 30000; t <= 40000; t += 1000) swings.push(t); // 10s gap after 20000
    const { downtime, gaps } = meleeDowntime(swings, 0, 40000);
    expect(gaps).toBe(1);
    expect(downtime).toBe(9500);
  });

  it('counts the whole fight as down without swings', () => {
    expect(meleeDowntime([], 0, 5000).downtime).toBe(5000);
  });
});

describe('energyCap', () => {
  const rate = () => 10;

  it('counts time from reaching the cap to the next spend', () => {
    // 80 energy at 0s, reaches 100 at 2s, spends at 5s -> 3s capped, 30 energy lost
    const { capped, wasted } = energyCap([[0, 80], [5000, 55]], 100, 0, 5000, rate);
    expect(capped).toBe(3000);
    expect(wasted).toBeCloseTo(30);
  });

  it('counts nothing when energy is still climbing', () => {
    expect(energyCap([[0, 20], [3000, 50]], 100, 0, 3000, rate).capped).toBe(0);
  });

  it('counts a whole interval spent at the cap', () => {
    expect(energyCap([[0, 100], [4000, 100], [5000, 60]], 100, 0, 5000, rate).capped).toBe(5000);
  });
});

describe('levelBefore', () => {
  const series: [number, number][] = [[1000, 1], [2000, 2], [3000, 5], [4000, 5]];
  it('reads the level before a cast, ignoring the cast\'s own gain', () => {
    expect(levelBefore(series, 500)).toBeUndefined();
    expect(levelBefore(series, 2004)).toBe(1); // gain logged 4ms before the cast
    expect(levelBefore(series, 3500)).toBe(5);
  });
});

describe('stackProfile', () => {
  it('weights stacks by time', () => {
    const events = [
      debuff('applydebuff', 0, 11354, 'Deadly Poison IV'),
      debuff('applydebuffstack', 5000, 11354, 'Deadly Poison IV', 5),
      debuff('removedebuff', 10000, 11354, 'Deadly Poison IV'),
    ];
    const p = stackProfile(events, 5, 0, 20000);
    expect(p.average).toBeCloseTo((1 * 5000 + 5 * 5000) / 20000);
    expect(p.atMax).toBeCloseTo(0.25);
  });
});

describe('possibleUses', () => {
  it('counts the pull use plus one per cooldown', () => {
    expect(possibleUses(218000, 180000)).toBe(2);
    expect(possibleUses(218000, 300000)).toBe(1);
    expect(possibleUses(218000, 10000)).toBe(22);
  });
});

describe('primaryTarget', () => {
  it('prefers the boss the player hit, over adds', () => {
    const data = fight({ damage: [hit(1000, 1, 'Melee', 100, BOSS), hit(2000, 1, 'Melee', 5000, TOTEM)] });
    expect(primaryTarget(data, [BOSS])).toBe(BOSS);
    expect(primaryTarget(data, [])).toBe(TOTEM);
  });
});

describe('buildScorecard', () => {
  const swings = [];
  for (let t = 1000; t <= END; t += 1000) swings.push(hit(t, SpellId.MELEE, 'Melee', 100));

  const data = fight({
    casts: [
      cast(1000, 11294, 'Sinister Strike'),
      cast(2000, 6774, 'Slice and Dice'),
      cast(3000, 11294, 'Sinister Strike'),
      cast(4000, 11294, 'Sinister Strike'), // at 5 combo points
      cast(5000, SpellId.SHANK, 'Shank'),
      cast(6000, SpellId.COLD_BLOOD, 'Cold Blood'),
    ],
    damage: [...swings, hit(3000, 11337, 'Instant Poison VI', 300)],
    buffs: [
      buff('applybuff', 2000, AuraId.SLICE_AND_DICE, 'Slice and Dice'),
      buff('removebuff', 92000, AuraId.SLICE_AND_DICE, 'Slice and Dice'),
    ],
    enemyDebuffs: [
      debuff('applydebuff', 1000, 11354, 'Deadly Poison IV'),
      debuff('applydebuffstack', 3000, 11354, 'Deadly Poison IV', 5),
    ],
    resourceSeries: {
      energy: [[1000, 100], [1500, 55], [2000, 60], [3000, 45]],
      comboPoints: [[1000, 1], [1990, 0], [2000, 1], [3000, 5]],
    },
  });
  const card = buildScorecard(data, [BOSS]);
  const item = (key: string) => card.items.find((i) => i.key === key)!;

  it('grades Slice and Dice and melee uptime', () => {
    expect(item('snd').value).toBe('90%');
    expect(item('snd').grade).toBe(Grade.GOOD);
    expect(item('melee').value).toBe('100%');
  });

  it('counts builders pressed at 5 combo points, not Shank', () => {
    expect(item('combo').value).toBe('1');
    expect(item('combo').detail).toContain('of 3');
  });

  it('shows Deadly Poison uptime and stacks on the boss', () => {
    const dp = item(`poison-${AuraId.DEADLY_POISON}`);
    expect(dp.label).toBe('Deadly Poison uptime');
    expect(dp.value).toBe('99%');
    expect(item('poison-instant').value).toBe('1');
  });

  it('lists Shank and Vanish always and talent cooldowns once pressed (no talents in the log)', () => {
    expect(card.cooldowns.map((c) => `${c.label} ${c.value}`)).toEqual(['Shank 1 / 11', 'Cold Blood 1 / 1', 'Vanish 0 / 1']);
    expect(card.cooldowns[0].grade).toBe(Grade.POOR);
    expect(card.cooldowns[1].grade).toBe(Grade.GOOD);
    expect(card.cooldowns[2].grade).toBe(Grade.POOR);
  });

  it('grades Slice and Dice only for builds with Improved Slice and Dice', () => {
    const card = (d: IFightData) => buildScorecard(d, [BOSS], [], fightRules(fightFacts(d)));
    const ea = card(fight({ ...data, combatant: { talentTree: [{ id: 130446, rank: 2 }] } as any }));
    const snd = ea.items.find((i) => i.key === 'snd')!;
    expect(snd.grade).toBe(Grade.INFO);
    expect(snd.detail).toContain('no Improved Slice and Dice');
    const isnd = card(fight({ ...data, combatant: { talentTree: [{ id: 130468, rank: 2 }] } as any }));
    expect(isnd.items.find((i) => i.key === 'snd')!.grade).toBe(Grade.GOOD);
  });

  it('makes Slice and Dice optional and grades Garrote for Subtlety (the owner, 2026-12-13)', () => {
    // Improved Slice and Dice 2 (Assassination) + Ghostly Strike, Hemorrhage, Death Mark, Premeditation (Subtlety)
    const sub = fight({ ...data, combatant: { talentTree: [
      { id: 130468, rank: 2 }, { id: 130483, rank: 1 }, { id: 130477, rank: 1 }, { id: 137864, rank: 1 }, { id: 130472, rank: 1 },
    ] } as any });
    const card = buildScorecard(sub, [BOSS], [], fightRules(fightFacts(sub)));
    const snd = card.items.find((i) => i.key === 'snd')!;
    expect(snd.grade).toBe(Grade.INFO);
    expect(snd.detail).toContain('optional for Subtlety');
    const garrote = card.items.find((i) => i.key === 'garrote')!;
    expect(garrote.grade).toBe(Grade.POOR); // never applied, but key for Subtlety
    expect(card.rules.some((r) => r.startsWith('Subtlety'))).toBe(true);
  });

  it('lists a talent cooldown that was never pressed when the talents have it (M5)', () => {
    const withTalents = buildScorecard(fight({ ...data, combatant: { talentTree: [{ id: 130453, rank: 1 }] } as any }), [BOSS]);
    expect(withTalents.cooldowns.map((c) => c.label)).toContain('Adrenaline Rush');
    expect(withTalents.cooldowns.map((c) => c.label)).not.toContain('Blade Flurry');
  });

  it("says can't judge without resource levels", () => {
    const bare = buildScorecard(fight({ casts: data.casts }), [BOSS]);
    expect(bare.items.find((i) => i.key === 'energy')!.grade).toBe(Grade.CANT_JUDGE);
    expect(bare.items.find((i) => i.key === 'combo')!.grade).toBe(Grade.CANT_JUDGE);
  });
});
