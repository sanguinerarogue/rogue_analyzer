import { SpellId } from 'src/app/logs/models/spell-id.enum';
import { ISpellData, Spell } from 'src/app/logs/models/spell-data';
import { CastStats } from 'src/app/report/models/cast-stats';
import { PlayerAnalysis } from 'src/app/report/models/player-analysis';

/**
 * Summarize performance for a single spell over an encounter
 */
export class SpellStats extends CastStats {
  spellId: SpellId;
  spellData: ISpellData;

  constructor(analysis: PlayerAnalysis, spellId: SpellId, targetId?: number) {
    super(analysis, targetId);

    this.spellId = spellId;
    this.spellData = Spell.baseData(spellId);
    this.targetId = targetId;
  }

  protected override createTargetStats(targetId: number): SpellStats {
    return new SpellStats(this.analysis, this.spellId, targetId);
  }
}
