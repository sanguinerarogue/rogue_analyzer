# WoWSims Forever reference files

## rogue-default.apl.json

The WoWSims Forever default Rogue rotation (APL), the source of truth for judging play (see `docs/SCOPE.md`).
Copied unchanged from `ui/specs/rogue/dps/apls/default.apl.json` at
[wowsims/forever@40c1345](https://github.com/wowsims/forever/blob/40c1345bec8195c7db6418c3bfef1a6fa12beafc/ui/specs/rogue/dps/apls/default.apl.json)
(2026-12-22; the rotation itself last changed on 2026-12-15).

When WoWSims updates it, replace the file (don't hand-edit it) and regenerate the spell data with the same checkout:

```
git clone --depth 1 --filter=blob:none --sparse https://github.com/wowsims/forever wf
git -C wf sparse-checkout set sim/rogue sim/core/spelldata ui/specs/rogue assets/database
cp wf/ui/specs/rogue/dps/apls/default.apl.json notes/wowsims/rogue-default.apl.json
node tools/gen-rogue-spell-data.mjs wf
node tools/gen-on-use-trinkets.mjs wf
```

The file has "Use Slice and Dice" off, but the sim's page turns it on with 3/3 Improved Slice and Dice
(`derivedSettings` in `ui/specs/rogue/dps/spec.ts`); the analyzer does the same in a rule layer (`docs/RULES.md`).

What the rotation uses (for M5): 29 priority rows driven by `var` toggles (Use Slice and Dice, Use Backstab, Use Expose Armor, Use Vanish for
Damage, Prio Slice and Dice, energy and combo point thresholds) and these values: `currentEnergy`,
`currentComboPoints`, `auraIsActive` / `auraRemainingTime`, `dotIsActive` / `dotRemainingTime`, `spellIsReady`,
`spellTimeToReady`, `spellIsKnown`, `talentIsKnown`, `spellCurrentCost`, `spellFullCooldown`, `currentTime`,
`remainingTime`, `frontOfTarget`, plus `strictSequence`, `waitUntil` and `groupReference` actions.

Spell ids it references that are not in the sim's Rogue spell data: 20572 (Blood Fury) and 1259799 (a racial; not in
the spell store of this sim build).
