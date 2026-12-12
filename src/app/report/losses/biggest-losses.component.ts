import { ChangeDetectionStrategy, Component, Input } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { duration } from 'src/app/report/models/stat-utils';
import { IBiggestLosses, ILossGroup, LOSS_RULES } from 'src/app/report/losses/biggest-losses';

/** M6: the casts that differ from the sim, ranked by estimated damage lost; the top fixes first. */
@Component({
  selector: 'biggest-losses',
  standalone: true,
  imports: [NgTemplateOutlet],
  templateUrl: './biggest-losses.component.html',
  styleUrls: ['./biggest-losses.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class BiggestLossesComponent {
  @Input() losses!: IBiggestLosses;
  @Input() encounterStart = 0;

  showAll = false;
  showUncosted = false;

  get top(): ILossGroup[] {
    return this.losses.groups.slice(0, LOSS_RULES.topFixes);
  }

  get rest(): ILossGroup[] {
    return this.losses.groups.slice(LOSS_RULES.topFixes);
  }

  get uncostedCount() {
    return this.losses.uncosted.reduce((a, u) => a + u.count, 0);
  }

  amount(value: number) {
    return Math.round(value).toLocaleString('en-US');
  }

  share(value: number) {
    const total = this.losses.playerDamage;
    return total ? `${(100 * value / total).toFixed(1)}%` : undefined;
  }

  times(group: ILossGroup) {
    return group.times.map((t) => duration(t - this.encounterStart, 'M:ss')).join(', ');
  }
}
