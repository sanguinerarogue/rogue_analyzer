import { CastDetails } from 'src/app/report/models/cast-details';
import { DamageType, ISpellData, Spell } from 'src/app/logs/models/spell-data';
import { CastStats } from 'src/app/report/models/cast-stats';
import { PlayerAnalysis } from 'src/app/report/models/player-analysis';
import { FlagSeverity } from 'src/app/report/analysis/cast-flags';

export enum Status {
  NORMAL,
  NOTICE,
  WARNING
}

export class StatEvaluator {
  private analysis: PlayerAnalysis;

  constructor(analysis: PlayerAnalysis) {
    this.analysis = analysis;
  }

  // if value > x, return this status
  public static thresholds: IStatThresholds = {
    dotDowntime: {
      levels: {
        [Status.WARNING]: 3,
        [Status.NOTICE]: 2
      }
    },

    // post-cast latency
    castLatency: {
      levels: {
        [Status.WARNING]: 0.2,
        [Status.NOTICE]: 0.1
      },
      castProperty: 'nextCastLatency',
      damageTypes: [DamageType.NONE, DamageType.DOT, DamageType.AOE, DamageType.DIRECT]
    },

    avgCastLatency: {
      levels: {
        [Status.WARNING]: 0.2,
        [Status.NOTICE]: 0.1
      }
    },

    clippedDotPercent: {
      levels: {
        [Status.WARNING]: 0.1,
        [Status.NOTICE]: 0.05
      }
    }
  };

  /**
   * Evaluate overall status for this cast
   * @param {CastDetails} cast
   * @return {string} CSS style
   */
  overall(cast: CastDetails): Status {
    // M4: the cast list flags decide the colour (see cast-flags.ts). The priest analyzer's latency thresholds no
    // longer colour casts: a Rogue waits on energy between GCDs, so a delay alone isn't a mistake.
    const worst = cast.flags.reduce((max, f) => Math.max(max, f.severity), FlagSeverity.INFO);
    switch (worst) {
      case FlagSeverity.WARNING: return Status.WARNING;
      case FlagSeverity.NOTICE: return Status.NOTICE;
      default: return Status.NORMAL;
    }
  }

  hits(cast: CastDetails): Status {
    const spellData = Spell.get(cast.spellId);

    if (this.missingTicks(cast, spellData)) {
      return Status.NOTICE;
    }

    return Status.NORMAL;
  }

  dotClip(cast: CastDetails) {
    return cast.clippedPreviousCast ? Status.WARNING : Status.NORMAL;
  }

  dotClipPercent(stats: CastStats): Status {
    return this.threshold('clippedDotPercent', stats.clipStats.clippedPercent);
  }

  downtime(statName: string, dotDowntime: number|undefined): Status {
    return this.threshold(statName, dotDowntime);
  }

  missingTicks(cast: CastDetails, spellData: ISpellData) {
    if (cast.maxInstances === 0) {
      return false;
    }

    const hitPercent = cast.hits / cast.maxInstances;
    return spellData.damageType === DamageType.DOT &&
      !cast.failed &&
      cast.hits < cast.maxInstances &&
      (!cast.truncated || hitPercent < 0.5);
  }

  threshold(statName: string, value: number|undefined): Status {
    value = value || 0;

    if (this.aboveThreshold(statName, value, Status.WARNING)) {
      return Status.WARNING;
    }

    if (this.aboveThreshold(statName, value, Status.NOTICE)) {
      return Status.NOTICE;
    }

    return Status.NORMAL;
  }

  private aboveThreshold(statName: string, value: number|undefined, level: Status) {
    return value !== undefined && value > StatEvaluator.thresholds[statName].levels[level];
  }
}

interface IStatThresholds {
  [statName: string]: IStatThresholdValues;
}

interface IStatThresholdValues {
  levels: IStatThresholdLevels,
  castProperty?: string;
  damageTypes?: DamageType[];
}

interface IStatThresholdLevels {
  [level: number]: number;
}
