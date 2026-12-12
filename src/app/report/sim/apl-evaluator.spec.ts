import { AplEvaluator, IAplRotation, ISimState, parseConst } from 'src/app/report/sim/apl-evaluator';

/** A small fake fight: everything known, nothing on cooldown, no auras unless listed. */
function state(over: Partial<ISimState> & { auras?: { [id: number]: number }, talents?: { [id: number]: number } | null,
                                             cooldowns?: { [id: number]: number } } = {}): ISimState {
  const auras = over.auras ?? {};
  const talents = over.talents === undefined ? {} : over.talents;
  const cooldowns = over.cooldowns ?? {};
  return {
    time: 10, remaining: 100, energy: { lo: 60, hi: 60 }, energyMax: 100, comboPoints: 2,
    stealthed: false, ghostlyActive: false,
    talentRank: (id) => talents === null ? undefined : (talents[id] ?? 0),
    spellKnown: () => true,
    spellCost: (id) => ({ 1: 40, 2: 35, 3: 25 } as any)[id] ?? 0,
    spellCooldown: () => 0,
    timeToReady: (id) => cooldowns[id] ?? 0,
    onGcd: (id) => id !== 9,
    isFinisher: (id) => id === 2,
    needsStealth: () => false,
    aura: (id) => id in auras ? { active: true, remaining: { lo: auras[id], hi: auras[id] } } : { active: false, remaining: { lo: 0, hi: 0 } },
    itemSpell: () => undefined,
    spellName: (id) => `S${id}`,
    sameSpell: (a, b) => a === b,
    ...over,
  };
}

const cast = (spellId: number, condition?: any) => ({ action: { condition, castSpell: { spellId: { spellId } } } });
const cp = (op: string, val: string) => ({ cmp: { op, lhs: { currentComboPoints: {} }, rhs: { const: { val } } } });

describe('parseConst', () => {
  it('reads numbers, durations and booleans', () => {
    expect(parseConst('75')).toEqual({ lo: 75, hi: 75 });
    expect(parseConst('1.9m')).toEqual({ lo: 114, hi: 114 });
    expect(parseConst('-2s')).toEqual({ lo: -2, hi: -2 });
    expect(parseConst('false')).toBe(false);
  });
});

describe('AplEvaluator', () => {
  const rotation: IAplRotation = {
    priorityList: [
      cast(3, { not: { val: { auraIsActive: { auraId: { spellId: 3 } } } } }), // keep aura 3 up
      cast(2, cp('OpGe', '5')),                                                 // finisher at 5
      cast(1, cp('OpLt', '5')),                                                 // builder
    ],
  };
  const apl = new AplEvaluator(rotation);

  it('picks the first row that fires', () => {
    expect(apl.decide(state({ auras: { 3: 10 } })).spellId).toBe(1);
    expect(apl.decide(state({ auras: { 3: 10 }, comboPoints: 5 })).spellId).toBe(2);
    expect(apl.decide(state()).spellId).toBe(3);
    expect(apl.decide(state()).row).toBe(1);
  });

  it('skips a row whose spell is not usable (energy, cooldown)', () => {
    expect(apl.decide(state({ cooldowns: { 3: 5 } })).spellId).toBe(1);
    expect(apl.decide(state({ auras: { 3: 10 }, energy: { lo: 20, hi: 20 } })).kind).toBe('wait');
  });

  it('is unknown only when an unknown row could change the answer', () => {
    const talentFirst = new AplEvaluator({
      priorityList: [
        cast(3, { and: { vals: [cp('OpGe', '9'), { talentIsKnown: { talentId: { spellId: 77 } } }] } }), // false and unknown
        cast(2, { talentIsKnown: { talentId: { spellId: 77 } } }),
        cast(1),
      ],
    });
    const d = talentFirst.decide(state({ talents: null }));
    expect(d.kind).toBe('unknown');
    expect(d.row).toBe(2);
    expect(talentFirst.decide(state({ talents: { 77: 1 } })).spellId).toBe(2);
    expect(talentFirst.decide(state({ talents: {} })).spellId).toBe(1);
  });

  it('treats a range across the threshold as unknown', () => {
    const ev = new AplEvaluator({
      priorityList: [cast(3, { cmp: { op: 'OpLe', lhs: { auraRemainingTime: { auraId: { spellId: 4 } } }, rhs: { const: { val: '2s' } } } }), cast(1)],
    });
    const s = (lo: number, hi: number) => state({ aura: () => ({ active: true, remaining: { lo, hi } }) });
    expect(ev.decide(s(1, 1)).spellId).toBe(3);
    expect(ev.decide(s(5, Infinity)).spellId).toBe(1);
    expect(ev.decide(s(1, Infinity)).kind).toBe('unknown');
  });

  it('uses off-GCD spells first and looks at the list again', () => {
    const ev = new AplEvaluator({
      priorityList: [
        cast(1, { auraIsActive: { auraId: { spellId: 9 } } }), // only after the off-GCD spell 9
        cast(9),
        cast(2),
      ],
    });
    const d = ev.decide(state({ comboPoints: 3 }));
    expect(d.spellId).toBe(1);
    expect(d.alsoUsed).toEqual([9]);
  });

  it('reads variables and groups', () => {
    const ev = new AplEvaluator({
      priorityList: [{ action: { groupReference: { groupName: 'G' } } }, cast(1)],
      groups: [{ name: 'G', actions: [cast(2, { variableRef: { name: 'Five' } })] }],
      valueVariables: [{ name: 'Five', value: cp('OpEq', '5') }],
    });
    expect(ev.decide(state({ comboPoints: 5 })).spellId).toBe(2);
    expect(ev.decide(state({ comboPoints: 4 })).spellId).toBe(1);
  });
});
