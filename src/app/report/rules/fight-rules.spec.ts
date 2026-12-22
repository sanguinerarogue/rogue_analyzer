import apl from '../../../../notes/wowsims/rogue-default.apl.json';
import { SpellId } from 'src/app/logs/models/spell-id.enum';
import { buildOf, defaultRules, fightRules, IFightFacts, IRuleLayer, RULE_LAYERS } from 'src/app/report/rules/fight-rules';
import { spellFamily } from 'src/app/report/sim/fight-timeline';

const talents = (ranks: [number, number][]) => ({ ranks: new Map(ranks), unmappedTalentIds: [] });
const facts = (f: Partial<IFightFacts>): IFightFacts => ({ cast: new Set(), ...f });

describe('fight rules', () => {
  it('has the base deferrable cooldowns and utility spells', () => {
    const rules = defaultRules();
    expect(rules.deferrable).toContain(SpellId.VANISH);
    expect(rules.notJudged.get(spellFamily(SpellId.KICK))).toContain('Utility');
    expect(rules.applied).toEqual([]);
  });

  it('takes the build from the tree with the most points', () => {
    expect(buildOf(talents([[14165, 2], [14278, 1], [16511, 1], [1316709, 1]]))).toBe('subtlety');
    expect(buildOf(talents([[13750, 1], [13877, 1], [14165, 1]]))).toBe('combat');
    expect(buildOf(talents([[14165, 1], [13750, 1]]))).toBeUndefined(); // tie
    expect(buildOf(undefined)).toBeUndefined();
  });

  it('turns on Expose Armor duty when the player casts it', () => {
    const rules = fightRules(facts({ cast: new Set([spellFamily(SpellId.EXPOSE_ARMOR)]) }));
    expect(rules.variables.get('Use Expose Armor')).toBe(true);
  });

  it('turns on Slice and Dice in the rotation only with 3/3 Improved Slice and Dice, as the sim does', () => {
    const use = (t?: IFightFacts['talents']) => fightRules(facts({ talents: t })).variables.get('Use Slice and Dice');
    expect(use(talents([[14165, 3]]))).toBe(true);
    expect(use(talents([[14165, 2]]))).toBeUndefined(); // the file's value: off
    expect(use(talents([]))).toBeUndefined();
    expect(use(undefined)).toBeUndefined();
  });

  it('only forces variables the rotation file has', () => {
    const names = apl.valueVariables.map((v) => v.name);
    for (const layer of RULE_LAYERS) {
      for (const name of Object.keys(layer.variables ?? {})) expect(names).toContain(name);
    }
  });

  it('applies Subtlety: Slice and Dice optional, Garrote graded', () => {
    const rules = fightRules(facts({ build: 'subtlety', talents: talents([[14165, 2]]) }));
    expect(rules.variables.get('At or Below SnD Clipping Threshold')).toBe(false);
    expect(rules.notJudged.has(spellFamily(SpellId.SLICE_AND_DICE))).toBe(true);
    expect(rules.tiles.get('snd')?.graded).toBe(false);
    expect(rules.tiles.get('garrote')).toEqual(expect.objectContaining({ graded: true, good: 0.85, okay: 0.70 }));
  });

  it('lets a later layer (a boss) override an earlier one', () => {
    const boss: IRuleLayer = { key: 'boss', why: 'Test boss.', when: (f) => f.encounterId === 1, tiles: { snd: { graded: true } } };
    const rules = fightRules(facts({ build: 'subtlety', encounterId: 1 }), [
      { key: 'base', why: '', tiles: { snd: { good: 0.9, okay: 0.8 } } },
      { key: 'sub', why: '', when: (f) => f.build === 'subtlety', tiles: { snd: { graded: false } } },
      boss,
    ]);
    expect(rules.tiles.get('snd')).toEqual({ good: 0.9, okay: 0.8, graded: true });
    expect(rules.applied.map((l) => l.key)).toEqual(['sub', 'boss']);
  });
});
