import { CastDetails } from 'src/app/report/models/cast-details';
import { Report } from 'src/app/report/models/report';
import { DamageType, ISpellData, Spell } from 'src/app/logs/models/spell-data';
import { HitType, isFailedHit } from 'src/app/logs/models/hit-type.enum';
import { PlayerAnalysis } from 'src/app/report/models/player-analysis';
import { flagCasts } from 'src/app/report/analysis/cast-flags';
import { SpellId } from 'src/app/logs/models/spell-id.enum';
import { compareWithSim } from 'src/app/report/sim/sim-compare';

export class CastsAnalyzer {
  private static MAX_LATENCY = 1000; // ignore latency for gaps large enough to represent intentional movement
  private static MAX_ACTIVE_DOWNTIME = 10000; // ignore cooldown/dot downtime for gaps over 10s
  private static CLIP_LEEWAY = 50; // ms of slack when deciding whether a DoT was refreshed before its last tick

  private analysis: PlayerAnalysis;
  private casts: CastDetails[];

  constructor(analysis: PlayerAnalysis, casts: CastDetails[]) {
    this.analysis = analysis;
    this.casts = casts;
  }

  public run(): Report {
    for (let i = 0; i < this.casts.length; i++) {
      const current = this.casts[i],
        spellData = Spell.get(current.spellId);
      let prevCastData;

      // set delay to next cast
      this.setCastLatency(current, spellData, i);

      if (spellData.cooldown > 0) {
        prevCastData = this.findPreviousCast(current, i);
        if (prevCastData.onAll) {
          const delta = current.castStart - prevCastData.onAll.castEnd;
          if ((delta - (spellData.cooldown * 1000)) <= CastsAnalyzer.MAX_ACTIVE_DOWNTIME) {
            current.timeOffCooldown = (delta - (spellData.cooldown * 1000)) / 1000;
          }
        }
      }

      if (spellData.damageType === DamageType.NONE || current.failed) {
        continue;
      }

      switch (spellData.damageType) {
        case DamageType.DOT:
          prevCastData = this.findPreviousCast(current, i, (c) => {
            // ignore dots that didn't resist, but also didn't tick with enough time to have done so
            // happens because of weird immunities/phase transitions, e.g. on Leotheras
            const minTimeToTick = spellData.maxDuration > 0 ?
              spellData.maxDuration / spellData.maxTicks :
              spellData.baseTickTime;

            return c.hitType !== HitType.NONE || (current.castStart - c.castEnd < minTimeToTick);
          });

          this.setDotDetails(current, spellData, prevCastData);
          break;
      }
    }

    // The sim comparison goes first: the low combo point finisher flag only shows when the sim disagrees.
    this.compareWithSim();
    this.flag();
    return new Report(this.analysis, this.casts);
  }

  /** Cast list flags (M4) */
  private flag() {
    const playerId = this.analysis.actor?.id;
    const melee = (this.analysis.fightData?.damage ?? [])
      .filter((d) => d.ability.guid === SpellId.MELEE && d.sourceID === playerId)
      .sort((a, b) => a.timestamp - b.timestamp);
    flagCasts(this.casts, {
      swings: melee.map((d) => d.timestamp),
      parries: melee.filter((d) => d.hitType === HitType.PARRY).map((d) => d.timestamp),
      interrupts: this.analysis.fightData?.interrupts,
      end: this.analysis.encounter.end,
    });
  }

  /** Sim comparison (M5) */
  private compareWithSim() {
    const data = this.analysis.fightData;
    if (!data) {
      return;
    }
    compareWithSim(this.casts, data, this.analysis.bossIds, this.analysis.rules);
  }

  private setCastLatency(current: CastDetails, spellData: ISpellData, index: number) {
    // ignore for off-GCD spells, last cast
    if (index > this.casts.length - 2 || !spellData.gcd) {
      return;
    }

    const next = this.casts[index + 1], gcd = current.gcd * 1000;
    const castTime = current.castTimeMs > gcd ? current.castTimeMs : gcd;

    const latency = Math.max(next.castStart - (current.castStart + castTime), 0);
    if (latency >= 0 && latency <= CastsAnalyzer.MAX_LATENCY) {
      current.nextCastLatency = latency/1000;
    }
  }

  private setDotDetails(current: CastDetails, spellData: ISpellData, prevData: IPreviousCast) {
    if (!prevData?.onTarget) {
      return;
    }

    const prev = prevData.onTarget;

    if (prev.lastDamageTimestamp && (current.castEnd - prev.lastDamageTimestamp <= CastsAnalyzer.MAX_ACTIVE_DOWNTIME)) {
      current.dotDowntime = Math.max((current.castEnd - prev.lastDamageTimestamp) / 1000, 0);
    }

    // the previous cast's own length and ticks (Rupture's depend on the combo points it spent)
    const expectedEnd = prev.castEnd + (prev.maxDuration * 1000) + CastsAnalyzer.CLIP_LEEWAY;
    if (prev.instances.length < prev.maxInstances && current.castEnd <= expectedEnd) {
      current.clippedPreviousCast = true;
      current.clippedTicks = prev.maxInstances - prev.instances.length;
    }
  }

  // find the last time this spell was cast on the same target
  private findPreviousCast(cast: CastDetails, currentIndex: number, condition?: CastPredicate): IPreviousCast {
    const prev: IPreviousCast = {};
    if (currentIndex === 0) {
      return prev;
    }

    for (let i = currentIndex - 1; i >= 0; i--) {
      const test = this.casts[i];
      if (test.spellId === cast.spellId && !this.failed(test) && (!condition || condition(test))) {
        if (!prev.onTarget && test.hasSameTarget(cast)) {
          prev.onTarget = test;
        }

        if (!prev.onAll) {
          prev.onAll = test;
        }

        if (prev.onTarget && prev.onAll) {
          return prev;
        }
      }
    }

    return prev;
  }

  private failed(cast: CastDetails) {
    return isFailedHit(cast.hitType);
  }
}

interface IPreviousCast {
  onTarget?: CastDetails;
  onAll?: CastDetails;
}

type CastPredicate = (cast: CastDetails) => boolean;
