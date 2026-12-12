import { BaseFields } from 'src/app/report/summary/fields/base.fields';
import { CastStats } from 'src/app/report/models/cast-stats';

export class EncounterFields extends BaseFields {
  fields(stats: CastStats) {
    return [
      this.field({ label: 'GCD Usage', value: this.gcdUsage(stats) })
    ];
  }
}
