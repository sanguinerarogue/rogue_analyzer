# Rules for judging play

The WoWSims Forever rotation file (`notes/wowsims/rogue-default.apl.json`) is the source of truth for what to
press (M5). This file lists everything that sits **on top** of it: the owner's own checks, Rogue Handbook
(wowrogue.gg) rules, and the thresholds the scorecard grades with.

Started in M3. Change a threshold here and in `SCORECARD_RULES` (`src/app/report/scorecard/scorecard.ts`) in
the same PR.

## Fight scorecard (M3)

Every number covers the pull until the boss dies (or the fight ends on a wipe). "On the boss" means the boss the
player did the most damage to; add phases are not split out (see `docs/SCOPE.md`).

| Check | Good | Okay | Poor | How it's measured |
|---|---|---|---|---|
| Slice and Dice uptime | ≥ 90% | ≥ 80% | below | Buff on the player |
| Melee uptime | ≥ 95% | ≥ 90% | below | Auto-attack swings (any outcome). A gap longer than 2.5× the usual spacing between swings (and at least 2 s) is downtime, less one usual spacing |
| Energy wasted at the cap | ≤ 2% of the fight at the cap | ≤ 5% | above | Energy level from the Warcraft Logs resources table; regen assumed 10/s (20/s in Adrenaline Rush). Shown as an estimate (≈): Forever has energy gains the log doesn't record, so real waste can be higher. Capped energy gains (e.g. Thistle Tea) are added |
| Combo points wasted | ≤ 2% of builders | ≤ 5% | above | Builders (spells that award combo points; not Shank) pressed at 5 combo points, from the combo point level in the resources table |
| Cooldowns used / possible | every use | one short (when 2+ possible) | more | Possible = 1 + fight length ÷ cooldown, pressed on cooldown from the pull |
| Rupture uptime | ≥ 85% | ≥ 70% | below | On the boss; only when Rupture was pressed |
| Garrote uptime | – | – | – | On the boss; shown, not graded (stealth only) |
| Death Mark uptime | ≥ 90% of best possible | ≥ 75% | below | On the boss; best possible = 6 s ÷ 10 s cooldown = 60% |
| Poison uptime (Deadly, Occult, Wound) | ≥ 90% and 5 stacks ≥ 80% of the fight | ≥ 75% and ≥ 60% | below | On the boss; the worse of the two decides. Instant Poison hits are counted, not graded. No poison at all is Poor |

### Cooldowns in the list

- Shank is always listed.
- Cold Blood, Adrenaline Rush, Blade Flurry, Vanish, Preparation, Premeditation, Blood Fury and Berserking are listed
  once pressed in the fight. The log's talents aren't mapped to spells yet, and the log doesn't say the player's race,
  so a cooldown that was never pressed can't be told apart from one the player doesn't have.
- On-use trinkets: every equipped trinket with an on-use effect in the WoWSims Forever item database
  (`src/app/logs/models/on-use-trinkets.generated.ts`, from `tools/gen-on-use-trinkets.mjs`). A use is a cast of, or
  a buff from, the trinket's on-use spell.
- Possible uses don't account for Preparation resets, talents that shorten cooldowns, or uses before the pull.

### Can't judge

When the log doesn't have what a check needs (for example no energy or combo point levels), the tile says
"can't judge" instead of grading.

## The owner's extra checks

None yet. Add them here as they come up, with the rule, where it comes from, and the milestone that implements it.
