import { LogSummary } from 'src/app/logs/models/log-summary';
import { CombatantInfo } from 'src/app/logs/models/combatant-info';
import { PlayerAnalysis } from 'src/app/report/models/player-analysis';
import { LogsService } from 'src/app/logs/logs.service';
import { IFightData } from 'src/app/logs/models/fight-data';
import { HitType } from 'src/app/logs/models/hit-type.enum';
import { SpellId } from 'src/app/logs/models/spell-id.enum';
import { AuraId } from 'src/app/logs/models/aura-id.enum';

const PLAYER = 13, BOSS = 50, START = 1000, END = 61000;

const log = new LogSummary('bK27aDF8g3dm1M6z', {
  title: 't', owner: 'o', friendlyPets: [], enemyPets: [],
  enemies: [{ id: BOSS, name: 'Elder Tangleclaw', type: 'Boss', icon: 'Boss', fights: [{ id: 14 }] }],
  fights: [{ id: 14, name: 'Elder Tangleclaw', start_time: START, end_time: END, durationSeconds: 60, boss: 1, originalBoss: 0 }],
  friendlies: [{ id: PLAYER, name: 'Stabby', type: 'Rogue', icon: 'Rogue-Combat', fights: [{ id: 14 }] }],
} as any);

const ability = (guid: number, name: string) => ({ guid, name, abilityIcon: `${guid}.jpg` });

function cast(timestamp: number, guid: number, name: string) {
  return { type: 'cast', timestamp, sourceID: PLAYER, targetID: BOSS, targetInstance: 0,
    ability: ability(guid, name), attackPower: 1800, hitPoints: 1, maxHitPoints: 1 } as any;
}

function damage(timestamp: number, guid: number, name: string, amount: number, hitType = HitType.HIT) {
  return { type: 'damage', timestamp, sourceID: PLAYER, targetID: BOSS, targetInstance: 0,
    ability: ability(guid, name), amount, hitType, tick: false } as any;
}

function fightData(partial: Partial<IFightData>): IFightData {
  return {
    logId: log.id, encounterId: 14, playerId: PLAYER, start: START, end: END,
    casts: [], damage: [], buffs: [], enemyDebuffs: [], energize: [], deaths: {}, truncated: false,
    ...partial,
  };
}

describe('PlayerAnalysis with Rogue spells', () => {
  const data = fightData({
    casts: [
      cast(2000, 11294, 'Sinister Strike'),
      cast(3000, 6774, 'Slice and Dice'),
      cast(4000, 11294, 'Sinister Strike'),
      cast(5000, 11300, 'Eviscerate'),
      cast(6000, 12345, 'Not a Rogue spell'),
    ],
    damage: [
      damage(2000, 11294, 'Sinister Strike', 700),
      damage(2100, 1, 'Melee', 300),
      damage(4000, 11294, 'Sinister Strike', 0, HitType.DODGE),
      damage(5000, 11300, 'Eviscerate', 1500, HitType.CRIT),
    ],
    buffs: [
      { type: 'applybuff', timestamp: 3000, sourceID: PLAYER, targetID: PLAYER, targetInstance: 0,
        ability: ability(6774, 'Slice and Dice') } as any,
      { type: 'applybuff', timestamp: 3500, sourceID: 6, targetID: PLAYER, targetInstance: 0,
        ability: ability(10929, 'Renew') } as any,
    ],
  });

  const analysis = new PlayerAnalysis(log, 14, 'Stabby', new CombatantInfo(), LogsService.encounterEvents(data));
  const casts = analysis.report.casts;

  it('lists casts of spells not in the Rogue table as unresolved', () => {
    expect(casts.map((c) => c.name)).toEqual(['Sinister Strike', 'Slice and Dice', 'Sinister Strike', 'Eviscerate', 'Not a Rogue spell']);
    const unknown = casts[4];
    expect(unknown.flags.map((f) => f.label)).toContain('Unresolved');
  });

  it('attaches damage and marks avoided attacks', () => {
    expect(casts[0].totalDamage).toBe(700);
    expect(casts[0].icon).toBe('11294.jpg');
    expect(casts[0].attackPower).toBe(1800);
    expect(casts[2].failed).toBe(true);
    expect(casts[2].failedLabel).toBe('Dodge');
    expect(casts[3].crit).toBe(true);
  });

  it('uses rank and GCD from the sim data', () => {
    expect(casts[3].spellId).toBe(SpellId.EVISCERATE);
    expect(casts[3].rank).toBe(8);
    expect(casts[3].downranked).toBe(false); // rank 9 can't be learned on Forever
    expect(casts.slice(0, 4).every((c) => c.gcd === 1)).toBe(true);
    expect(analysis.totalGcds).toBe(60);
  });

  it('tracks Rogue buffs on later casts and ignores untracked ones', () => {
    expect(casts[2].hasBuff(AuraId.SLICE_AND_DICE)).toBe(true);
    expect(casts[2].buffs.map((b) => b.name)).toEqual(['Slice and Dice']);
  });

  it('sums damage in the report stats', () => {
    expect(analysis.report.stats.totalDamage).toBe(2200);
  });
});
