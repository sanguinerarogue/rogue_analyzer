import { SpellId } from 'src/app/logs/models/spell-id.enum';
import { TimelineSummary } from 'src/app/report/summary/timeline.summary';
import { BaseSummary } from 'src/app/report/summary/base.summary';

// The Shadow Priest per-spell tabs were removed in M2. The cast list (M4) is the one tab: every cast in order.
export enum Tab {
  Timeline = 0
}

export const TabDefinitions: ITabDefinition[] = [
  // Tab.Timeline
  {
    label: 'Cast list',
    spellId: SpellId.NONE,
    summaryType: TimelineSummary
  }
];

export interface ITabDefinition {
  label: string;
  spellId: SpellId;
  icon?: string;
  summaryType: Constructor<BaseSummary>;
}
