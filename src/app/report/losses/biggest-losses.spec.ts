import { buildBiggestLosses, ILossCast, UncostedReason } from 'src/app/report/losses/biggest-losses';
import { ISimComparison, SimVerdict } from 'src/app/report/sim/sim-compare';

const SS = 11294, EVIS = 11300, EVIS_LOW = 6762, SND = 6774, AR = 13750;

const match: ISimComparison = { verdict: SimVerdict.MATCH, reason: '', alsoUsed: [] };
const differ = (wantedId: number | undefined, wantedName: string, extra: Partial<ISimComparison> = {}): ISimComparison =>
  ({ verdict: SimVerdict.DIFFER, wantedId, wantedName, reason: '', alsoUsed: [], ...extra });

let t = 0;
const cast = (castId: number, name: string, totalDamage: number, sim: ISimComparison = match): ILossCast =>
  ({ castId, name, totalDamage, sim, castStart: t += 1000 });

describe('Biggest losses (M6)', () => {
  const casts: ILossCast[] = [
    cast(SS, 'Sinister Strike', 1000),
    cast(SS, 'Sinister Strike', 1200),
    cast(SS, 'Sinister Strike', 800, differ(EVIS, 'Eviscerate', { alsoUsed: ['Cold Blood'] })), // builder at 5 CP
    cast(SS, 'Sinister Strike', 1000, differ(EVIS, 'Eviscerate')),
    cast(EVIS, 'Eviscerate', 4000),
    cast(EVIS_LOW, 'Eviscerate', 2000, differ(SS, 'Sinister Strike')), // averages more than SS: no loss by the formula
    cast(SS, 'Sinister Strike', 1000, differ(SND, 'Slice and Dice')),
    cast(SS, 'Sinister Strike', 1000, differ(AR, 'Adrenaline Rush', { heldCooldowns: ['Adrenaline Rush'] })),
    cast(SS, 'Sinister Strike', 1000, differ(undefined, 'Wait')),
  ];
  const losses = buildBiggestLosses(casts, 100000);

  it('costs a deviation as the average damage of the wanted ability minus the pressed one, in this fight', () => {
    expect(losses.groups.length).toBe(1);
    const g = losses.groups[0];
    expect(g.pressedName).toBe('Sinister Strike');
    expect(g.wantedName).toBe('Eviscerate');
    expect(g.count).toBe(2);
    expect(g.pressedAverage).toBe(1000); // 7 casts, 7000 damage
    expect(g.wantedAverage).toBe(3000); // both ranks: (4000 + 2000) / 2
    expect(g.perCast).toBe(2000);
    expect(g.total).toBe(4000);
    expect(g.alsoUsed).toEqual(['Cold Blood']);
    expect(losses.totalLost).toBe(4000);
    expect(losses.differCount).toBe(6);
  });

  it('lists what the formula cannot cost, with the reason', () => {
    const reasons = losses.uncosted.map((u) => u.reason);
    expect(reasons).toContain(UncostedReason.NOT_LESS);
    expect(reasons).toContain(UncostedReason.NO_DAMAGE);
    expect(reasons).toContain(UncostedReason.HELD);
    expect(reasons).toContain(UncostedReason.WAIT);
    expect(losses.uncosted.find((u) => u.reason === UncostedReason.NOT_LESS)!.examples).toEqual(['Eviscerate → Sinister Strike ×1']);
  });

  it('ranks groups by total damage lost', () => {
    const more = buildBiggestLosses([
      ...casts,
      cast(SS, 'Sinister Strike', 1000, differ(EVIS, 'Eviscerate')),
      cast(EVIS, 'Eviscerate', 3000, differ(9999, 'Ghost Ability')),
    ]);
    expect(more.groups[0].wantedName).toBe('Eviscerate');
    expect(more.uncosted.map((u) => u.reason)).toContain(UncostedReason.NEVER_PRESSED);
  });
});
