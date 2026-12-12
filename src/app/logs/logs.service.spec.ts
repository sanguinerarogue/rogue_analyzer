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
    expect(summaries.length).toBe(3);
    const combatantReq = summaries.find((r) => r.request.params.get('filter')!.includes('combatantinfo'))!;
    const energizeReq = summaries.find((r) => r.request.params.get('filter')!.includes('resourcechange'))!;
    expect(energizeReq.request.params.get('sourceid')).toBe('13');
    expect(combatantReq.request.params.get('api_key')).toBe('e4352951d03e9da9a1f6d89de81e130a');
    combatantReq.flush({ events: [{ type: 'combatantinfo', talents: [{ id: 0 }, { id: 41 }, { id: 20 }], gear: [], auras: [] }] });
    const interruptReq = summaries.find((r) => r.request.params.get('filter')!.includes('interrupt'))!;
    interruptReq.flush({ events: [
      { type: 'interrupt', timestamp: 3000, sourceID: 13, ability: { guid: 1769, name: 'Kick' }, extraAbility: { guid: 9, name: 'Totem Bolt' } },
    ] });
    energizeReq.flush({ events: [
      { type: 'resourcechange', resourceChangeType: 4, resourceChange: 1, targetID: 13, ability: { guid: 11294, name: 'Sinister Strike' } },
      { type: 'cast', targetID: 13, ability: { guid: 1, name: 'not a resource event' } },
    ] });

    const castReq = http.expectOne(byView('casts') as any);
    expect(castReq.request.params.get('sourceid')).toBe('13');
    expect(castReq.request.params.get('start')).toBe('1000');
    castReq.flush({ events: [{ type: 'cast', timestamp: 2000 }], nextPageTimestamp: 5000 });

    const castPage2 = http.expectOne(byView('casts') as any);
    expect(castPage2.request.params.get('start')).toBe('5000');

    http.expectOne(byView('damage-done') as any).flush({ events: [] });
    const buffReq = http.expectOne(byView('buffs') as any);
    expect(buffReq.request.params.get('sourceid')).toBe('13');
    buffReq.flush({ events: [
      { type: 'applybuff', targetID: 13, sourceID: 6, ability: { guid: 1, name: 'Renew' } },
      { type: 'applybuff', targetID: 2, sourceID: 13, ability: { guid: 2, name: 'not on the player' } },
    ] });
    const debuffReq = http.expectOne(byView('debuffs') as any);
    expect(debuffReq.request.params.get('hostility')).toBe('1');
    debuffReq.flush({ events: [
      { type: 'applydebuff', targetID: 50, sourceID: 13, ability: { guid: 3, name: 'Deadly Poison IV' } },
      { type: 'applydebuff', targetID: 50, sourceID: 4, ability: { guid: 4, name: 'someone else' } },
    ] });
    http.expectOne(byView('deaths') as any).flush({ events: [{ targetID: 50, targetInstance: 0, timestamp: 219000 }] });

    // energy (103) and combo point (104) levels from the resources table
    const tables = http.match((r) => r.url === `${API}/report/tables/resources/${LOG_ID}`);
    expect(tables.map((r) => r.request.params.get('abilityid')).sort()).toEqual(['103', '104']);
    for (const t of tables) {
      const cp = t.request.params.get('abilityid') === '104';
      t.flush({ series: [{ id: 13, name: 'Stabby', data: cp ? [[2000, 1]] : [[2000, 100], [3000, 55]] }] });
    }

    castPage2.flush({ events: [{ type: 'cast', timestamp: 6000 }] });
    await new Promise((r) => setTimeout(r, 100));

    expect(result).toBeDefined();
    expect(result!.casts.length).toBe(2);
    expect(result!.energize.length).toBe(1);
    expect(result!.buffs.map((b) => b.ability.name)).toEqual(['Renew']);
    expect(result!.enemyDebuffs.map((b) => b.ability.name)).toEqual(['Deadly Poison IV']);
    expect(result!.combatant?.talents?.length).toBe(3);
    expect(result!.deaths['50:0']).toBe(219000);
    expect(result!.truncated).toBe(false);
    expect(result!.interrupts?.map((e) => e.extraAbility?.name)).toEqual(['Totem Bolt']);
    expect(result!.resourceSeries?.energy).toEqual([[2000, 100], [3000, 55]]);
    expect(result!.resourceSeries?.comboPoints).toEqual([[2000, 1]]);
  });
});
