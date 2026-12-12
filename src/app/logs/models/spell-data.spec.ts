import { ComboPointRole, DamageType, GCD_SECONDS, Spell } from 'src/app/logs/models/spell-data';
import { SpellId } from 'src/app/logs/models/spell-id.enum';
import { AuraId } from 'src/app/logs/models/aura-id.enum';
import { Buff } from 'src/app/logs/models/buff-data';
import { RogueSpellData } from 'src/app/logs/models/rogue-spell-data.generated';
import { IEventData } from 'src/app/logs/interfaces';

describe('Rogue spell table', () => {
  it('maps every rank from the sim data to the max-rank spell', () => {
    const ss = Spell.baseData(SpellId.SINISTER_STRIKE);
    expect(ss.maxRank).toBe(8);
    expect(Spell.baseData(1752)).toBe(ss);              // rank 1
    expect(Spell.rank(11293, ss)).toBe(7);
    expect(Spell.rank(SpellId.SINISTER_STRIKE, ss)).toBe(8);
  });

  it('reads costs, cooldowns and combo points from the sim data', () => {
    const ss = Spell.baseData(SpellId.SINISTER_STRIKE);
    expect(ss.energy).toBe(45);
    expect(ss.comboPoints).toBe(1);
    expect(ss.role).toBe(ComboPointRole.BUILDER);
    expect(ss.gcd).toBe(true);

    expect(Spell.baseData(SpellId.ADRENALINE_RUSH).cooldown).toBe(300);
    expect(Spell.baseData(SpellId.BLADE_FLURRY).cooldown).toBe(120);
    expect(Spell.baseData(SpellId.COLD_BLOOD).gcd).toBe(false);
    expect(Spell.baseData(SpellId.VANISH).cooldown).toBe(300); // category cooldown
    expect(Spell.baseData(SpellId.SHANK).cooldown).toBe(10);
    expect(Spell.baseData(SpellId.EVISCERATE).role).toBe(ComboPointRole.FINISHER);
    expect(Spell.baseData(SpellId.RUPTURE).damageType).toBe(DamageType.DOT);
    expect(GCD_SECONDS).toBe(1);
  });

  it('knows every cast id in the Elder Tangleclaw test log', () => {
    // casts by the Combat Rogue (source 13) in fight 14
    for (const id of [11294, 6774, 1329549, 11300, 13877, 13750, 14177, 11305, 1857, 9512]) {
      expect(Spell.baseData(id), `spell ${id}`).toBeDefined();
    }

    // Eviscerate rank 8 in the log; the sim data has a rank 9 (31016)
    expect(Spell.rank(11300, Spell.baseData(SpellId.EVISCERATE))).toBe(8);
    // Book ranks that can't be learned on Forever don't count as the max rank.
    expect(Spell.baseData(SpellId.EVISCERATE).maxRank).toBe(8);
    expect(Spell.rank(SpellId.EVISCERATE, Spell.baseData(SpellId.EVISCERATE))).toBe(9);
    expect(Spell.baseData(SpellId.SINISTER_STRIKE).maxRank).toBe(8);
    expect(Spell.baseData(SpellId.BACKSTAB).maxRank).toBe(8);
    expect(Spell.baseData(SpellId.FEINT).maxRank).toBe(4);
  });

  it('uses the max rank of each ladder as the SpellId', () => {
    for (const spell of Object.values(Spell.data)) {
      if (spell.simLadder) {
        const ranks = RogueSpellData[spell.simLadder].ranks;
        expect(ranks[ranks.length - 1].id, spell.simLadder).toBe(spell.mainId);
      }
    }
  });
});

describe('Rogue aura table', () => {
  const event = (guid: number, name: string, stack?: number) =>
    ({ ability: { guid, name, abilityIcon: 'x.jpg' }, stack } as unknown as IEventData);

  it('tracks every aura rank and keeps the id from the log', () => {
    // Deadly Poison IV is what the test log has; the table key is rank V
    expect(Buff.isTracked(11354)).toBe(true);
    expect(Buff.isDebuff(11354)).toBe(true);

    const dp = Buff.get(event(11354, 'Deadly Poison IV', 3));
    expect(dp.mainId).toBe(AuraId.DEADLY_POISON);
    expect(dp.id).toBe(11354);
    expect(dp.stack).toBe(3);
    expect(dp.maxStack).toBe(5);
    expect(dp.icon).toBe('x.jpg');
  });

  it('knows the Rogue buffs in the test log', () => {
    for (const id of [6774, 13877, 13750, 14177, 11305, 1787, 1328826, 20007]) {
      expect(Buff.isTracked(id), `aura ${id}`).toBe(true);
      expect(Buff.isDebuff(id)).toBe(false);
    }
  });
});
