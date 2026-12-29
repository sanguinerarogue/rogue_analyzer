import { LogSummary } from 'src/app/logs/models/log-summary';
import { CombatantInfo } from 'src/app/logs/models/combatant-info';
import { PlayerAnalysis } from 'src/app/report/models/player-analysis';
import { LogsService } from 'src/app/logs/logs.service';
import { IFightData } from 'src/app/logs/models/fight-data';
import { HitType } from 'src/app/logs/models/hit-type.enum';
import { Spell } from 'src/app/logs/models/spell-data';
import { SpellId } from 'src/app/logs/models/spell-id.enum';
import { StatHighlights } from 'src/app/report/analysis/stat-highlights';
import { FlagKind, FlagSeverity, meleeless } from 'src/app/report/analysis/cast-flags';

const PLAYER = 13, BOSS = 50, START = 1000, END = 91000;

const log = new LogSummary('bK27aDF8g3dm1M6z', {
  title: 't', owner: 'o', friendlyPets: [], enemyPets: [],
  enemies: [{ id: BOSS, name: 'Elder Tangleclaw', type: 'Boss', icon: 'Boss', fights: [{ id: 14 }] }],
  fights: [{ id: 14, name: 'Elder Tangleclaw', start_time: START, end_time: END, durationSeconds: 90, boss: 1, originalBoss: 0 }],
  friendlies: [{ id: PLAYER, name: 'Stabby', type: 'Rogue', icon: 'Rogue-Combat', fights: [{ id: 14 }] }],
} as any);

const ability = (guid: number, name: string) => ({ guid, name, abilityIcon: `${guid}.jpg` });

function cast(timestamp: number, guid: number, name: string, energy?: [number, number], combo?: number) {
  const classResources: any[] = [];
  if (energy) classResources.push({ type: 3, amount: energy[0], max: 110, cost: energy[1] });
  if (combo !== undefined) classResources.push({ type: 4, amount: combo, max: 5, cost: combo });
  return { type: 'cast', timestamp, sourceID: PLAYER, targetID: BOSS, targetInstance: 0,
    ability: ability(guid, name), attackPower: 1800, hitPoints: 1, maxHitPoints: 1, classResources } as any;
}

function damage(timestamp: number, guid: number, name: string, amount: number, hitType = HitType.HIT, tick = false) {
  return { type: 'damage', timestamp, sourceID: PLAYER, targetID: BOSS, targetInstance: 0,
    ability: ability(guid, name), amount, hitType, tick } as any;
}

function analyze(partial: Partial<IFightData>) {
  const data: IFightData = {
    logId: log.id, encounterId: 14, playerId: PLAYER, start: START, end: END,
    casts: [], damage: [], buffs: [], enemyDebuffs: [], energize: [], deaths: {}, truncated: false,
    ...partial,
  };
  return new PlayerAnalysis(log, 14, 'Stabby', new CombatantInfo(), LogsService.encounterEvents(data), data);
}

const ticks = (from: number, count: number) =>
  Array.from({ length: count }, (_, i) => damage(from + 2000 * (i + 1), 11275, 'Rupture', 100, HitType.HIT, true));

describe('Rupture length from combo points (M2 shortcut fixed in M4)', () => {
  it('gives 3 ticks plus 1 per combo point', () => {
    const rupture = Spell.get(SpellId.RUPTURE);
    expect(Spell.dotTicks(rupture, 1)).toBe(4);
    expect(Spell.dotTicks(rupture, 3)).toBe(6);
    expect(Spell.dotTicks(rupture, 5)).toBe(8);
    expect(Spell.dotTicks(rupture, undefined)).toBe(8);
  });

  it('adds the Blood Splatter ticks to Rupture (+6s) and Garrote (+9s)', () => {
    const talents = new Map([[1329256, 1]]);
    expect(Spell.dotTicks(Spell.get(SpellId.RUPTURE), 4, talents)).toBe(10); // 20s
    expect(Spell.dotTicks(Spell.get(SpellId.RUPTURE), 5, talents)).toBe(11); // 22s
    expect(Spell.dotTicks(Spell.get(SpellId.GARROTE), 0, talents)).toBe(9); // 27s
    expect(Spell.dotTicks(Spell.get(SpellId.GARROTE), 0, new Map())).toBe(6); // 18s
  });

  it('expects a 3-point Rupture to tick 6 times and does not flag it', () => {
    const analysis = analyze({
      casts: [cast(2000, 11275, 'Rupture', [60, 25], 3)],
      damage: ticks(2000, 6),
      resourceSeries: { energy: [], comboPoints: [[1500, 3], [2000, 0]] },
    });
    const [rupture] = analysis.report.casts;
    expect(rupture.comboPoints).toBe(3);
    expect(rupture.maxInstances).toBe(6);
    expect(rupture.maxDuration).toBe(12);
    expect(rupture.hits).toBe(6);
    // No talents in this log, so the sim can't judge it, and the low-point flag only shows when the sim disagrees.
    expect(rupture.flags.map((f) => f.kind)).toEqual([]);
  });

  it('does not take the next Rupture\'s ticks into a short one', () => {
    // 2-point Rupture (5 ticks to 12000), then a 5-point one at 13000 with 8 ticks
    const analysis = analyze({
      casts: [cast(2000, 11275, 'Rupture', [60, 25], 2), cast(13000, 11275, 'Rupture', [60, 25], 5)],
      damage: [...ticks(2000, 5), ...ticks(13000, 8)],
    });
    const [first, second] = analysis.report.casts;
    expect(first.hits).toBe(5);
    expect(first.maxInstances).toBe(5);
    expect(second.hits).toBe(8);
    expect(second.clippedPreviousCast).toBe(false);
  });

  it('flags a Rupture refreshed with ticks left, on the refresh', () => {
    const analysis = analyze({
      casts: [cast(2000, 11275, 'Rupture', [60, 25], 5), cast(8500, 11275, 'Rupture', [60, 25], 5)],
      damage: [...ticks(2000, 3), ...ticks(8500, 8)],
    });
    const [first, second] = analysis.report.casts;
    expect(second.clippedPreviousCast).toBe(true);
    expect(second.clippedTicks).toBe(5);
    expect(second.flags[0].kind).toBe(FlagKind.CLIPPED_DOT);
    expect(first.flags.map((f) => f.kind)).not.toContain(FlagKind.MISSING_TICKS);
  });
});

describe('Cast list energy, combo points and flags', () => {
  const analysis = analyze({
    casts: [
      cast(2000, 11294, 'Sinister Strike', [110, 45]),     // opener at the cap: not flagged
      cast(3000, 11294, 'Sinister Strike', [70, 45]),
      cast(4000, 11294, 'Sinister Strike', [110, 45]),     // at the cap
      cast(5000, 11294, 'Sinister Strike', [90, 45]),      // at 5 combo points
      cast(6000, 11300, 'Eviscerate', [60, 35], 5),
      cast(14000, 11294, 'Sinister Strike', [110, 45]),    // after an 8s gap with melee going: info only; capped
      cast(25000, 11294, 'Sinister Strike', [110, 45]),    // after an 11s gap without melee
      cast(26000, 9512, 'Restore Energy', [70, 0]),        // Thistle Tea
      cast(26500, 11294, 'Sinister Strike', [110, 45]),    // full from the tea: not flagged
    ],
    damage: [
      damage(2000, 11294, 'Sinister Strike', 700),
      damage(3000, 11294, 'Sinister Strike', 0, HitType.DODGE),
      damage(4000, 11294, 'Sinister Strike', 700),
      damage(5000, 11294, 'Sinister Strike', 700),
      damage(6000, 11300, 'Eviscerate', 1500),
      damage(14000, 11294, 'Sinister Strike', 700),
      damage(25000, 11294, 'Sinister Strike', 700),
      // swings every 1.5s from 1.5s to 15s, then none until 24s
      ...Array.from({ length: 10 }, (_, i) => damage(1500 + 1500 * i, 1, 'Melee', 300)),
      damage(24000, 1, 'Melee', 300),
    ],
    resourceSeries: {
      energy: [],
      // a gain can be logged a millisecond before the cast that caused it (seen on the test log)
      comboPoints: [[2000, 1], [3000, 1], [3999, 2], [4500, 5], [5000, 5], [6000, 0], [14000, 1], [25000, 2]],
    },
  });
  const casts = analysis.report.casts;
  const kinds = (i: number) => casts[i].flags.map((f) => f.kind);

  it('reads energy from the cast and combo points before it', () => {
    expect(casts[1].energy).toBe(70);
    expect(casts[1].energyCost).toBe(45);
    expect(casts[1].energyMax).toBe(110);
    expect(casts[0].comboPoints).toBe(0);
    expect(casts[2].comboPoints).toBe(1);
    expect(casts[3].comboPoints).toBe(5);
    expect(casts[4].comboPoints).toBe(5); // from the finisher's own snapshot
  });

  it('flags a builder at 5 combo points as a warning', () => {
    expect(kinds(3)).toEqual([FlagKind.WASTED_COMBO_POINTS]);
    expect(casts[3].flags[0].severity).toBe(FlagSeverity.WARNING);
  });

  it('flags energy at the cap, except on the opener', () => {
    expect(kinds(0)).toEqual([]);
    expect(kinds(2)).toEqual([FlagKind.ENERGY_CAPPED]);
    expect(kinds(8)).toEqual([]);
  });

  it('flags avoided attacks', () => {
    expect(kinds(1)).toEqual([FlagKind.FAILED]);
    expect(casts[1].flags[0].label).toBe('Dodge');
  });

  it('splits long gaps by auto-attacks', () => {
    const gap = casts[4].flags.find((f) => f.kind === FlagKind.GAP)!;
    expect(gap.severity).toBe(FlagSeverity.INFO);
    expect(gap.label).toBe('8.0s gap');
    const noMelee = casts[5].flags.find((f) => f.kind === FlagKind.GAP)!;
    expect(noMelee.severity).toBe(FlagSeverity.NOTICE);
    expect(noMelee.label).toBe('11.0s gap, no melee');
    expect(casts[6].flags.find((f) => f.kind === FlagKind.GAP)).toBeUndefined();
  });

  it('colours casts by their worst flag', () => {
    const highlight = new StatHighlights(analysis);
    expect(highlight.overall(casts[3])).toBe('warning');
    expect(highlight.overall(casts[2])).toBe('notice');
    expect(highlight.overall(casts[0])).toBe('normal');
  });
});

describe('meleeless', () => {
  it('counts only the stretches without swings', () => {
    const swings = [0, 1500, 3000, 4500, 12000, 13500];
    expect(meleeless(swings, 1000, 4000)).toBe(0);
    expect(meleeless(swings, 5000, 11000)).toBe(6000);
    expect(meleeless(swings, 4000, 13000)).toBe(7500);
  });
});
