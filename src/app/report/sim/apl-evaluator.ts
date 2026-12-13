/**
 * Evaluates a WoWSims Forever rotation (APL) file against a snapshot of the fight (M5): which on-GCD spell would the
 * sim press now? Only the values and actions the Rogue rotation uses are supported (see notes/wowsims/README.md).
 *
 * Logic is three-valued: anything the log can't tell is "unknown", and unknown only matters when it could change the
 * answer (`false and unknown` is false, `true or unknown` is true). A row whose condition is unknown, ahead of the
 * row that fires, makes the answer "can't judge", never a mistake.
 */

// ----- APL file shape (only what we read) -----

export interface IAplSpellRef {
  spellId?: number;
  rank?: number;
  itemId?: number;
  otherId?: string;
}

export type AplValue = { [kind: string]: any };

export interface IAplAction {
  condition?: AplValue;
  castSpell?: { spellId: IAplSpellRef };
  strictSequence?: { actions: IAplAction[] };
  sequence?: { actions: IAplAction[] };
  groupReference?: { groupName: string };
  waitUntil?: { condition: AplValue };
  autocastOtherCooldowns?: object;
  [kind: string]: any;
}

export interface IAplRotation {
  priorityList: { action: IAplAction; hide?: boolean }[];
  groups?: { name: string; actions: { action: IAplAction }[] }[];
  valueVariables?: { name: string; value: AplValue }[];
}

// ----- What the evaluator asks about the fight -----

export interface IRange {
  lo: number;
  hi: number;
}

export interface IAuraState {
  active: boolean;
  /** Seconds left (a range when the log only gives a bound) */
  remaining: IRange;
}

/** A snapshot of the fight just before a cast. `undefined` answers mean "the log can't tell". */
export interface ISimState {
  /** Seconds since the pull */
  time: number;
  /** Seconds until the fight ended (the sim knows the fight length) */
  remaining: number;
  energy?: IRange;
  energyMax: number;
  comboPoints?: number;
  stealthed: boolean;
  /** Ghostly Strike's buff lets Garrote and Ambush be used out of stealth */
  ghostlyActive: boolean;
  /** Points in a talent, by its talent spell id */
  talentRank(spellId: number): number | undefined;
  spellKnown(spellId: number): boolean | undefined;
  /** Energy cost now */
  spellCost(spellId: number): number;
  /** Full cooldown, seconds */
  spellCooldown(spellId: number): number;
  /** Seconds until off cooldown (0 = ready) */
  timeToReady(spellId: number): number;
  onGcd(spellId: number): boolean;
  isFinisher(spellId: number): boolean;
  /** Garrote, Ambush, Cheap Shot, Premeditation */
  needsStealth(spellId: number): boolean;
  /** Aura on the player, or on the current target */
  aura(spellId: number, onTarget: boolean): IAuraState;
  /** The spell an item's use casts, if the player has it */
  itemSpell(itemId: number): number | undefined;
  /** Rotation toggles set from the fight instead of the file (e.g. "Use Expose Armor" when the player casts it) */
  variableOverrides?: Map<string, boolean>;
  spellName(spellId: number): string;
  /** Same ability, any rank */
  sameSpell(a: number, b: number): boolean;
}

export type DecisionKind = 'cast' | 'wait' | 'unknown';

export interface IAplDecision {
  kind: DecisionKind;
  /** The on-GCD spell the sim would press (an id from the rotation file) */
  spellId?: number;
  /** 1-based row in the priority list */
  row?: number;
  /** The row's condition, readable */
  condition?: string;
  /** Off-GCD spells the sim would use first, in order */
  alsoUsed: number[];
  /** The row (and its readable condition) that used each off-GCD spell, same order as `alsoUsed` */
  alsoUsedRows?: { spellId: number; row: number; condition: string }[];
  /** Why the answer is "unknown" or "wait" */
  reason?: string;
}

// ----- Values -----

interface IUnknown {
  unknown: string;
}

type Value = boolean | IRange | IUnknown;

const isUnknown = (v: Value): v is IUnknown => typeof v === 'object' && 'unknown' in v;
const isRange = (v: Value): v is IRange => typeof v === 'object' && 'lo' in v;
const exact = (n: number): IRange => ({ lo: n, hi: n });
const unknown = (why: string): IUnknown => ({ unknown: why });

const FRONT_OF_TARGET = false; // the sim's default: a melee Rogue stands behind the boss

/** "75" -> 75, "1.9m" -> 114 (seconds), "true" -> true */
export function parseConst(val: string): boolean | IRange | IUnknown {
  const s = String(val).trim();
  if (s === 'true' || s === 'false') {
    return s === 'true';
  }
  const m = s.match(/^(-?[\d.]+)\s*(ms|s|m|h)?$/);
  if (!m) {
    return unknown(`constant "${s}"`);
  }
  const n = parseFloat(m[1]);
  const scale = { ms: 0.001, s: 1, m: 60, h: 3600 }[m[2] ?? 's'] ?? 1;
  return exact(m[2] ? n * scale : n);
}

/** Mutable overlay for effects of off-GCD spells the sim would use before the GCD pick. */
interface IOverlay {
  auras: Set<number>;
  stealthed: boolean;
  comboPoints: number;
  energy: number;
}

export class AplEvaluator {
  private groups = new Map<string, IAplAction[]>();
  private variables = new Map<string, AplValue>();

  constructor(private rotation: IAplRotation) {
    for (const g of rotation.groups ?? []) {
      this.groups.set(g.name, g.actions.map((a) => a.action));
    }
    for (const v of rotation.valueVariables ?? []) {
      this.variables.set(v.name, v.value);
    }
  }

  /** The sim's next on-GCD press in this state. */
  decide(state: ISimState): IAplDecision {
    const run = new Run(this, state);
    const rows = this.rotation.priorityList.filter((r) => !r.hide);
    const alsoUsedRows: { spellId: number; row: number; condition: string }[] = [];
    for (let i = 0; i < rows.length; i++) {
      const used = run.alsoUsed.length;
      const outcome = run.action(rows[i].action);
      for (const spellId of run.alsoUsed.slice(used)) {
        alsoUsedRows.push({ spellId, row: i + 1, condition: describe(rows[i].action.condition, state) });
      }
      if (!outcome && run.alsoUsed.length > used) {
        i = -1; // an off-GCD spell was used: like the sim, look at the list again from the top
        continue;
      }
      if (outcome) {
        return Object.assign(outcome, {
          row: i + 1,
          condition: outcome.condition ?? describe(rows[i].action.condition, state),
          alsoUsed: run.alsoUsed,
          alsoUsedRows,
        });
      }
    }
    return { kind: 'wait', alsoUsed: run.alsoUsed, alsoUsedRows, reason: 'no row of the rotation fires' };
  }

  group(name: string) {
    return this.groups.get(name);
  }

  variable(name: string) {
    return this.variables.get(name);
  }
}

type Outcome = Omit<IAplDecision, 'alsoUsed'> | undefined;

/** One evaluation of the priority list. */
class Run {
  alsoUsed: number[] = [];
  private overlay: IOverlay;
  private memo = new Map<string, Value>();

  constructor(private apl: AplEvaluator, private s: ISimState) {
    this.overlay = { auras: new Set(), stealthed: false, comboPoints: 0, energy: 0 };
  }

  // ----- actions -----

  action(a: IAplAction): Outcome {
    const cond = a.condition ? this.bool(a.condition) : true;
    if (cond === false) {
      return undefined;
    }

    if (a.castSpell) {
      return this.castSpells([a.castSpell.spellId], cond);
    }

    if (a.strictSequence || a.sequence) {
      const actions = (a.strictSequence ?? a.sequence)!.actions;
      const wait = actions.find((x) => x.waitUntil);
      if (wait) {
        return this.wait(wait, cond);
      }
      if (actions.some((x) => !x.castSpell)) {
        return { kind: 'unknown', reason: 'a sequence the analyzer does not support' };
      }
      return this.castSpells(actions.map((x) => x.castSpell!.spellId), cond);
    }

    if (a.groupReference) {
      const group = this.apl.group(a.groupReference.groupName) ?? [];
      for (const inner of group) {
        const outcome = this.action(inner);
        if (outcome) {
          return cond === true || outcome.kind === 'unknown' ? outcome :
            { kind: 'unknown', reason: (cond as IUnknown).unknown };
        }
      }
      return undefined;
    }

    if (a.waitUntil) {
      return this.wait(a, cond);
    }

    if (a.autocastOtherCooldowns) {
      // Trinkets and other cooldowns the rotation doesn't name; off the GCD, so not part of the GCD pick.
      return undefined;
    }

    const kind = Object.keys(a).find((k) => k !== 'condition') ?? 'empty';
    return { kind: 'unknown', reason: `rotation action "${kind}" isn't supported` };
  }

  private wait(a: IAplAction, cond: true | IUnknown): Outcome {
    const until = a.waitUntil?.condition ? this.bool(a.waitUntil.condition) : false;
    if (until === true) {
      return undefined; // nothing to wait for
    }
    if (cond !== true || isUnknown(until as Value)) {
      return { kind: 'unknown', reason: cond !== true ? (cond as IUnknown).unknown : (until as IUnknown).unknown };
    }
    return { kind: 'wait', reason: `wait until ${describe(a.waitUntil?.condition, this.s)}` };
  }

  /**
   * One castSpell, or a strict sequence of them: every spell must be usable now. Off-GCD spells before the first
   * on-GCD one are "also used" and their effects apply to the rest of the list; the first on-GCD spell is the pick.
   */
  private castSpells(refs: IAplSpellRef[], cond: true | IUnknown): Outcome {
    const ids: number[] = [];
    for (const ref of refs) {
      if (ref.otherId) {
        return undefined; // potions and the like: off the GCD, not judged
      }
      const id = ref.itemId !== undefined ? this.s.itemSpell(ref.itemId) : ref.spellId;
      if (id === undefined) {
        return undefined; // the player doesn't have the item
      }
      ids.push(id);
    }

    let firstGcd = true;
    for (const id of ids) {
      const usable = this.usable(id, firstGcd && this.s.onGcd(id));
      if (usable === false) {
        return undefined;
      }
      if (usable !== true) {
        cond = cond === true ? usable : cond;
      }
      if (this.s.onGcd(id)) {
        firstGcd = false;
      }
    }

    const pick = ids.find((id) => this.s.onGcd(id));
    if (cond !== true) {
      // Unknown whether this row fires. Only an on-GCD pick can change the answer.
      return pick !== undefined ? { kind: 'unknown', spellId: pick, reason: cond.unknown } : undefined;
    }

    for (const id of ids) {
      if (id === pick) {
        return { kind: 'cast', spellId: id };
      }
      this.useOffGcd(id);
    }
    return undefined;
  }

  /** Can the spell be used now? Energy is only checked for the spell pressed first. */
  private usable(id: number, checkEnergy: boolean): boolean | IUnknown {
    const known = this.s.spellKnown(id);
    if (known === false) return false;
    if (this.alsoUsed.some((u) => this.s.sameSpell(u, id))) return false; // just used: on cooldown now
    if (this.s.timeToReady(id) > 0) return false;
    if (this.s.needsStealth(id) && !(this.stealthed || this.s.ghostlyActive)) return false;
    if (this.s.isFinisher(id)) {
      const cp = this.comboPoints();
      if (isUnknown(cp)) return cp;
      if (cp.hi <= 0) return false;
    }
    if (checkEnergy) {
      const cost = this.s.spellCost(id);
      if (cost > 0) {
        const energy = this.energy();
        if (isUnknown(energy)) return energy;
        if (energy.hi < cost) return false;
        if (energy.lo < cost) return unknown(`whether there was energy for ${this.s.spellName(id)}`);
      }
    }
    return known === undefined ? unknown(`whether the player knows ${this.s.spellName(id)}`) : true;
  }

  private useOffGcd(id: number) {
    this.alsoUsed.push(id);
    this.memo.clear();
    const name = this.s.spellName(id);
    if (name === 'Vanish') {
      this.overlay.stealthed = true;
    } else if (name === 'Premeditation') {
      this.overlay.comboPoints += 2;
    } else if (name === 'Thistle Tea') {
      this.overlay.energy += 100; // Thistle Tea (9512: energize 100)
    }
    this.overlay.auras.add(id);
  }

  private get stealthed() {
    return this.s.stealthed || this.overlay.stealthed;
  }

  private comboPoints(): IRange | IUnknown {
    return this.s.comboPoints === undefined ? unknown('combo points') :
      exact(Math.min(5, this.s.comboPoints + this.overlay.comboPoints));
  }

  private energy(): IRange | IUnknown {
    const e = this.s.energy;
    if (!e) return unknown('energy');
    const add = this.overlay.energy;
    return { lo: Math.min(this.s.energyMax, e.lo + add), hi: Math.min(this.s.energyMax, e.hi + add) };
  }

  private aura(id: number, onTarget: boolean) {
    if (!onTarget && [...this.overlay.auras].some((a) => this.s.sameSpell(a, id))) {
      return { active: true, remaining: { lo: 1, hi: Infinity } };
    }
    return this.s.aura(id, onTarget);
  }

  // ----- values -----

  bool(v: AplValue): boolean | IUnknown {
    const r = this.value(v);
    if (isRange(r)) {
      return unknown('a number used as a condition');
    }
    return r;
  }

  private num(v: AplValue): IRange | IUnknown {
    const r = this.value(v);
    if (typeof r === 'boolean') {
      return unknown('a condition used as a number');
    }
    return r;
  }

  value(v: AplValue): Value {
    const [kind, arg] = Object.entries(v ?? {})[0] ?? ['empty', undefined];
    const s = this.s;
    const spell = (a: any): number => a?.spellId?.spellId ?? a?.auraId?.spellId ?? a?.talentId?.spellId ?? 0;

    switch (kind) {
      case 'const':
        return parseConst(arg.val);
      case 'variableRef': {
        const name = arg.name;
        if (!this.memo.has(name)) {
          const override = this.s.variableOverrides?.get(name);
          const def = this.apl.variable(name);
          this.memo.set(name, override !== undefined ? override : def ? this.value(def) : unknown(`variable "${name}"`));
        }
        return this.memo.get(name)!;
      }
      case 'and': {
        let firstUnknown: IUnknown | undefined;
        for (const x of arg.vals ?? []) {
          const r = this.bool(x);
          if (r === false) return false;
          if (isUnknown(r)) firstUnknown ??= r;
        }
        return firstUnknown ?? true;
      }
      case 'or': {
        let firstUnknown: IUnknown | undefined;
        for (const x of arg.vals ?? []) {
          const r = this.bool(x);
          if (r === true) return true;
          if (isUnknown(r)) firstUnknown ??= r;
        }
        return firstUnknown ?? false;
      }
      case 'not': {
        const r = this.bool(arg.val);
        return isUnknown(r) ? r : !r;
      }
      case 'cmp':
        return compare(arg.op, this.num(arg.lhs), this.num(arg.rhs));
      case 'math':
        return math(arg.op, this.num(arg.lhs), this.num(arg.rhs));

      case 'currentTime':
        return exact(s.time);
      case 'remainingTime':
        return exact(s.remaining);
      case 'currentEnergy':
        return this.energy();
      case 'currentComboPoints':
        return this.comboPoints();
      case 'frontOfTarget':
        return FRONT_OF_TARGET;

      case 'auraIsActive':
        return this.aura(spell(arg), arg.sourceUnit?.type === 'CurrentTarget').active;
      case 'auraRemainingTime':
        return remaining(this.aura(spell(arg), arg.sourceUnit?.type === 'CurrentTarget'));
      case 'dotIsActive':
        return this.aura(spell(arg), true).active;
      case 'dotRemainingTime':
        return remaining(this.aura(spell(arg), true));

      case 'spellIsReady': {
        const known = s.spellKnown(spell(arg));
        if (known === false) return false;
        const ready = s.timeToReady(spell(arg)) <= 0;
        return known === undefined && ready ? unknown(`whether the player knows ${s.spellName(spell(arg))}`) : ready;
      }
      case 'spellTimeToReady':
        return exact(s.timeToReady(spell(arg)));
      case 'spellIsKnown': {
        const known = s.spellKnown(spell(arg));
        return known === undefined ? unknown(`whether the player knows ${s.spellName(spell(arg))}`) : known;
      }
      case 'talentIsKnown': {
        const rank = s.talentRank(spell(arg));
        return rank === undefined ? unknown('talents (not in the log)') : rank >= Math.max(1, arg.talentId?.rank ?? 1);
      }
      case 'spellCurrentCost':
        return exact(s.spellCost(spell(arg)));
      case 'spellFullCooldown':
        return exact(s.spellCooldown(spell(arg)));

      default:
        return unknown(`rotation value "${kind}" isn't supported`);
    }
  }
}

function remaining(a: IAuraState): IRange {
  return a.active ? { lo: Math.max(0, a.remaining.lo), hi: Math.max(0, a.remaining.hi) } : exact(0);
}

function compare(op: string, l: IRange | IUnknown, r: IRange | IUnknown): boolean | IUnknown {
  if (isUnknown(l)) return l;
  if (isUnknown(r)) return r;
  const close = unknown('a value too close to the rotation\'s threshold to tell from the log');
  switch (op) {
    case 'OpLt': return l.hi < r.lo ? true : l.lo >= r.hi ? false : close;
    case 'OpLe': return l.hi <= r.lo ? true : l.lo > r.hi ? false : close;
    case 'OpGt': return l.lo > r.hi ? true : l.hi <= r.lo ? false : close;
    case 'OpGe': return l.lo >= r.hi ? true : l.hi < r.lo ? false : close;
    case 'OpEq':
      if (l.lo === l.hi && r.lo === r.hi) return l.lo === r.lo;
      return l.hi < r.lo || l.lo > r.hi ? false : close;
    case 'OpNe':
      if (l.lo === l.hi && r.lo === r.hi) return l.lo !== r.lo;
      return l.hi < r.lo || l.lo > r.hi ? true : close;
    default:
      return unknown(`comparison "${op}"`);
  }
}

function math(op: string, l: IRange | IUnknown, r: IRange | IUnknown): IRange | IUnknown {
  if (isUnknown(l)) return l;
  if (isUnknown(r)) return r;
  switch (op) {
    case 'OpAdd': return { lo: l.lo + r.lo, hi: l.hi + r.hi };
    case 'OpSub': return { lo: l.lo - r.hi, hi: l.hi - r.lo };
    default:
      return l.lo === l.hi && r.lo === r.hi && op === 'OpMul' ? exact(l.lo * r.lo) : unknown(`math "${op}"`);
  }
}

// ----- readable conditions -----

const OPS: { [op: string]: string } = { OpLt: '<', OpLe: '≤', OpGt: '>', OpGe: '≥', OpEq: '=', OpNe: '≠' };

/** A rotation condition as short text, e.g. `combo points ≥ 4 and not "SnD Fall Imminent"`. */
export function describe(v: AplValue | undefined, s: Pick<ISimState, 'spellName'>, depth = 0): string {
  if (!v) return 'always';
  const [kind, arg] = Object.entries(v)[0] ?? ['', undefined];
  const name = (a: any) => s.spellName(a?.spellId?.spellId ?? a?.auraId?.spellId ?? a?.talentId?.spellId ?? 0);
  const sub = (x: AplValue) => describe(x, s, depth + 1);

  switch (kind) {
    case 'const': return String(arg.val);
    case 'variableRef': return `"${arg.name}"`;
    case 'and':
    case 'or': {
      if (depth >= 3) return '(…)';
      const parts = (arg.vals ?? []).map(sub);
      const text = parts.length === 1 ? parts[0] : parts.join(kind === 'and' ? ' and ' : ' or ');
      return depth > 0 && parts.length > 1 ? `(${text})` : text;
    }
    case 'not': return `not ${sub(arg.val)}`;
    case 'cmp': return `${sub(arg.lhs)} ${OPS[arg.op] ?? arg.op} ${sub(arg.rhs)}`;
    case 'math': return `${sub(arg.lhs)} ${arg.op === 'OpAdd' ? '+' : arg.op === 'OpSub' ? '−' : arg.op} ${sub(arg.rhs)}`;
    case 'currentTime': return 'fight time';
    case 'remainingTime': return 'fight time left';
    case 'currentEnergy': return 'energy';
    case 'currentComboPoints': return 'combo points';
    case 'frontOfTarget': return 'in front of the target';
    case 'auraIsActive': return `${name(arg)} up${arg.sourceUnit?.type === 'CurrentTarget' ? ' on the target' : ''}`;
    case 'auraRemainingTime': return `${name(arg)} time left`;
    case 'dotIsActive': return `${name(arg)} on the target`;
    case 'dotRemainingTime': return `${name(arg)} time left`;
    case 'spellIsReady': return `${name(arg)} ready`;
    case 'spellTimeToReady': return `${name(arg)} cooldown left`;
    case 'spellIsKnown': return `knows ${name(arg)}`;
    case 'talentIsKnown': return `talent ${name(arg)}${arg.talentId?.rank > 1 ? ` ${arg.talentId.rank}` : ''}`;
    case 'spellCurrentCost': return `${name(arg)} cost`;
    case 'spellFullCooldown': return `${name(arg)} cooldown`;
    default: return kind;
  }
}
