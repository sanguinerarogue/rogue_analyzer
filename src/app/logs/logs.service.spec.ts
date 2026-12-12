import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';

import { LogsService } from 'src/app/logs/logs.service';
import { LogSummary } from 'src/app/logs/models/log-summary';
import { IFightData } from 'src/app/logs/models/fight-data';

const API = 'https://forever.warcraftlogs.com/v1';
const LOG_ID = 'bK27aDF8g3dm1M6z';

describe('LogsService', () => {
  let service: LogsService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(LogsService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('parses Forever report links', () => {
    expect(service.extractLogId(`https://forever.warcraftlogs.com/reports/${LOG_ID}#fight=14`)).toBe(LOG_ID);
    expect(service.extractLogId(LOG_ID)).toBe(LOG_ID);
    expect(service.extractLogId('nope')).toBeNull();
  });

  it('fetches every event list for a Rogue by player id, following pages', async () => {
    const log = new LogSummary(LOG_ID, {
      title: 't', owner: 'o', friendlyPets: [], enemies: [], enemyPets: [],
      fights: [{ id: 14, name: 'Elder Tangleclaw', start_time: 1000, end_time: 219000, durationSeconds: 218, boss: 1, originalBoss: 0 }],
      friendlies: [{ id: 13, name: 'Stabby', type: 'Rogue', icon: 'Rogue-Combat', fights: [{ id: 14 }] }],
    });

    let result: IFightData | undefined;
    service.getFightData(log, log.rogues[0], 14).subscribe((d) => result = d);

    const byView = (view: string) => (r: { url: string }) => r.url === `${API}/report/events/${view}/${LOG_ID}`;

    // combatantinfo and energize both use the summary view; tell them apart by filter
    const summaries = http.match(byView('summary') as any);
    expect(summaries.length).toBe(2);
    const combatantReq = summaries.find((r) => r.request.params.get('filter')!.includes('combatantinfo'))!;
    const energizeReq = summaries.find((r) => r.request.params.get('filter')!.includes('energize'))!;
    expect(energizeReq.request.params.get('filter')).toContain('target.id = 13');
    expect(combatantReq.request.params.get('api_key')).toBe('e4352951d03e9da9a1f6d89de81e130a');
    combatantReq.flush({ events: [{ type: 'combatantinfo', talents: [{ id: 0 }, { id: 41 }, { id: 20 }], gear: [], auras: [] }] });
    energizeReq.flush({ events: [{ type: 'energize', resourceChangeType: 3, resourceChange: 20, targetID: 13, ability: { guid: 5171, name: 'x' } }] });

    const castReq = http.expectOne(byView('casts') as any);
    expect(castReq.request.params.get('sourceid')).toBe('13');
    expect(castReq.request.params.get('start')).toBe('1000');
    castReq.flush({ events: [{ type: 'cast', timestamp: 2000 }], nextPageTimestamp: 5000 });

    const castPage2 = http.expectOne(byView('casts') as any);
    expect(castPage2.request.params.get('start')).toBe('5000');

    http.expectOne(byView('damage-done') as any).flush({ events: [] });
    const buffReq = http.expectOne(byView('buffs') as any);
    expect(buffReq.request.params.get('filter')).toBe('target.id = 13');
    buffReq.flush({ events: [] });
    const debuffReq = http.expectOne(byView('debuffs') as any);
    expect(debuffReq.request.params.get('hostility')).toBe('1');
    expect(debuffReq.request.params.get('filter')).toBe('source.id = 13');
    debuffReq.flush({ events: [] });
    http.expectOne(byView('deaths') as any).flush({ events: [{ targetID: 50, targetInstance: 0, timestamp: 219000 }] });

    castPage2.flush({ events: [{ type: 'cast', timestamp: 6000 }] });
    await new Promise((r) => setTimeout(r, 100));

    expect(result).toBeDefined();
    expect(result!.casts.length).toBe(2);
    expect(result!.energize.length).toBe(1);
    expect(result!.combatant?.talents?.length).toBe(3);
    expect(result!.deaths['50:0']).toBe(219000);
    expect(result!.truncated).toBe(false);
  });
});
