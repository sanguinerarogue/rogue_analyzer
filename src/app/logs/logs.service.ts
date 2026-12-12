import { Injectable } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { combineLatest, Observable, of, throwError } from 'rxjs';
import { catchError, delay, map, switchMap } from 'rxjs/operators';

import { Actor } from 'src/app/logs/models/actor';
import { Buff } from 'src/app/logs/models/buff-data';
import { CombatantInfo } from 'src/app/logs/models/combatant-info';
import { EncounterSummary } from 'src/app/logs/models/encounter-summary';
import { LogSummary } from 'src/app/logs/models/log-summary';
import { Spell } from 'src/app/logs/models/spell-data';
import { ICombatantData } from 'src/app/logs/interfaces';
import { IFightData, IResourceSeries } from 'src/app/logs/models/fight-data';
import { PlayerAnalysis } from 'src/app/report/models/player-analysis';

import * as wcl from 'src/app/logs/interfaces';

@Injectable({ providedIn: 'root' })
export class LogsService {
  private static API_KEY = 'e4352951d03e9da9a1f6d89de81e130a';
  private static API_URL = 'https://forever.warcraftlogs.com/v1';
  private static MAX_FIGHT_DATA_REQUESTS = 30;

  private summaryCache: { [id: string]: LogSummary} = {};
  private playerCache: { [id: string]: any} = {};
  private fightDataCache: { [id: string]: IFightData } = {};

  constructor(private http: HttpClient) {}

  /**
   * Fetch all data to create an analysis for a given player in a given encounter, in a given log
   * @param {string} logId
   * @param {string} playerId
   * @param {number} encounterId
   * @return {PlayerAnalysis}
   */
  createAnalysis(logId: string, playerId: string, encounterId: number) {
    let log: LogSummary;

    return this.getSummary(logId).pipe(
      switchMap((summary: LogSummary) => {
        log = summary;
        const actor = log.getActorByRouteId(playerId);
        if (!actor) {
          return throwError(() => `Player ${playerId} not found in report ${logId}`);
        }
        return this.getFightData(log, actor, encounterId);
      }),
      map((data: IFightData) =>
        new PlayerAnalysis(log, encounterId, playerId, new CombatantInfo(data.combatant), LogsService.encounterEvents(data), data))
    );
  }

  /**
   * Narrow the fight data down to what the analysis tracks: the player's casts, and auras in the buff table (buffs on
   * the player, debuffs the player put on enemies). Casts of spells the Rogue table doesn't know are kept as
   * "unresolved" (listed, never judged).
   */
  static encounterEvents(data: IFightData): IEncounterEvents {
    const casts = data.casts.filter((e) => (e.type === 'cast' || e.type === 'begincast') && e.ability.guid > 0 &&
      (e.sourceID === undefined || e.sourceID === data.playerId));
    for (const e of casts) {
      if (!Spell.dataBySpellId.hasOwnProperty(e.ability.guid)) {
        Spell.registerUnresolved(e.ability.guid, e.ability.name);
      }
    }
    return {
      casts,
      damage: data.damage.filter((e) => e.type === 'damage'),
      buffs: data.buffs.filter((e) => Buff.isTracked(e.ability.guid) && !Buff.isDebuff(e.ability.guid)),
      debuffs: data.enemyDebuffs.filter((e) => Buff.isTracked(e.ability.guid)),
      deaths: data.deaths
    };
  }

  /**
   * Extract WCL report ID from a string,
   * expected to either be the ID (validated against regex...)
   * OR to be a WCL URL that can be parsed to find the ID
   * @param {string} value
   * @returns {string|null} report ID
   */
  extractLogId(value: string|null): string | null {
    let id: string | null = value || '';

    if (id.startsWith('http')) {
      const match = id.match(/warcraftlogs\.com\/reports\/((?:a\:)?[A-Za-z0-9]{16})/m);
      id = (match && match[1]) || null;
    } else if (!/^(?:a\:)?[A-Za-z0-9]{16}$/.test(id)) {
      id = null;
    }

    return id;
  }

  /**
   * Fetch summary data for a report
   * @param id Report ID
   * @returns {Observable<LogSummary>}
   */
  getSummary(id: string): Observable<LogSummary> {
    if (this.summaryCache.hasOwnProperty(id)) {
      return of(this.summaryCache[id]);
    }

    const url = this.apiUrl(`report/fights/${id}`);
    return this.http.get<wcl.IEncountersResponse>(url, { params: this.makeParams() }).pipe(
      map((response) => {
        const summary = new LogSummary(id, response);
        this.summaryCache[id] = summary;
        return summary;
      }),
      catchError((response: HttpErrorResponse) => {
        return throwError(`Error fetching log: ${response.error.error}`);
      }),
    );
  }

  /**
   * Fetch the combatantinfo event (talents, gear, stats) for a player in an encounter
   * @param log
   * @param player
   * @param encounterId
   */
  getPlayerInfo(log: LogSummary, player: Actor, encounterId: number): Observable<CombatantInfo> {
    const cacheId = `${log.id}:${encounterId}:${player.id}`;
    if (this.playerCache.hasOwnProperty(cacheId)) {
      return of(new CombatantInfo(this.playerCache[cacheId]));
    }

    const encounter = log.getEncounter(encounterId) as EncounterSummary;
    const params = this.makeParams(encounter, {
      sourceid: player.id,
      filter: 'type="combatantinfo"'
    });

    const url = this.apiUrl(`report/events/summary/${log.id}`);
    return this.http.get<{ events: ICombatantData[]}>(url, { params }).pipe(
      map((response) => {
        const data = response.events.length > 0 ? response.events[0] : undefined;
        if (data) {
          this.playerCache[cacheId] = data;
        }

        return new CombatantInfo(data);
      }),
      catchError((response: HttpErrorResponse) => {
        return throwError(`Error fetching player info: ${response.error.error}`);
      })
    );
  }

  /**
   * M1: fetch everything the Rogue analysis needs for one player in one fight, unfiltered by any
   * spell table: casts, damage, buffs on the player, debuffs the player put on enemies, energy and
   * combo point gains, enemy deaths, and the combatantinfo event (talents, gear, stats).
   * Players are matched by id, so anonymous reports work too.
   */
  getFightData(log: LogSummary, actor: Actor, encounterId: number): Observable<IFightData> {
    const encounter = log.getEncounter(encounterId);
    if (!encounter) {
      return throwError(() => `Fight ${encounterId} not found in report ${log.id}`);
    }

    const cacheId = `${log.id}:${encounterId}:${actor.id}`;
    if (this.fightDataCache.hasOwnProperty(cacheId)) {
      return of(this.fightDataCache[cacheId]);
    }

    const id = actor.id;
    const fetch = <T extends wcl.IEventData>(type: string, extra: any) =>
      this.requestAllEvents<T>(log.id, type, this.makeParams(encounter, extra));

    return combineLatest([
      this.getPlayerInfo(log, actor, encounterId).pipe(map(() => this.playerCache[`${log.id}:${encounterId}:${id}`] as ICombatantData | undefined)),
      fetch<wcl.ICastData>('casts', { sourceid: id }),
      fetch<wcl.IDamageData>('damage-done', { sourceid: id }),
      // Forever's v1 API ignores source.id / target.id filters (checked on the test log), so:
      // buffs view + sourceid = auras ON the player; enemy debuffs are filtered by source here;
      // energy and combo point gains are "resourcechange" events in the summary view.
      fetch<wcl.IBuffData>('buffs', { sourceid: id }),
      fetch<wcl.IDebuffData>('debuffs', { hostility: 1 }),
      fetch<wcl.IEnergizeData>('summary', { sourceid: id, filter: 'type = "resourcechange"' }),
      fetch<wcl.IDeathData>('deaths', { hostility: 1 }),
      this.getResourceSeries(log.id, encounter, id),
      fetch<wcl.IInterruptData>('summary', { sourceid: id, filter: 'type = "interrupt"' })
        .pipe(catchError(() => of({ events: [] as wcl.IInterruptData[], truncated: false }))),
    ]).pipe(
      map(([combatant, casts, damage, buffs, enemyDebuffs, energize, deaths, resourceSeries, interrupts]) => {
        const data: IFightData = {
          logId: log.id,
          encounterId,
          playerId: id,
          start: encounter.start,
          end: encounter.end,
          combatant,
          casts: casts.events,
          damage: damage.events,
          buffs: buffs.events.filter((e) => e.targetID === id),
          enemyDebuffs: enemyDebuffs.events.filter((e) => e.sourceID === id),
          energize: energize.events.filter((e) => (e.type === 'resourcechange' || e.type === 'energize') && e.targetID === id),
          deaths: deaths.events.reduce((lookup, death) => {
            lookup[`${death.targetID}:${death.targetInstance}`] = death.timestamp;
            return lookup;
          }, {} as IDeathLookup),
          resourceSeries,
          interrupts: interrupts.events.filter((e) => e.type === 'interrupt' && e.sourceID === id),
          truncated: [casts, damage, buffs, enemyDebuffs, energize, deaths].some((r) => r.truncated),
        };

        this.fightDataCache[cacheId] = data;
        return data;
      }),
      catchError((err: HttpErrorResponse | string) => {
        const message = typeof err === 'string' ? err : (err.error?.error || err.message);
        return throwError(() => `Error fetching fight data: ${message}`);
      })
    );
  }

  /**
   * Energy and combo point levels over the fight from the resources table. The event views only
   * carry combo point gains; this table has the level itself. A failure here doesn't fail the fight:
   * the scorecard shows "can't judge" for what needs it.
   */
  getResourceSeries(logId: string, encounter: EncounterSummary, playerId: number): Observable<IResourceSeries | undefined> {
    const url = this.apiUrl(`report/tables/resources/${logId}`);
    const series = (abilityid: number) =>
      this.http.get<wcl.IResourcesTableResponse>(url, { params: this.makeParams(encounter, { sourceid: playerId, abilityid }) }).pipe(
        map((response) => (response.series || []).find((s) => s.id === playerId)?.data || [])
      );

    // abilityid = 100 + WCL resource type
    return combineLatest([
      series(100 + wcl.ResourceType.ENERGY),
      series(100 + wcl.ResourceType.COMBO_POINTS),
    ]).pipe(
      map(([energy, comboPoints]) => (energy.length || comboPoints.length) ? { energy, comboPoints } : undefined),
      catchError(() => of(undefined))
    );
  }

  private apiUrl(path: string) {
    return `${LogsService.API_URL}/${path}`;
  }

  private makeParams(encounter?: EncounterSummary, extra: any = {}) {
    const params: {[key: string]: string|number|boolean} = { api_key: LogsService.API_KEY };

    if (encounter) {
      params['start'] = encounter.start;
      params['end'] = encounter.end;
    }

    return Object.assign(params, extra);
  }

  /**
   * Fetch every page of an event view, up to MAX_FIGHT_DATA_REQUESTS pages.
   * `truncated` is true if pages were left unfetched.
   */
  private requestAllEvents<T extends wcl.IEventData>(
    id: string,
    type: string,
    params: any,
    events: T[] = [],
    depth = 1): Observable<{ events: T[], truncated: boolean }>
  {
    const url = `${LogsService.API_URL}/report/events/${type}/${id}`;

    return this.http.get<wcl.IEventsResponse>(url, { params }).pipe(
      switchMap((response) => {
        const all = events.concat(response.events as T[]);
        const more = !!response.nextPageTimestamp && response.nextPageTimestamp < params.end;

        if (more && depth < LogsService.MAX_FIGHT_DATA_REQUESTS) {
          const next = Object.assign({}, params, { start: response.nextPageTimestamp });
          return this.requestAllEvents<T>(id, type, next, all, depth + 1).pipe(delay(50));
        }

        return of({ events: all, truncated: more });
      })
    );
  }
}

// key = <targetID>.<targetInstance>
export interface IDeathLookup {
  [key: string]: number;
}

export interface IEncounterEvents {
  /** Tracked buffs on the player */
  buffs: wcl.IBuffData[];
  /** Tracked debuffs the player put on enemies */
  debuffs: wcl.IDebuffData[];
  casts: wcl.ICastData[];
  damage: wcl.IDamageData[];
  deaths: IDeathLookup;
}
