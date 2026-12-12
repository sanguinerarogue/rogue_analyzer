import { GCD_SECONDS } from 'src/app/logs/models/spell-data';
import { PlayerAnalysis } from 'src/app/report/models/player-analysis';

/**
 * Total GCDs available in the encounter. A Rogue's GCD is a fixed 1 second (no haste shortens it),
 * so this is the fight length in GCDs.
 */
export class GcdAnalyzer {
  constructor(private analysis: PlayerAnalysis) {}

  public get totalGcds(): number {
    return Math.floor((this.analysis.encounter.end - this.analysis.encounter.start) / 1000 / GCD_SECONDS);
  }
}
