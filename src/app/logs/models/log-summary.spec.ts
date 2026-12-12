import { IEncountersResponse } from 'src/app/logs/interfaces';
import { LogSummary } from 'src/app/logs/models/log-summary';

const response: IEncountersResponse = {
  title: 'Test', owner: 'owner',
  fights: [
    { id: 1, name: 'Trash', start_time: 0, end_time: 60000, durationSeconds: 60, boss: 0, originalBoss: 0 },
    { id: 14, name: 'Elder Tangleclaw', start_time: 100000, end_time: 318000, durationSeconds: 218, boss: 999, originalBoss: 0, kill: true },
  ],
  friendlies: [
    { id: 13, name: 'Stabby', type: 'Rogue', icon: 'Rogue-Combat', fights: [{ id: 1 }, { id: 14 }] },
    { id: 14, name: 'Benched', type: 'Rogue', icon: 'Rogue', fights: [{ id: 1 }] },
    { id: 15, name: 'Shadowy', type: 'Priest', icon: 'Priest-Shadow', fights: [{ id: 14 }] },
  ],
  friendlyPets: [],
  enemies: [{ id: 50, name: 'Elder Tangleclaw', type: 'Boss', icon: 'Boss', fights: [{ id: 14 }] }],
  enemyPets: [],
};

describe('LogSummary', () => {
  it('lists Rogues who were in a boss fight', () => {
    const log = new LogSummary('bK27aDF8g3dm1M6z', response);
    expect(log.rogues.map((r) => r.name)).toEqual(['Stabby']);
    expect(log.encounters.map((e) => e.id)).toEqual([14]);
    expect(log.url).toBe('https://forever.warcraftlogs.com/reports/bK27aDF8g3dm1M6z');
  });
});
