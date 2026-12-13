# Scope: WoW Forever Rogue Log Analyzer

Status: reviewed with the owner on 2026-12-12. All open questions are settled (see Decisions).

## Goal

Load a Warcraft Logs report from WoW Forever, pick a Rogue and a boss fight, and show the player
**what to fix**: where their play differed from the WoWSims Forever rotation, and which
differences cost the most damage.

## Who it's for

Rogue players in WoW Forever who want feedback on a single fight, on a phone or a computer.

## Inputs

- A Warcraft Logs link from `forever.warcraftlogs.com`
- A Rogue in that report, and a boss fight

The build is read from the talents in the log. There is no manual override.

## What a Forever log contains (checked on a real report)

| Data | Available |
|---|---|
| Every cast: time, ability, target | Yes |
| Energy over the fight, and energy gains by source | Yes |
| Combo points over the fight, and gains by source | Yes |
| Talents, point by point | Yes |
| Gear with enchants | Yes |
| Buffs and debuffs, on the player and on enemies | Yes |
| Damage by ability | Yes |
| Stats | Partial: Agility, Stamina, Crit; attack power tracked over time; no hit or expertise |

## Version 1

1. **Fight scorecard**: headline numbers, colour-coded good / okay / poor:
   - Slice and Dice uptime
   - Melee uptime (auto-attacks landing while the boss is alive)
   - Energy wasted at the cap
   - Combo points wasted (builders used at 5 combo points)
   - Cooldowns used vs. possible: Shank, Cold Blood, Adrenaline Rush, Blade Flurry, Vanish,
     trinkets, racials
   - Garrote / Rupture / Death Mark uptime (builds that use them)
   - Poison uptime and Deadly Poison stacks
2. **Sim comparison at every GCD**: at each cast, rebuild the situation (energy, combo points,
   buffs, DoT timers, cooldowns, fight time left, talents) and evaluate the WoWSims Forever rogue
   rotation file (`notes/wowsims/rogue-default.apl.json`) to see what the sim would have pressed.
   Show match / differ, with the reason.
   - Only the rotation conditions the Rogue file actually uses are supported. A cast that can't be
     evaluated is shown as "can't judge", never as a mistake.
   - Held cooldowns (the owner, 2026-12-13): Vanish (with its Garrote), Adrenaline Rush, Blade Flurry,
     Cold Blood, Preparation, racials and trinkets may be saved for another target or a later moment.
     A held one is noted once per ready window (on that cast and in a "Held cooldowns" scorecard tile), and every cast is judged with it set aside.
3. **Cast list**: every cast in order with energy, combo points and flags (carried over from the
   Shadow Priest analyzer).
4. **Works well on a phone.**
5. **Readable on a computer**: text meets WCAG AA contrast on every page (added 2026-12-12; done before phone work).

**Version 1 is done when** all five items work on the Elder Tangleclaw test log and on one log
from a second build.

## Later (not version 1)

- **Biggest losses** (tabled by the owner, 2026-12-12): rank the deviations by estimated damage lost so the top 3
  fixes come first. A first version costed each deviation as the average damage per cast of the wanted ability minus
  the pressed one, but that doesn't hold: a wrong press delays the skipped ability's damage rather than swapping it
  1:1. The work is kept on the `m6-biggest-losses` branch (closed PR #9) for when a better method is found.
- **Boss-specific rules** (suggested 2026-12-13, not yet agreed): a boss layer per encounter in
  `src/app/report/rules/fight-rules.ts` (e.g. Well of Sorrow's Power Overwhelming). The slot is ready; each boss
  rule needs the owner's wording first.
- Energy and combo point timeline graph with casts and sim markers
- Cast counts vs. a real sim run for the player's gear, talents and fight length
- Whole-raid view: the scorecard across every boss in a report
- Side-by-side comparison with a top-ranked Rogue on the same boss
- Export the fight's gear, talents and buffs to WoWSims
- WoW Forever Shadow Priest version (separate app)

## Out of scope

- Grading healers, tanks or other classes
- Storing user data or accounts; everything runs in the browser
- Live, in-game feedback (this works on finished logs only)

## Rules for judging play

- The **source of truth** is the WoWSims Forever rogue rotation file. When WoWSims updates it, we
  replace the file; we don't hand-copy its logic.
- The owner's own rules and the Rogue Handbook (wowrogue.gg) rules sit **on top** as extra checks,
  listed in `docs/RULES.md` once written.
- **Tolerance, not perfection**:
  - Same decision within about 1 second counts as a match (energy ticks, reaction time).
  - Add phases (e.g. totems on Elder Tangleclaw) get no special handling: they're judged by the
    same single-target logic as the rest of the fight.
  - Gaps with no casts are split into "auto-attacks continued" (pooling or a choice) and
    "no auto-attacks" (out of range or moving).

## Builds to support

All builds share one sim rotation, so in principle all work at once. Test order (a build counts as supported only once it has a
test log of its own):
1. Combat Sinister Strike (the owner's current build, with a test log available)
2. Subtlety Hemo Death Mark
3. Assassination Hemo Seal Fate
4. Assassination Mutilate
5. Combat Venom, Combat Backstab

## Milestones

| # | Milestone | Done when |
|---|---|---|
| M0 | Setup | Repository, workflows, CLAUDE.md, this scope in `docs/SCOPE.md`; WCL key replaced with the owner's own; stale branches removed; live site on GitHub Pages and PR previews (each PR published to its own subfolder by a GitHub Action) working |
| M1 | Read Forever logs | The app loads a Forever report, lists its Rogues and fights, and fetches casts, buffs, enemy debuffs, resources, talents and gear |
| M2 | Rogue spell tables | Rogue spells and buffs (all ranks, from the sim's spell data) replace the Shadow Priest tables; Priest-only code removed; WoWSims Forever's default Rogue rotation exported to `notes/wowsims/rogue-default.apl.json` |
| M3 | Scorecard | Version 1 item 1, checked against the test log; `docs/RULES.md` started for the extra checks |
| M4 | Cast list | Version 1 item 3 with energy and combo points |
| M5 | Sim comparison | Version 1 item 2: the rotation file is evaluated at every cast |
| M6 | Biggest losses | Tabled: moved to Later (2026-12-12) |
| UX | Desktop polish (added 2026-12-12, before M7) | Readable contrast on every page (WCAG AA, 4.5:1 for text), shared colour tokens in `src/styles/styles.scss`, obvious desktop rough edges fixed |
| M7 | Phone polish | Layout checked on a phone-sized screen |

## Decisions

1. **API**: Warcraft Logs v1 on `forever.warcraftlogs.com`, with the owner's own key. No proxy.
   A v1 key is always visible in the site's code; that's expected. The rule is to use the owner's
   own key, never the original author's.
2. **Build detection**: from the talents in the log only.
3. **Damage lost**: average damage per cast from the same fight; tabled with Biggest losses (see Later).
4. **Add phases**: judged like the rest of the fight.
5. **Held cooldowns** (2026-12-13): flagged once per ready window, never on every cast (see Version 1 item 2).
6. **Subtlety** (2026-12-13): Slice and Dice is optional (not judged, not graded); Garrote uptime, kept up from stealth
   and Ghostly Strike, is a graded key metric. Subtlety = most talent points in the Subtlety tree.
7. **Rule layers** (2026-12-13): every special case on top of the rotation file and the scorecard defaults lives in
   `src/app/report/rules/fight-rules.ts` as a data layer (base, what the log shows, build, boss), listed in
   `docs/RULES.md`. Boss-specific rules are added there as boss layers once agreed (see Later).

## Test logs

| Report | Fight | Player | Notes |
|---|---|---|---|
| `bK27aDF8g3dm1M6z` | Elder Tangleclaw (fight 14), 3:38 kill | Combat Rogue, source 13 | Has totem add phases |
