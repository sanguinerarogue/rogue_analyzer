import * as wcl from 'src/app/logs/interfaces';
import { talentRanks } from 'src/app/logs/models/talent-ids';
import { defaultRules, IFightRules } from 'src/app/report/rules/fight-rules';
import { ResourceType } from 'src/app/logs/interfaces';
import { auraUptimes, IFightData, levelBefore } from 'src/app/logs/models/fight-data';
import { AuraId } from 'src/app/logs/models/aura-id.enum';
import { Buff } from 'src/app/logs/models/buff-data';
import { Spell } from 'src/app/logs/models/spell-data';
import { SpellId } from 'src/app/logs/models/spell-id.enum';
import { HitType } from 'src/app/logs/models/hit-type.enum';
import { OnUseTrinkets } from 'src/app/logs/models/on-use-trinkets.generated';

export { levelBefore };

/**
 * M3 fight scorecard: headline numbers for one Rogue in one fight, each graded good / okay / poor.
 * The thresholds live in SCORECARD_RULES and are listed for the owner in docs/RULES.md; change both together.
 */

export enum Grade {
  GOOD = 'good',
  OKAY = 'okay',
  POOR = 'poor',
  /** Shown, not graded */
  INFO = 'info',
  /** The log doesn't have what this needs */
  CANT_JUDGE = 'cant-judge',
}

export interface IScoreItem {
  key: string;
  label: string;
  value: string;
  detail?: string;
  grade: Grade;
}

export interface IScorecard {
  /** Headline numbers */
  items: IScoreItem[];
  /** Cooldowns used vs. possible, one row each */
  cooldowns: IScoreItem[];
  /** The enemy the boss-only numbers are measured on */
  primaryTargetId?: number;
  /** Seconds the scorecard covers (pull to boss death or fight end) */
  durationSeconds: number;
  /** Rule layers that applied to this fight beyond the defaults, one sentence each */
  rules: string[];
}

/** Higher is better unless `lowerIsBetter`. Values are fractions (0.9 = 90%) unless noted. */
interface IThreshold { good: number; okay: number; lowerIsBetter?: boolean }

export const SCORECARD_RULES = {
  // Slice and Dice, Rupture and Garrote thresholds are in the rule layers (src/app/report/rules/fight-rules.ts).
  meleeUptime: { good: 0.95, okay: 0.90 },
  /** Parried auto-attacks (count): attacks from behind can't be parried, so any parry means standing in front */
  parriedMelee: { good: 0, okay: 2, lowerIsBetter: true },
  /** Share of the fight spent at the energy cap */
  energyCapTime: { good: 0.02, okay: 0.05, lowerIsBetter: true },
  /** Share of builders pressed at 5 combo points */
  comboPointsWasted: { good: 0.02, okay: 0.05, lowerIsBetter: true },
  /** Death Mark: share of its best possible uptime (6s debuff on a 10s cooldown = 60%) */
  deathMarkUptime: { good: 0.90, okay: 0.75 },
  poisonUptime: { good: 0.90, okay: 0.75 },
  /** Share of the fight a stacking poison sat at full stacks */
  poisonFullStacks: { good: 0.80, okay: 0.60 },
  /** Cooldowns: good = every possible use, okay = one short, poor = more */
  cooldownMissesOkay: 1,
  /** A gap between auto-attacks counts as downtime once it's longer than this many times the usual spacing ... */
  meleeGapFactor: 2.5,
  /** ... and at least this long (ms) */
  meleeGapMinMs: 2000,
  /** Energy regen per second without and with Adrenaline Rush */
  energyPerSecond: 10,
  energyPerSecondAdrenalineRush: 20,
} as const satisfies Record<string, IThreshold | number>;

export function grade(value: number, t: IThreshold): Grade {
  if (t.lowerIsBetter) {
    return value <= t.good ? Grade.GOOD : value <= t.okay ? Grade.OKAY : Grade.POOR;
  }
  return value >= t.good ? Grade.GOOD : value >= t.okay ? Grade.OKAY : Grade.POOR;
}

const GRADE_ORDER = [Grade.POOR, Grade.OKAY, Grade.GOOD];
function worst(...grades: Grade[]) {
  return GRADE_ORDER.find((g) => grades.includes(g)) ?? grades[0];
}

const pct = (x: number) => `${Math.round(x * 100)}%`;
const secs = (ms: number) => `${(ms / 1000).toFixed(1)}s`;

/** Every rank id of a tracked aura */
export function auraIds(id: AuraId): number[] {
  const data = Buff.lookup(id);
  return data ? [data.mainId, ...data.rankIds] : [id];
}

/** Every rank id of a tracked spell */
export function spellIds(id: SpellId): number[] {
  const data = Spell.get(id);
  return data ? [id, ...Object.keys(data.rankIds).map((r) => parseInt(r, 10))] : [id];
}

interface IContext {
  data: IFightData;
  start: number;
  end: number;
  duration: number;
  primaryTargetId?: number;
  casts: wcl.ICastData[];
  rules: IFightRules;
}

/**
 * Build the scorecard.
 * @param data everything read for the fight (LogsService.getFightData)
 * @param bossIds enemy actors of type "Boss" in the fight; the one the player hit hardest is the primary target
 */
export function buildScorecard(data: IFightData, bossIds: number[], held: IHeldCooldown[] = [],
                               rules: IFightRules = defaultRules()): IScorecard {
  const primaryTargetId = primaryTarget(data, bossIds);
  const start = data.start;
  const end = bossDeath(data, primaryTargetId) ?? data.end;
  const ctx: IContext = {
    data,
    start,
    end,
    duration: Math.max(1, end - start),
    primaryTargetId,
    casts: data.casts.filter((c) => c.type === 'cast' && c.sourceID === data.playerId && c.timestamp >= start && c.timestamp <= end),
    rules,
  };

  const items = [
    sliceAndDice(ctx),
    melee(ctx),
    parriedMelee(ctx),
    energyAtCap(ctx),
    comboPointsWasted(ctx),
    ...dots(ctx),
    ...poisons(ctx),
    ...heldCooldowns(held, start),
  ];

  return {
    items,
    cooldowns: cooldowns(ctx),
    primaryTargetId,
    durationSeconds: Math.round(ctx.duration / 1000),
    rules: rules.applied.map((l) => l.why),
  };
}

/** The boss the player did the most damage to; any enemy if no boss was hit. */
export function primaryTarget(data: IFightData, bossIds: number[]): number | undefined {
  const byTarget = new Map<number, number>();
  for (const d of data.damage) {
    if (d.sourceID === data.playerId) {
      byTarget.set(d.targetID, (byTarget.get(d.targetID) ?? 0) + (d.amount || 0));
    }
  }
  const rank = (ids: number[]) => ids.sort((a, b) => (byTarget.get(b) ?? 0) - (byTarget.get(a) ?? 0))[0];
  const bosses = bossIds.filter((id) => byTarget.has(id));
  return bosses.length ? rank(bosses) : (byTarget.size ? rank([...byTarget.keys()]) : bossIds[0]);
}

function bossDeath(data: IFightData, targetId?: number): number | undefined {
  if (targetId === undefined) {
    return undefined;
  }
  const times = Object.entries(data.deaths)
    .filter(([key]) => key.split(':')[0] === String(targetId))
    .map(([, t]) => t)
    .filter((t) => t > data.start && t < data.end);
  return times.length ? Math.max(...times) : undefined;
}

// --- Slice and Dice -----------------------------------------------------------------------------

function sliceAndDice(ctx: IContext): IScoreItem {
  const ids = auraIds(AuraId.SLICE_AND_DICE);
  const events = ctx.data.buffs.filter((e) => ids.includes(e.ability.guid) && e.targetID === ctx.data.playerId);
  const up = auraUptimes(events, ctx.start, ctx.end)[0];
  const uptime = up ? up.uptime / ctx.duration : 0;
  const casts = ctx.casts.filter((c) => spellIds(SpellId.SLICE_AND_DICE).includes(c.ability.guid)).length;
  return ruleItem(ctx, 'snd', 'Slice and Dice uptime', uptime, up ? `${casts} cast${casts === 1 ? '' : 's'}` : 'never applied');
}

/**
 * A tile graded by its rule (src/app/report/rules/fight-rules.ts): thresholds, or shown ungraded with the rule's why.
 */
function ruleItem(ctx: IContext, key: string, label: string, share: number, detail: string): IScoreItem {
  const rule = ctx.rules.tiles.get(key) ?? {};
  const graded = rule.graded !== false && rule.good !== undefined && rule.okay !== undefined;
  const why = rule.why ? `${detail}; ${rule.why}` : detail;
  return {
    key, label, value: pct(share), detail: why,
    grade: graded ? grade(share, { good: rule.good!, okay: rule.okay! }) : Grade.INFO,
  };
}

// --- Melee uptime -------------------------------------------------------------------------------

/**
 * Auto-attack uptime from the player's swings (ability 1, every outcome) while the boss is alive.
 * Main and off hand swings are merged; a gap longer than meleeGapFactor x the usual spacing (and at least
 * meleeGapMinMs) counts as downtime, less one usual spacing. Pull to first swing and last swing to the end
 * count as gaps too.
 */
export function meleeDowntime(swings: number[], start: number, end: number) {
  const times = swings.filter((t) => t >= start && t <= end).sort((a, b) => a - b);
  if (times.length < 2) {
    return { downtime: end - start, gaps: 1, spacing: 0 };
  }

  const spacings = times.slice(1).map((t, i) => t - times[i]).sort((a, b) => a - b);
  const spacing = spacings[Math.floor(spacings.length / 2)];
  const limit = Math.max(SCORECARD_RULES.meleeGapMinMs, spacing * SCORECARD_RULES.meleeGapFactor);

  let downtime = 0, gaps = 0;
  const points = [start, ...times, end];
  for (let i = 1; i < points.length; i++) {
    const gap = points[i] - points[i - 1];
    if (gap > limit) {
      downtime += gap - spacing;
      gaps++;
    }
  }
  return { downtime, gaps, spacing };
}

function melee(ctx: IContext): IScoreItem {
  const swings = ctx.data.damage
    .filter((d) => d.ability.guid === SpellId.MELEE && d.sourceID === ctx.data.playerId)
    .map((d) => d.timestamp);
  const { downtime, gaps } = meleeDowntime(swings, ctx.start, ctx.end);
  const uptime = Math.max(0, 1 - downtime / ctx.duration);
  return {
    key: 'melee',
    label: 'Melee uptime',
    value: pct(uptime),
    detail: gaps ? `${gaps} gap${gaps > 1 ? 's' : ''} without auto-attacks, ${secs(downtime)} in total` : 'no gaps',
    grade: grade(uptime, SCORECARD_RULES.meleeUptime),
  };
}

/** Auto-attacks parried: the Rogue was in front of the target (M5 review, the owner) */
function parriedMelee(ctx: IContext): IScoreItem {
  const swings = ctx.data.damage.filter((d) => d.ability.guid === SpellId.MELEE && d.sourceID === ctx.data.playerId &&
    d.timestamp >= ctx.start && d.timestamp <= ctx.end);
  const parried = swings.filter((d) => d.hitType === HitType.PARRY).length;
  return {
    key: 'parried',
    label: 'Parried auto-attacks',
    value: `${parried}`,
    detail: parried ? `${parried} of ${swings.length} swings parried: standing in front of the target` : 'none: behind the target',
    grade: grade(parried, SCORECARD_RULES.parriedMelee),
  };
}

// --- Energy at the cap --------------------------------------------------------------------------

/**
 * Time at the energy cap and the regen lost there, from the energy series. Between two points, energy is
 * assumed to regen at energyPerSecond (doubled during Adrenaline Rush). It counts as capped from when it would
 * reach the cap until the next point, if that point is still at the cap or lower (energy was spent).
 * An estimate: Forever has energy sources the log doesn't record, so the real waste can be higher.
 */
export function energyCap(series: [number, number][], max: number, start: number, end: number,
                          rateAt: (t: number) => number) {
  const points = series.filter(([t]) => t >= start && t <= end);
  let capped = 0, wasted = 0;
  for (let i = 0; i < points.length; i++) {
    const [t1, v1] = points[i];
    const [t2, v2] = i + 1 < points.length ? points[i + 1] : [end, -1];
    const dt = t2 - t1;
    if (dt <= 0) {
      continue;
    }
    const rate = rateAt((t1 + t2) / 2) / 1000;
    const reach = v1 >= max ? 0 : (max - v1) / rate;
    if (reach < dt && (v1 >= max || v2 >= max || v2 < v1 || v2 < 0)) {
      capped += dt - reach;
      wasted += (dt - reach) * rate;
    }
  }
  return { capped, wasted };
}

function intervals(events: wcl.IBuffData[], ids: number[], playerId: number, start: number, end: number): [number, number][] {
  const out: [number, number][] = [];
  let from: number | undefined;
  for (const e of [...events].sort((a, b) => a.timestamp - b.timestamp)) {
    if (!ids.includes(e.ability.guid) || e.targetID !== playerId) continue;
    if (e.type === 'applybuff') {
      from = from ?? e.timestamp;
    } else if (e.type === 'removebuff') {
      out.push([from ?? start, e.timestamp]);
      from = undefined;
    }
  }
  if (from !== undefined) out.push([from, end]);
  return out;
}

function energyAtCap(ctx: IContext): IScoreItem {
  const base = { key: 'energy', label: 'Energy wasted at the cap' };
  const series = ctx.data.resourceSeries?.energy ?? [];
  if (series.length < 2) {
    return { ...base, value: '?', detail: 'no energy levels in the log', grade: Grade.CANT_JUDGE };
  }

  const snapshots = [...ctx.data.casts, ...ctx.data.energize]
    .flatMap((e) => e.classResources ?? [])
    .filter((r) => r.type === ResourceType.ENERGY);
  const max = snapshots.length ? Math.max(...snapshots.map((r) => r.max)) : Math.max(100, ...series.map(([, v]) => v));

  const ar = intervals(ctx.data.buffs, auraIds(AuraId.ADRENALINE_RUSH), ctx.data.playerId, ctx.start, ctx.end);
  const rateAt = (t: number) => ar.some(([a, b]) => t >= a && t <= b) ?
    SCORECARD_RULES.energyPerSecondAdrenalineRush : SCORECARD_RULES.energyPerSecond;

  // Count from the first thing the player does, not from the pull timer.
  const firstAction = Math.min(...[...ctx.casts.map((c) => c.timestamp), ...series.map(([t]) => t)].filter((t) => t >= ctx.start));
  const { capped, wasted } = energyCap(series, max, firstAction, ctx.end, rateAt);
  const fromGains = ctx.data.energize
    .filter((e) => e.resourceChangeType === ResourceType.ENERGY && e.timestamp >= ctx.start && e.timestamp <= ctx.end)
    .reduce((sum, e) => sum + (e.waste ?? 0), 0);

  const share = capped / ctx.duration;
  return {
    ...base,
    value: `≈${Math.round(wasted + fromGains)}`,
    detail: `${secs(capped)} at ${max} energy (${pct(share)} of the fight)` + (fromGains ? `, ${fromGains} from capped energy gains` : ''),
    grade: grade(share, SCORECARD_RULES.energyCapTime),
  };
}

// --- Combo points wasted ------------------------------------------------------------------------

function comboPointsWasted(ctx: IContext): IScoreItem {
  const base = { key: 'combo', label: 'Combo points wasted' };
  const series = [...(ctx.data.resourceSeries?.comboPoints ?? [])].sort((a, b) => a[0] - b[0]);
  if (series.length === 0) {
    return { ...base, value: '?', detail: 'no combo point levels in the log', grade: Grade.CANT_JUDGE };
  }

  const builders = ctx.casts.filter((c) => (Spell.get(c.ability.guid)?.comboPoints ?? 0) > 0);
  const atFive = builders.filter((c) => levelBefore(series, c.timestamp) === 5).length;
  const share = builders.length ? atFive / builders.length : 0;
  return {
    ...base,
    value: `${atFive}`,
    detail: `builders pressed at 5 combo points, of ${builders.length}`,
    grade: grade(share, SCORECARD_RULES.comboPointsWasted),
  };
}

// --- DoTs ---------------------------------------------------------------------------------------

function debuffUptime(ctx: IContext, ids: number[]) {
  if (ctx.primaryTargetId === undefined) return undefined;
  const events = ctx.data.enemyDebuffs.filter((e) => ids.includes(e.ability.guid) && e.targetID === ctx.primaryTargetId);
  const up = auraUptimes(events, ctx.start, ctx.end)[0];
  return up ? up.uptime / ctx.duration : 0;
}

/** Rupture, Garrote and Death Mark, for builds that use them (pressed at least once in the fight). */
function dots(ctx: IContext): IScoreItem[] {
  const used = (id: SpellId) => ctx.casts.some((c) => spellIds(id).includes(c.ability.guid));
  const items: IScoreItem[] = [];

  if (used(SpellId.RUPTURE)) {
    items.push(ruleItem(ctx, 'rupture', 'Rupture uptime', debuffUptime(ctx, auraIds(AuraId.RUPTURE)) ?? 0, 'on the boss'));
  }
  if (used(SpellId.GARROTE) || ctx.rules.tiles.get('garrote')?.always) {
    items.push(ruleItem(ctx, 'garrote', 'Garrote uptime', debuffUptime(ctx, auraIds(AuraId.GARROTE)) ?? 0, 'on the boss'));
  }
  if (used(SpellId.DEATH_MARK)) {
    const uptime = debuffUptime(ctx, auraIds(AuraId.DEATH_MARK)) ?? 0;
    const spell = Spell.get(SpellId.DEATH_MARK);
    const best = spell.cooldown > 0 ? Math.min(1, spell.maxDuration / spell.cooldown) : 1;
    items.push({ key: 'deathmark', label: 'Death Mark uptime', value: pct(uptime),
      detail: `on the boss; best possible ${pct(best)}`, grade: grade(uptime / best, SCORECARD_RULES.deathMarkUptime) });
  }
  return items;
}

// --- Poisons ------------------------------------------------------------------------------------

/** Time-weighted average stacks and time at `maxStacks` for one aura on one target. */
export function stackProfile(events: wcl.IDebuffData[], maxStacks: number, start: number, end: number) {
  const sorted = [...events].sort((a, b) => a.timestamp - b.timestamp);
  let stacks = 0, last = start, weighted = 0, atMax = 0;
  const advance = (t: number) => {
    const tt = Math.min(Math.max(t, start), end);
    weighted += stacks * (tt - last);
    if (stacks >= maxStacks) atMax += tt - last;
    last = tt;
  };

  if (sorted.length && sorted[0].type !== 'applydebuff') {
    stacks = Math.max(1, sorted[0].stack ?? 1); // already up at the pull
  }
  for (const e of sorted) {
    advance(e.timestamp);
    if (e.type === 'applydebuff') stacks = 1;
    else if (e.type === 'applydebuffstack' || e.type === 'removedebuffstack') stacks = e.stack ?? stacks;
    else if (e.type === 'removedebuff') stacks = 0;
  }
  advance(end);
  const duration = Math.max(1, end - start);
  return { average: weighted / duration, atMax: atMax / duration };
}

const STACKING_POISONS = [AuraId.DEADLY_POISON, AuraId.OCCULT_POISON, AuraId.WOUND_POISON];

function poisons(ctx: IContext): IScoreItem[] {
  const items: IScoreItem[] = [];
  for (const poison of STACKING_POISONS) {
    const ids = auraIds(poison);
    const events = ctx.data.enemyDebuffs.filter((e) => ids.includes(e.ability.guid) && e.targetID === ctx.primaryTargetId);
    if (events.length === 0) continue;

    const name = events[0].ability.name.replace(/ [IVX]+$/, '');
    const maxStacks = Math.max(1, Buff.lookup(poison)?.maxStack ?? 5);
    const uptime = debuffUptime(ctx, ids) ?? 0;
    const stacks = stackProfile(events, maxStacks, ctx.start, ctx.end);
    items.push({
      key: `poison-${poison}`,
      label: `${name} uptime`,
      value: pct(uptime),
      detail: `on the boss; ${stacks.average.toFixed(1)} stacks on average, ${maxStacks} stacks ${pct(stacks.atMax)} of the time`,
      grade: worst(grade(uptime, SCORECARD_RULES.poisonUptime), grade(stacks.atMax, SCORECARD_RULES.poisonFullStacks)),
    });
  }

  const instant = ctx.data.damage.filter((d) => d.sourceID === ctx.data.playerId &&
    d.timestamp >= ctx.start && d.timestamp <= ctx.end && /^Instant Poison/.test(d.ability.name)).length;
  if (instant > 0) {
    items.push({ key: 'poison-instant', label: 'Instant Poison hits', value: `${instant}`, grade: Grade.INFO });
  }

  if (items.length === 0) {
    items.push({ key: 'poison', label: 'Poisons', value: 'none', detail: 'no poison on the boss', grade: Grade.POOR });
  }
  return items;
}

// --- Cooldowns ----------------------------------------------------------------------------------

interface ICooldownDef {
  id: SpellId;
  /** Shown even when never pressed (baseline Rogue abilities). */
  always?: boolean;
  /** Talent spell id: shown when the log's talents have it (M5), else only once pressed. Racials only show once pressed. */
  talent?: number;
}

export const SCORECARD_COOLDOWNS: ICooldownDef[] = [
  { id: SpellId.SHANK, always: true },
  { id: SpellId.COLD_BLOOD, talent: 14177 },
  { id: SpellId.ADRENALINE_RUSH, talent: 13750 },
  { id: SpellId.BLADE_FLURRY, talent: 13877 },
  { id: SpellId.VANISH, always: true },
  { id: SpellId.PREPARATION, talent: 14185 },
  { id: SpellId.PREMEDITATION, talent: 14183 },
  { id: SpellId.BLOOD_FURY },
  { id: SpellId.BERSERKING },
  { id: SpellId.EUREKA },
];

/** Uses that fit in the fight if pressed on cooldown from the pull */
export function possibleUses(durationMs: number, cooldownMs: number) {
  return cooldownMs > 0 ? Math.floor(durationMs / cooldownMs) + 1 : 1;
}

function cooldownItem(key: string, label: string, used: number, possible: number): IScoreItem {
  const missed = possible - used;
  return {
    key,
    label,
    value: `${used} / ${possible}`,
    grade: missed <= 0 ? Grade.GOOD : missed <= SCORECARD_RULES.cooldownMissesOkay && possible > 1 ? Grade.OKAY : Grade.POOR,
  };
}

/** Count events at least `gapMs` apart (a cast and its buff count once). */
function distinctUses(times: number[], gapMs = 1000) {
  let count = 0, last = -Infinity;
  for (const t of [...times].sort((a, b) => a - b)) {
    if (t - last >= gapMs) count++;
    last = t;
  }
  return count;
}

function cooldowns(ctx: IContext): IScoreItem[] {
  const rows: IScoreItem[] = [];
  const talents = talentRanks(ctx.data.combatant)?.ranks;

  for (const def of SCORECARD_COOLDOWNS) {
    const spell = Spell.get(def.id);
    const used = ctx.casts.filter((c) => spellIds(def.id).includes(c.ability.guid)).length;
    const hasTalent = def.talent !== undefined && (talents?.get(def.talent) ?? 0) > 0;
    if (!spell || (used === 0 && !def.always && !hasTalent)) continue;
    rows.push(cooldownItem(`cd-${def.id}`, spell.name, used, Math.max(used, possibleUses(ctx.duration, spell.cooldown * 1000))));
  }

  // Equipped on-use trinkets (slots 13 and 14 are gear indexes 12 and 13)
  const gear = ctx.data.combatant?.gear ?? [];
  for (const item of [gear[12], gear[13]]) {
    const trinket = item && OnUseTrinkets[item.id];
    if (!trinket || trinket.buffId === 0) continue;
    const times = [
      ...ctx.casts.filter((c) => c.ability.guid === trinket.buffId).map((c) => c.timestamp),
      ...ctx.data.buffs.filter((b) => b.ability.guid === trinket.buffId && b.type === 'applybuff' && b.targetID === ctx.data.playerId &&
        b.timestamp >= ctx.start && b.timestamp <= ctx.end).map((b) => b.timestamp),
    ];
    const used = distinctUses(times);
    rows.push(cooldownItem(`trinket-${trinket.itemId}`, trinket.name, used, Math.max(used, possibleUses(ctx.duration, trinket.cooldownMs))));
  }

  return rows;
}

/** A deferrable cooldown that was ready and that the rotation would have used at this cast (sim comparison, M5). */
export interface IHeldCooldown {
  name: string;
  timestamp: number;
}

/**
 * Held cooldowns (the owner, 2026-12-13): a ready Vanish, Preparation, Adrenaline Rush… that the rotation would have
 * used is reported here once per ready window, not on every cast. Shown, not graded: holding may be deliberate.
 */
export function heldCooldowns(held: IHeldCooldown[], start: number): IScoreItem[] {
  if (!held.length) return [];
  const byName = new Map<string, number[]>();
  for (const h of held) byName.set(h.name, [...(byName.get(h.name) ?? []), h.timestamp]);
  const clock = (ms: number) => {
    const s = Math.max(0, Math.round((ms - start) / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };
  return [{
    key: 'held-cooldowns',
    label: 'Held cooldowns',
    value: [...byName.entries()].map(([name, ts]) => ts.length > 1 ? `${name} ×${ts.length}` : name).join(', '),
    detail: 'ready where the sim would use them: ' +
      [...byName.entries()].map(([name, ts]) => `${name} at ${ts.map(clock).join(', ')}`).join('; ') +
      '. Not graded: holding for another target or a later moment can be right.',
    grade: Grade.INFO,
  }];
}

