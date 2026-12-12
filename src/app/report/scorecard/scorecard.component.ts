import { ChangeDetectionStrategy, Component, Input } from '@angular/core';
import { Grade, IScorecard } from 'src/app/report/scorecard/scorecard';

/** M3: the fight scorecard, as colour-coded tiles that wrap to one column on a phone. */
@Component({
  selector: 'scorecard',
  standalone: true,
  templateUrl: './scorecard.component.html',
  styleUrls: ['./scorecard.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ScorecardComponent {
  @Input() scorecard!: IScorecard;
  @Input() targetName?: string;

  readonly gradeLabel: Record<Grade, string> = {
    [Grade.GOOD]: 'Good',
    [Grade.OKAY]: 'Okay',
    [Grade.POOR]: 'Poor',
    [Grade.INFO]: '',
    [Grade.CANT_JUDGE]: "Can't judge",
  };
}
