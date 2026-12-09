/**
 * Pont local avec le client League of Legends (LCU).
 *
 * READ-ONLY : uniquement des GET sur l'API locale du client. Aucune action de
 * pick/ban n'est automatisée, aucune lecture mémoire, aucune injection.
 * Le mot de passe du lockfile ne quitte jamais ce process.
 */
import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { parseRankedStats } from './rank.mjs';

const execFileAsync = promisify(execFile);

/** Version du client selon les deux formes de réponse LCU (chaîne ou objet state). */
export function extractVersion(data) {
  if (typeof data === 'string') return data.trim() || null;
  if (data && typeof data === 'object') {
    const value = data.currentVersion || data.version || data.gameVersion || null;
    return typeof value === 'string' && value.trim() ? value.trim() : null;
  }
  return null;
}

const DEFAULT_CANDIDATES = [
  'C:\\Riot Games\\League of Legends\\lockfile',
  'C:\\Program Files\\Riot Games\\League of Legends\\lockfile',
  'C:\\Program Files (x86)\\Riot Games\\League of Legends\\lockfile',
  'D:\\Riot Games\\League of Legends\\lockfile',
  'E:\\Riot Games\\League of Legends\\lockfile',
  '/Applications/League of Legends.app/Contents/LoL/lockfile',
];

function tryReadLockfile(file) {
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size > 4096) return null;
    const content = fs.readFileSync(file, 'utf8').trim();
    const parts = content.split(':');
    if (parts.length < 5) return null;
    const port = Number(parts[parts.length - 3]);
    const password = parts[parts.length - 2];
    const protocol = parts[parts.length - 1].startsWith('http') ? parts[parts.length - 1] : 'https';
    if (!Number.isInteger(port) || port <= 0 || port > 65535 || !password) return null;
    return { file, port, password, protocol };
  } catch {
    return null;
  }
}

/** Cherche le lockfile : argument, variable d'env, emplacements usuels, puis process. */
export async function discoverLockfile(explicit) {
  // Explicit/config first, then the live client process, then fixed drives.
  // The process-derived path is preferred over writable fixed candidates so a
  // planted early lockfile cannot silently redirect the authenticated bridge.
  for (const file of [explicit, process.env.LEAGUE_LOCKFILE].filter(Boolean)) {
    const conn = tryReadLockfile(file);
    if (conn) return conn;
  }

  if (process.platform === 'win32') {
    try {
      const { stdout } = await execFileAsync('powershell.exe', [
        '-NoProfile', '-NonInteractive', '-Command',
        '(Get-Process LeagueClientUx -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Path)',
      ], { timeout: 3000, windowsHide: true });
      const exe = stdout.trim().split(/\r?\n/)[0];
      if (exe) {
        const conn = tryReadLockfile(path.join(path.dirname(exe), 'lockfile'));
        if (conn) return conn;
      }
    } catch {
      // client fermé ou PowerShell indisponible : on continue sans LCU
    }
  }

  for (const file of DEFAULT_CANDIDATES) {
    const conn = tryReadLockfile(file);
    if (conn) return conn;
  }
  return null;
}

export class LcuClient {
  constructor({ lockfile } = {}) {
    this.explicitLockfile = lockfile || null;
    this.conn = null;
    this._lastDiscovery = 0;
    this._discovering = null;
    this._summoner = { at: 0, value: null };
    this._owned = { at: 0, value: null };
    this._rank = { at: 0, value: null };
    this._version = { at: 0, value: null };
    this.lastError = null;
  }

  async ensureConnection(force = false) {
    if (this.conn && !force) return this.conn;
    const now = Date.now();
    if (!force && this.conn === null && now - this._lastDiscovery < 5000) {
      return null; // évite de relancer PowerShell à chaque poll
    }
    if (this._discovering) return this._discovering;
    this._lastDiscovery = now;
    this._discovering = discoverLockfile(this.explicitLockfile)
      .then((conn) => {
        this.conn = conn;
        if (!conn) this.lastError = 'Client League of Legends introuvable (lockfile absent).';
        return conn;
      })
      .finally(() => { this._discovering = null; });
    return this._discovering;
  }

  invalidateConnection() {
    this.conn = null;
    this._lastDiscovery = 0;
    this._summoner = { at: 0, value: null };
    this._owned = { at: 0, value: null };
    this._rank = { at: 0, value: null };
    this._version = { at: 0, value: null };
  }

  /** Requête GET brute vers le LCU. Renvoie { status, headers, body }. */
  async raw(route, { timeout = 4000, retry = true } = {}) {
    const conn = await this.ensureConnection();
    if (!conn) throw new Error(this.lastError || 'LCU indisponible');

    const payload = await new Promise((resolve, reject) => {
      const req = https.request({
        host: '127.0.0.1',
        port: conn.port,
        path: route,
        method: 'GET',
        headers: {
          authorization: 'Basic ' + Buffer.from(`riot:${conn.password}`).toString('base64'),
          accept: 'application/json, image/*',
        },
        rejectUnauthorized: false,
        timeout,
      }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
      });
      req.on('timeout', () => req.destroy(new Error('LCU timeout')));
      req.on('error', reject);
      req.end();
    });

    if ((payload.status === 401 || payload.status === 403) && retry) {
      // Le client a probablement redémarré : nouveau lockfile, nouveau mot de passe.
      this.invalidateConnection();
      await this.ensureConnection(true);
      return this.raw(route, { timeout, retry: false });
    }
    return payload;
  }

  async json(route, opts) {
    const res = await this.raw(route, opts);
    if (res.status === 404) return { status: 404, data: null };
    let data = null;
    try { data = JSON.parse(res.body.toString('utf8')); } catch { /* réponse vide */ }
    return { status: res.status, data };
  }

  async getSummoner(force = false) {
    if (!force && Date.now() - this._summoner.at < 30_000) return this._summoner.value;
    try {
      const { status, data } = await this.json('/lol-summoner/v1/current-summoner');
      if (status === 200 && data) {
        this._summoner = {
          at: Date.now(),
          value: {
            gameName: data.gameName || data.displayName || 'Invité',
            tagLine: data.tagLine || '',
            level: data.summonerLevel || 0,
            profileIconId: data.profileIconId || 0,
            puuid: data.puuid || '',
          },
        };
        return this._summoner.value;
      }
    } catch (err) {
      this.lastError = err.message;
    }
    return this._summoner.value;
  }

  /** Session de champ select, ou null si le joueur n'est pas en draft. */
  async getChampSelect() {
    const { status, data } = await this.json('/lol-champ-select/v1/session');
    if (status === 404 || !data) return null;
    if (status !== 200) throw new Error(`champ-select HTTP ${status}`);
    return data;
  }

  async getGameflowPhase() {
    try {
      const { status, data } = await this.json('/lol-gameflow/v1/gameflow-phase');
      return status === 200 ? data : null;
    } catch {
      return null;
    }
  }

  /** Champions possédés + rotation gratuite : Set<number>, ou null si indisponible. */
  async getOwnedChampions() {
    if (Date.now() - this._owned.at < 300_000) return this._owned.value;
    try {
      const { status, data } = await this.json('/lol-champions/v1/owned-champions-minimal');
      if (status === 200 && Array.isArray(data)) {
        const set = new Set();
        for (const c of data) {
          if (c.ownership?.owned || c.freeToPlay) set.add(c.id);
        }
        this._owned = { at: Date.now(), value: set };
        return set;
      }
    } catch (err) {
      this.lastError = err.message;
    }
    return this._owned.value;
  }

  /** Rang solo/duo du joueur, ou null si non classé / indisponible. */
  async getRank(force = false) {
    const rankTtl = this._rank.value ? 300_000 : 60_000;
    if (!force && Date.now() - this._rank.at < rankTtl) return this._rank.value;
    const summoner = await this.getSummoner();
    const routes = [];
    if (summoner?.puuid) {
      routes.push(`/lol-ranked/v1/ranked-stats/${encodeURIComponent(summoner.puuid)}`);
    }
    routes.push('/lol-ranked/v1/current-ranked-stats');

    let rank = null;
    for (const route of routes) {
      try {
        const { status, data } = await this.json(route);
        if (status === 200) {
          rank = parseRankedStats(data);
          if (rank) break;
        }
      } catch (err) {
        this.lastError = err.message;
      }
    }
    this._rank = { at: Date.now(), value: rank };
    return rank;
  }

  /** Version du client LoL, ou null s'il est fermé / endpoint indisponible. */
  async getGameVersion(force = false) {
    if (!force && Date.now() - this._version.at < 300_000) return this._version.value;
    const routes = [
      '/lol-patch/v1/game-version',
      '/lol-patch/v1/products/league-of-legends/state',
    ];
    let version = null;
    for (const route of routes) {
      try {
        const { status, data } = await this.json(route);
        if (status === 200) {
          version = extractVersion(data);
          if (version) break;
        }
      } catch (err) {
        this.lastError = err.message;
      }
    }
    this._version = { at: Date.now(), value: version };
    return version;
  }

  async getChampionIcon(id) {
    const res = await this.raw(`/lol-game-data/assets/v1/champion-icons/${id}.png`);
    if (res.status !== 200 || !res.body?.length) return null;
    return { body: res.body, type: res.headers['content-type'] || 'image/png' };
  }

  async getProfileIcon(id) {
    const res = await this.raw(`/lol-game-data/assets/v1/profile-icons/${id}.jpg`);
    if (res.status !== 200 || !res.body?.length) return null;
    return { body: res.body, type: res.headers['content-type'] || 'image/jpeg' };
  }
}
