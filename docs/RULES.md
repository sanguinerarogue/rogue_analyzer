# Rules for judging play

The WoWSims Forever rotation file (`notes/wowsims/rogue-default.apl.json`) is the source of truth for what to
press (M5). This file lists everything that sits **on top** of it: the owner's own checks, Rogue Handbook
(wowrogue.gg) rules, and the thresholds the scorecard grades with.

Started in M3. Change a threshold here and in the code in the same PR: `SCORECARD_RULES`
(`src/app/report/scorecard/scorecard.ts`) for most tiles, the rule layers (below) for Slice and Dice, Rupture and
Garrote and for every special case.

## Rule layers

Every special case lives in one file, `src/app/report/rules/fight-rules.ts`, as a list of layers. A layer says when
it applies (from the log only) and what it changes: rotation variables, cooldowns that may be held, casts that aren't
judged, and how scorecard tiles are graded. Layers apply in this order, a later one winning; the ones that applied
are listed under the scorecard.

| Layer | When | What changes |
|---|---|---|
| Base | always | Held cooldowns: Vanish, Adrenaline Rush, Blade Flurry, Cold Blood, Preparation, racials. Utility casts not judged (Blind, Distract, Evasion, Feint, Gouge, Kick, Sap, Sprint, Stealth, Redirect, Kidney Shot, Cheap Shot). Slice and Dice ≥ 90% / 80%, Rupture ≥ 85% / 70%, Garrote shown, not graded |
| Expose Armor duty | the player casts Expose Armor | Rotation's "Use Expose Armor" on (the owner, 2026-12-13) |
| Slice and Dice in the rotation | 3/3 Improved Slice and Dice | Rotation's "Use Slice and Dice" on, as the sim sets it from the talent (WoWSims, 2026-12-15). With fewer points the rotation doesn't cast it |
| No Improved Slice and Dice | talents in the log, without Improved Slice and Dice | Slice and Dice uptime not graded (the owner, 2026-12-13) |
| Subtlety | most talent points in Subtlety | Slice and Dice optional: the rotation's Slice and Dice row is off ("At or Below SnD Clipping Threshold" forced false), Slice and Dice casts not judged, uptime not graded. Garrote uptime graded ≥ 85% / 70% and always shown (the owner, 2026-12-13; thresholds Claude's pick, same as Rupture) |
| Boss | encounter id | None yet (boss-specific rules are in Later in `docs/SCOPE.md`) |

To add a special case, add a layer; don't add an `if` to the sim comparison or the scorecard.

## Fight scorecard (M3)

Every number covers the pull until the boss dies (or the fight ends on a wipe). "On the boss" means the boss the
player did the most damage to; add phases are not split out (see `docs/SCOPE.md`).

| Check | Good | Okay | Poor | How it's measured |
|---|---|---|---|---|
| Slice and Dice uptime | ≥ 90% | ≥ 80% | below | Buff on the player. Not graded without Improved Slice and Dice, or for Subtlety (rule layers) |
| Parried auto-attacks | 0 | ≤ 2 | more | Auto-attack swings with a parry result: standing in front of the target |
| Melee uptime | ≥ 95% | ≥ 90% | below | Auto-attack swings (any outcome). A gap longer than 2.5× the usual spacing between swings (and at least 2 s) is downtime, less one usual spacing |
| Energy wasted at the cap | ≤ 2% of the fight at the cap | ≤ 5% | above | Energy level from the Warcraft Logs resources table; regen assumed 10/s (20/s in Adrenaline Rush). Shown as an estimate (≈): Forever has energy gains the log doesn't record, so real waste can be higher. Capped energy gains (e.g. Thistle Tea) are added |
| Combo points wasted | ≤ 2% of builders | ≤ 5% | above | Builders (spells that award combo points; not Shank) pressed at 5 combo points, from the combo point level in the resources table |
| Cooldowns used / possible | every use | one short (when 2+ possible) | more | Possible = 1 + fight length ÷ cooldown, pressed on cooldown from the pull |
| Rupture uptime | ≥ 85% | ≥ 70% | below | On the boss; only when Rupture was pressed |
| Garrote uptime | ≥ 85% (Subtlety) | ≥ 70% | below | On the boss. Graded and always shown for Subtlety; for other builds shown only when pressed, not graded (stealth only) |
| Death Mark uptime | ≥ 90% of best possible | ≥ 75% | below | On the boss; best possible = 6 s ÷ 10 s cooldown = 60% |
| Poison uptime (Deadly, Occult, Wound) | ≥ 90% and 5 stacks ≥ 80% of the fight | ≥ 75% and ≥ 60% | below | On the boss; the worse of the two decides. Instant Poison hits are counted, not graded. No poison at all is Poor |

### Cooldowns in the list

- Shank is always listed.
- Shank and Vanish are always listed.
- Cold Blood, Adrenaline Rush, Blade Flurry, Preparation and Premeditation are listed when the log's talents have them
  (talents are mapped to spells since M5, `src/app/logs/models/talent-ids.ts`), or once pressed. Blood Fury and
  Berserking are listed once pressed: the log doesn't say the player's race.
- On-use trinkets: every equipped trinket with an on-use effect in the WoWSims Forever item database
  (`src/app/logs/models/on-use-trinkets.generated.ts`, from `tools/gen-on-use-trinkets.mjs`). A use is a cast of, or
  a buff from, the trinket's on-use spell.
- Possible uses don't account for Preparation resets, talents that shorten cooldowns, or uses before the pull.

### Can't judge

When the log doesn't have what a check needs (for example no energy or combo point levels), the tile says
"can't judge" instead of grading.

## Cast list flags (M4)

Every cast in the list shows the energy it was pressed at (from the cast event; Forever's snapshot can read a little
below the cost because of unlogged regen) and its combo points: points spent for a finisher (from the cast event),
points before the cast for anything else (from the resources table; a gain logged up to 25 ms before a cast counts as
caused by it). Flags are plain facts, not the sim comparison (that is M5). The status bar takes the worst flag's colour.
Thresholds live in `CAST_FLAG_RULES` (`src/app/report/analysis/cast-flags.ts`); change both together.

| Flag | Colour | Rule |
|---|---|---|
| Builder at 5 CP | warning | A builder that awards combo points by itself (not Shank) pressed at 5 combo points. Same rule as the scorecard |
| Clipped | warning | A DoT refreshed on the same target before its last tick (Rupture's length is 3 + combo points ticks, 2 s apart; Blood Splatter adds 3 ticks to Rupture and Garrote) |
| Finisher at N CP | notice | Eviscerate, Rupture or Death Mark used below 5 combo points (Slice and Dice, Expose Armor, Kidney Shot are left out), **only when the sim comparison says differ**: some rotations use finishers below 5 points (the owner, M5 review) |
| Melee parried ×N | warning | Auto-attacks parried since the previous GCD cast: the Rogue was in front of the target (attacks from behind can't be parried). The sim comparison assumes the Rogue stands behind (the owner, M5 review) |
| Interrupted X / No interrupt | info | Kick: whether a Warcraft Logs interrupt event by the player follows within 0.5 s. Kick isn't judged |
| Unresolved | info | A spell the Rogue table doesn't know (consumables, other items): listed so every cast shows, but not analysed or judged |
| Energy capped | notice | Pressed at the energy cap (not the opener, nor within 2 s after Thistle Tea). Regen was being lost |
| Missing ticks | notice | A DoT that dealt fewer ticks than expected, and wasn't clipped or cut short by the target dying |
| Miss / Dodge / Parry … | notice | The cast did no damage |
| N s gap, no melee | notice | 5 s or more to the next GCD cast, and no auto-attacks for at least half of it (out of range or moving) |
| N s gap | info | 5 s or more to the next GCD cast with auto-attacks going (pooling or a choice); not counted as flagged |

The Shadow Priest analyzer's "delay after the GCD" thresholds no longer colour casts: a Rogue waits on energy, so a
delay alone isn't a mistake. The delay is still shown in a cast's details.

## Sim comparison (M5)

At every cast, the WoWSims Forever rotation file (`notes/wowsims/rogue-default.apl.json`) is evaluated against the
situation just before the cast, and the cast list shows **Sim ✓** (match), **Sim: <spell>** (differ: what the sim would
have pressed) or **Sim ?** (can't judge), with the reason in the cast's details. Code: `src/app/report/sim/`
(`apl-evaluator.ts` reads the rotation, `fight-timeline.ts` rebuilds the situation, `sim-compare.ts` judges);
the tolerance is in `SIM_RULES`.

| Rule | Detail |
|---|---|
| What is judged | Casts on the global cooldown. Unresolved casts (not in the Rogue table), off-GCD casts (Cold Blood, Vanish, Thistle Tea, racials, explosives) and utility (Kick, Sprint, Evasion, Feint, Blind, Gouge, Sap, Distract, Kidney Shot, Cheap Shot, Stealth, Redirect) are not judged |
| Match | The sim presses the same ability (any rank) now, or 1 s earlier or later (energy moves 10/s, 20/s in Adrenaline Rush; timers move; combo points don't) |
| Off-GCD spells in the rotation | Used when their row fires (Vanish makes the Rogue stealthed, Cold Blood is up, Premeditation adds 2 points, Thistle Tea adds 100 energy), then the list is read again from the top, as the sim does. They're named in the reason ("after Cold Blood") |
| Held cooldown | The owner's deferrable cooldowns (2026-12-13) are Vanish (and the Garrote it opens), Adrenaline Rush, Blade Flurry, Cold Blood, Preparation and the racials (Blood Fury, Berserking, Eureka!). A player may save them for another target or a later moment, so they are always set aside when judging other casts (the pressed one is judged normally). Every cast, including the first of each ready window where the rotation would use one, is judged on the rest of the rotation with them set aside. That first cast gets ", <cooldown> held" on its label (for example "Sim: Slice and Dice, Vanish held" or "Sim ✓, Vanish held") and the cooldown in its reason. Held cooldowns are listed once on the scorecard ("Held cooldowns" tile, with the fight time of each ready window), not graded: holding may be deliberate. The reason names the row that uses the cooldown (row 4 for Vanish), not the row the sim lands on after it. A ready window starts at the pull, at the cooldown's end, or at a Preparation that reset it. Trinkets are only used through "autocast other cooldowns", which is never judged. When no row of the rotation fires with a held cooldown set aside (Hemorrhage waits for a Garrote that only Vanish can give), the cast is "can't judge" |
| Can't judge | A row that comes before the answer depends on something the log can't tell (talents missing, energy missing, a timer only known as "at least N s" near the row's threshold). Never counted as a mistake |
| Situation | Energy from the cast event (at least the pressed spell's cost: Forever's snapshot reads a little low); combo points as in the cast list; buffs, DoTs and debuffs from the log on the cast's target (or the last target hit); cooldowns from the player's own casts (Preparation resets them), ready at the pull; fight time left from the real kill time |
| Aura time left | Exact when the log shows the aura falling off. When it was refreshed first: Slice and Dice lasts (6 + 3 × points) × (1 + 15% per Improved Slice and Dice point), Rupture (3 + points) × 2 s, Garrote 18 s, and with the Blood Splatter talent 6 s and 9 s more (Garrote 27 s). A DoT cut short by the target's death or the end of the fight counts at its full length, since the player couldn't know. Anything else is only known as a lower bound |
| Wait | No row of the rotation fires. The label says what the sim is waiting for, found by looking up to 5 s ahead: **Sim: Pool for Ghostly Strike** when that spell is off cooldown (for Subtlety, usually saving energy as Garrote runs out), **Sim: Wait for Shank** when it isn't. A plain **Sim: Wait** means the next press is the same spell, only later, or nothing within 5 s |
| Assumptions | The Rogue stands behind the target (the sim's default; parried auto-attacks are flagged instead, see the cast list flags). Racials and Thistle Tea count as known only if used in the fight; Eureka! (gnome) has a 2 min cooldown and an 8 s buff (WoWSims Forever spell data). Energy costs are the costs seen in the fight's own casts. The rotation's toggles keep their file values (Use Backstab and stealth openers off; Use Vanish for Damage on), except where a rule layer sets one (see "Rule layers") |

## The owner's extra checks

None yet. Add them here as they come up, with the rule, where it comes from, and the milestone that implements it.
