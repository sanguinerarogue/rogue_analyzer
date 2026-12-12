# Definitions

These describe the cast timeline view, which carried over from the Shadow Priest analyzer. The Rogue
scorecard (M3) and sim comparison (M5) will add their own definitions here.

### Active DPS

Total Damage / Active Time (see below)

### Active Time

"Active" time is the cumulative time in which tracked casts are doing damage. For DoTs (Rupture, Garrote) it runs from
the cast to the last damage tick; for everything else it is the 1 second GCD.

### Avg DoT Downtime

If the player casts the same DoT on a target more than once per encounter, the downtime for each cast is the delta
between the current cast and the last tick of the previous cast:

```
current.dotDowntime = current.castEnd - previous.lastDamageTimestamp
```

The average is the mean over all included casts. Casts with downtime greater than 10s are ignored as outliers likely to
represent movement, phase transitions, etc.

### Avg Off Cooldown

For spells with cooldowns (Shank, Adrenaline Rush, Blade Flurry, ...), the time off cooldown for a cast is the delta
between the end of the previous cast and the start of the current one, minus the spell's cooldown:

```
cast.timeOffCooldown = current.castStart - previous.castEnd - spell.cooldown
```

Gaps over 10s are ignored as outliers. Cooldowns come from the WoWSims Forever spell data.

### Avg Delay

The delay from the end of the 1 second GCD of the current cast to the start of the next cast. Delays over 1s are ignored,
since they most likely represent movement or pooling. For a Rogue, some delay is expected while waiting for energy.

### Clipped DoTs

If a DoT is re-cast on the same target before the final tick of the previous one, the new cast clipped the previous:

```
current.clippedPreviousCast = current.castStart < previous.expectedLastDamageTimestamp AND previous.ticks < expected
```

Rupture is counted at its 5 combo point length until combo points are tracked (M4).

### Damage/GCD

Total damage of the casts divided by the GCDs they used (1 per GCD-bound cast).

### GCD Usage

GCDs used by casts divided by the fight length in seconds (a Rogue's GCD is a fixed 1 second).

### Truncated

If a DoT is cut off early because the target died, the cast is marked as truncated. DoTs truncated with less than half of
the expected ticks are flagged.
