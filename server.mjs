#!/usr/bin/env node
/**
 * lol-drafter — serveur local.
 *
 * - lit la champ select via le LCU (read-only)
 * - calcule les recommandations avec data/meta.json
 * - sert l'interface web sur http://127.0.0.1:4711
 */
import http from 'node:http';
import crypto from 'node:crypto';
import os from 'node:os';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LcuClient } from './src/lcu.mjs';
import { createEngine, ROLE_LABELS } from './src/engine.mjs';
import { buildDemoSession, DEMO_RANK, DEMO_SUMMONER } from './src/demo.mjs';
import { inferEnemyRoles } from './src/enemyRoles.mjs';
import { BRACKET_LABELS, bracketForRank, fullRank, shortRank } from './src/rank.mjs';
import { isNewerVersion, patchCheck } from './src/version.mjs';
import { collectBans } from './src/sessionBans.mjs';
import { orderByRoleSlots } from './src/teamOrder.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, 'public');
const DATA_FILE = path.join(ROOT, 'data', 'meta.json');
const RANK_MATCHUP_DIR = path.join(ROOT, 'data', 'rank-matchups');

const args = parseArgs(process.argv.slice(2));
const PORT = Number(args.port || process.env.PORT || 4711);
const HOST = args.host || '127.0.0.1';
const APP_VERSION = process.env.DRAFTPICK_VERSION || JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
const RELEASES_URL = 'https://github.com/Luriot/draftpick/releases/latest';
const API_TOKEN = process.env.DRAFTPICK_TOKEN || null;
const HANDSHAKE_FILE = process.env.DRAFTPICK_HANDSHAKE || null;

let data = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
if (!Array.isArray(data.champions) || data.champions.length === 0) {
  console.error('data/meta.json invalide : aucun champion. Lancez npm run build-data.');
  process.exit(1);
}
let byId = new Map(data.champions.map((c) => [c.id, c]));
const lcu = new LcuClient({ lockfile: args.lockfile });
const forcedBracket = normalizeBracket(args.tier);
const tierContexts = new Map();
const rankMatchupPacks = new Map();
const rankMatchupRuns = new Map();
const ROLES = new Set(['top', 'jungle', 'middle', 'bottom', 'support']);
let lastInChampSelect = false;
let dataRefresh = { status: 'idle', startedAt: null, finishedAt: null, error: null };
let latestPatch = { at: 0, value: null, pending: null };
let appUpdate = { at: 0, value: null, pending: null };
void refreshLatestPatch();
void checkAppUpdate();
// Sans ces timers, une release publiée (ou un nouveau patch) après le démarrage
// ne serait jamais vu : les TTL seuls ne relancent aucun fetch.
setInterval(() => { void checkAppUpdate(true); }, 3600_000).unref();
setInterval(() => { void refreshLatestPatch(true); }, 6 * 3600_000).unref();

function normalizeBracket(value) {
  if (!value) return null;
  const key = String(value).toLowerCase();
  return data.brackets?.[key] ? key : null;
}

/** Vue de données pour un palier : lanes du palier + pack de matchups du palier si dispo. */
function tierContext(bracket) {
  const key = data.brackets?.[bracket]
    ? bracket
    : (data.defaultBracket && data.brackets?.[data.defaultBracket] ? data.defaultBracket : 'emerald_plus');
  if (tierContexts.has(key)) return tierContexts.get(key);
  const champions = data.champions.map((champion) => ({
    ...champion,
    lanes: champion.lanesByTier?.[key] || champion.lanes,
  }));
  const bracketAvg = data.brackets?.[key]?.avgWr ?? data.avgWr;
  const laneMeta = Object.fromEntries(Object.entries(data.lanes || {}).map(([lane, info]) => [
    lane,
    { ...info, avgWr: bracketAvg },
  ]));
  const pack = rankMatchupPacks.get(key);
  const packReady = Boolean(pack && pack.patch === data.patch);
  const run = rankMatchupRuns.get(key);
  const matchupStatus = packReady ? 'ready' : run?.status === 'building' ? 'building' : 'fallback';
  const matchupBracket = packReady ? key : (data.matchupBracket || 'emerald_plus');
  const matchupBracketLabel = packReady
    ? (BRACKET_LABELS[key] || key)
    : (BRACKET_LABELS[data.matchupBracket || 'emerald_plus'] || 'Émeraude+');
  const view = {
    ...data,
    champions,
    bracket: key,
    avgWr: bracketAvg,
    lanes: laneMeta,
    matchups: packReady ? pack.matchups : data.matchups,
    matchupBracket,
    matchupBracketLabel,
    matchupStatus,
  };
  const context = {
    bracket: key,
    label: BRACKET_LABELS[key] || key,
    avgWr: bracketAvg,
    byId: new Map(champions.map((champion) => [champion.id, champion])),
    engine: createEngine(view),
    meta: {
      patch: data.patch,
      ddragonVersion: data.ddragonVersion,
      generatedAt: data.generatedAt,
      source: data.source,
      champions: data.champions.length,
      bracket: key,
      bracketLabel: BRACKET_LABELS[key] || key,
      avgWr: bracketAvg,
      matchupBracket,
      matchupBracketLabel,
      matchupStatus,
    },
  };
  tierContexts.set(key, context);
  return context;
}

function rankMatchupPath(bracket) {
  return path.join(RANK_MATCHUP_DIR, `${bracket}.json`);
}

/** Un pack sans aucune entrée (champion → lane → adversaire) est équivalent au baseline. */
function hasMatchupEntries(matchups) {
  for (const lanes of Object.values(matchups || {})) {
    if (!lanes || typeof lanes !== 'object') continue;
    for (const entry of Object.values(lanes)) {
      if (entry && typeof entry === 'object' && Object.keys(entry).length > 0) return true;
    }
  }
  return false;
}

function readRankMatchupPack(bracket) {
  const file = rankMatchupPath(bracket);
  if (!fs.existsSync(file)) return null;
  try {
    const pack = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!pack || pack.schema !== 1 || pack.patch !== data.patch || !hasMatchupEntries(pack.matchups)) return null;
    return pack;
  } catch {
    return null;
  }
}

const MATCHUP_LANES = new Set(['top', 'jungle', 'middle', 'bottom', 'support']);

function mergeRankMatchups(base, pack) {
  // Objet sans prototype : une clé __proto__/constructor d'un pack ne peut pas
  // modifier Object.prototype.
  const merged = Object.create(null);
  for (const [championId, lanes] of Object.entries(base || {})) {
    if (!/^\d+$/.test(championId) || !lanes || typeof lanes !== 'object') continue;
    merged[championId] = Object.create(null);
    for (const [lane, entry] of Object.entries(lanes)) {
      if (!MATCHUP_LANES.has(lane) || !entry || typeof entry !== 'object') continue;
      merged[championId][lane] = { ...entry };
    }
  }
  for (const [championId, lanes] of Object.entries(pack || {})) {
    if (!/^\d+$/.test(championId) || !lanes || typeof lanes !== 'object') continue;
    merged[championId] ||= Object.create(null);
    for (const [lane, entry] of Object.entries(lanes)) {
      if (!MATCHUP_LANES.has(lane) || !entry || typeof entry !== 'object') continue;
      merged[championId][lane] = { ...(merged[championId][lane] || {}), ...entry };
    }
  }
  return merged;
}

function useRankMatchupPack(bracket) {
  const pack = readRankMatchupPack(bracket);
  if (!pack) return false;
  pack.matchups = mergeRankMatchups(data.matchups, pack.matchups);
  rankMatchupPacks.set(bracket, pack);
  rankMatchupRuns.set(bracket, { status: 'ready', startedAt: Date.now(), error: null });
  tierContexts.clear();
  return true;
}

const MATCHUP_RETRY_MS = 60_000;

function failRankMatchup(key, message) {
  const run = rankMatchupRuns.get(key) || { startedAt: Date.now() };
  run.status = 'failed';
  run.error = message;
  run.failedAt = Date.now();
  rankMatchupRuns.set(key, run);
  // Un contexte recaché pendant le build garde 'building' : on l'invalide pour
  // que le prochain poll affiche le fallback et permette une nouvelle tentative.
  tierContexts.delete(key);
  console.warn(`[matchups] pack ${key} indisponible (${message})`);
  return run;
}

function ensureRankMatchups(bracket) {
  const key = data.brackets?.[bracket] ? bracket : 'emerald_plus';
  if (rankMatchupPacks.get(key)?.patch === data.patch) return rankMatchupRuns.get(key);
  const active = rankMatchupRuns.get(key);
  if (active?.status === 'building') return active;
  if (active?.status === 'failed' && Date.now() - (active.failedAt || 0) < MATCHUP_RETRY_MS) return active;
  const fileExists = fs.existsSync(rankMatchupPath(key));
  if (useRankMatchupPack(key)) return rankMatchupRuns.get(key);

  const run = { status: 'building', startedAt: Date.now(), error: null, failedAt: 0 };
  rankMatchupRuns.set(key, run);
  const builder = path.join(ROOT, 'scripts', 'build-matchups.mjs');
  if (!fs.existsSync(builder)) {
    return failRankMatchup(key, 'builder absent');
  }
  const builderArgs = [builder, `--bracket=${key}`];
  if (fileExists) builderArgs.push('--fresh');
  const child = spawn(process.execPath, builderArgs, {
    cwd: ROOT,
    stdio: 'ignore',
    windowsHide: true,
  });
  child.on('error', (error) => {
    failRankMatchup(key, error.message);
  });
  child.on('exit', (code) => {
    if (code === 0 && useRankMatchupPack(key)) {
      const done = rankMatchupRuns.get(key);
      done.status = 'ready';
      done.error = null;
      done.failedAt = 0;
      console.log(`[matchups] pack ${key} prêt`);
    } else {
      failRankMatchup(key, code ? `builder code ${code}` : 'pack invalide');
    }
  });
  return run;
}

function rankPayload(rank, context) {
  return {
    ...(rank || {}),
    short: rank ? shortRank(rank) : 'Non classé',
    full: rank ? fullRank(rank) : 'Non classé',
    bracket: context.bracket,
    bracketLabel: context.label,
  };
}

function normalizeRole(value) {
  const role = String(value || '').toLowerCase();
  return ROLES.has(role) ? role : null;
}

function parseEnemyRoles(value) {
  const overrides = {};
  for (const part of String(value || '').split(',')) {
    const [cellId, role] = part.split(':');
    const id = Number(cellId);
    const normalized = normalizeRole(role);
    if (Number.isInteger(id) && id >= 0 && normalized) overrides[id] = normalized;
  }
  return overrides;
}

async function checkAppUpdate(force = false) {
  if (!force && appUpdate.value && Date.now() - appUpdate.at < 3600_000) return appUpdate.value;
  if (!force && appUpdate.at && Date.now() - appUpdate.at < 120_000) return appUpdate.value;
  if (appUpdate.pending) return appUpdate.pending;
  appUpdate.pending = (async () => {
    try {
      const res = await fetch('https://api.github.com/repos/Luriot/draftpick/releases/latest', {
        headers: {
          'user-agent': 'DraftPick',
          accept: 'application/vnd.github+json',
        },
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const release = await res.json();
      const latest = String(release.tag_name || '').replace(/^v/i, '');
      const assets = Array.isArray(release.assets) ? release.assets : [];
      const installer = assets.find((asset) => /setup\.exe$/i.test(asset.name));
      const checksum = assets.find((asset) => /SHA256SUMS\.txt$/i.test(asset.name));
      appUpdate = {
        at: Date.now(),
        value: latest ? {
          latest,
          url: release.html_url || RELEASES_URL,
          publishedAt: release.published_at || null,
          available: isNewerVersion(latest, APP_VERSION),
          installerUrl: installer?.browser_download_url || null,
          installerName: installer?.name || null,
          checksumUrl: checksum?.browser_download_url || null,
        } : null,
        pending: null,
      };
    } catch {
      appUpdate = { at: Date.now(), value: appUpdate.value, pending: null };
    }
    return appUpdate.value;
  })();
  return appUpdate.pending;
}

function appUpdatePayload() {
  return {
    current: APP_VERSION,
    latest: appUpdate.value?.latest || null,
    available: Boolean(appUpdate.value?.available),
    url: appUpdate.value?.url || RELEASES_URL,
    publishedAt: appUpdate.value?.publishedAt || null,
  };
}

function launchExternal(command, args, { windowsHide = true } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { detached: true, stdio: 'ignore', windowsHide });
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}

async function openReleasePage() {
  const url = appUpdate.value?.url || RELEASES_URL;
  if (!url.startsWith('https://github.com/Luriot/draftpick/releases/')) return false;
  try {
    if (process.platform === 'win32') {
      // No cmd /c: the release URL is data, not part of a shell command line.
      await launchExternal('rundll32.exe', ['url.dll,FileProtocolHandler', url]);
    } else if (process.platform === 'darwin') {
      await launchExternal('open', [url]);
    } else {
      await launchExternal('xdg-open', [url]);
    }
    return true;
  } catch (error) {
    console.warn('[release]', error.message);
    return false;
  }
}

function trustedReleaseUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:'
      && url.hostname === 'github.com'
      && url.pathname.startsWith('/Luriot/draftpick/releases/download/');
  } catch {
    return false;
  }
}

async function installUpdate({ dry = false } = {}) {
  const update = await checkAppUpdate(true);
  if (!update?.available) {
    return { ok: false, status: 409, error: 'Aucune mise à jour disponible.' };
  }
  if (!process.env.DRAFTPICK_DESKTOP || process.platform !== 'win32') {
    return { ok: false, mode: 'manual', url: update.url || RELEASES_URL };
  }
  if (!update.installerUrl || !trustedReleaseUrl(update.installerUrl)) {
    return { ok: false, status: 502, error: 'Installeur de release introuvable.' };
  }

  const response = await fetch(update.installerUrl, { signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw new Error(`Téléchargement impossible (HTTP ${response.status})`);
  const finalUrl = new URL(response.url);
  const finalTrusted = finalUrl.protocol === 'https:'
    && (finalUrl.hostname === 'github.com' || finalUrl.hostname.endsWith('.githubusercontent.com'));
  if (!finalTrusted) throw new Error('Redirection de téléchargement non autorisée');
  const bytes = Buffer.from(await response.arrayBuffer());

  if (update.checksumUrl && trustedReleaseUrl(update.checksumUrl)) {
    const sumsResponse = await fetch(update.checksumUrl, { signal: AbortSignal.timeout(20_000) });
    if (!sumsResponse.ok) throw new Error('Checksum de release indisponible');
    const sums = await sumsResponse.text();
    const line = sums.split(/\r?\n/).find((entry) => entry.trim().endsWith(update.installerName));
    const expected = line?.trim().split(/\s+/)[0]?.toLowerCase();
    if (!expected || !/^[a-f0-9]{64}$/.test(expected)) throw new Error('Checksum de release invalide');
    const actual = crypto.createHash('sha256').update(bytes).digest('hex');
    if (actual !== expected) throw new Error('Le checksum de l’installeur ne correspond pas');
  } else {
    throw new Error('Checksum de release introuvable');
  }

  const safeVersion = String(update.latest || 'update').replace(/[^0-9A-Za-z._-]/g, '_');
  const installerPath = path.join(
    os.tmpdir(),
    `DraftPick-${safeVersion}-${crypto.randomBytes(6).toString('hex')}-setup.exe`,
  );
  await fs.promises.writeFile(installerPath, bytes, { flag: 'wx', mode: 0o600 });
  if (dry) return { ok: true, dry: true, bytes: bytes.length, path: installerPath };

  try {
    await launchExternal(installerPath, [], { windowsHide: false });
  } catch (error) {
    return { ok: false, status: 502, error: `Lancement de l'installeur impossible : ${error.message}` };
  }
  return { ok: true, mode: 'installer', bytes: bytes.length };
}

for (const bracket of Object.keys(data.brackets || {})) useRankMatchupPack(bracket);

async function refreshLatestPatch(force = false) {
  if (!force && latestPatch.value && Date.now() - latestPatch.at < 6 * 3600_000) {
    return latestPatch.value;
  }
  if (latestPatch.pending) return latestPatch.pending;
  latestPatch.pending = (async () => {
    try {
      const res = await fetch('https://ddragon.leagueoflegends.com/api/versions.json', {
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const versions = await res.json();
      latestPatch = { at: Date.now(), value: versions[0] || null, pending: null };
    } catch {
      latestPatch = { at: Date.now(), value: latestPatch.value, pending: null };
    }
    return latestPatch.value;
  })();
  return latestPatch.pending;
}

function getPatchCheck(clientVersion) {
  return patchCheck(data.patch, clientVersion, latestPatch.value);
}

function reloadData() {
  const fresh = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  if (!Array.isArray(fresh.champions) || !fresh.champions.length) {
    throw new Error('meta.json invalide');
  }
  data = fresh;
  byId = new Map(data.champions.map((c) => [c.id, c]));
  tierContexts.clear();
  rankMatchupPacks.clear();
  rankMatchupRuns.clear();
  // Les packs préchargés ont fusionné l'ancien baseline : on les relit avec le nouveau.
  for (const bracket of Object.keys(data.brackets || {})) useRankMatchupPack(bracket);
}

function startDataRefresh() {
  if (dataRefresh.status === 'running') return false;
  dataRefresh = {
    status: 'running',
    startedAt: new Date().toISOString(),
    finishedAt: null,
    error: null,
  };
  const child = spawn(process.execPath, [path.join(ROOT, 'scripts', 'build-data.mjs'), '--fresh'], {
    cwd: ROOT,
    windowsHide: true,
    env: process.env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  let settled = false;
  const collect = (chunk) => { output = (output + String(chunk)).slice(-4000); };

  child.stdout.on('data', collect);
  child.stderr.on('data', collect);
  child.on('error', (err) => {
    if (settled) return;
    settled = true;
    dataRefresh = {
      status: 'failed',
      startedAt: dataRefresh.startedAt,
      finishedAt: new Date().toISOString(),
      error: err.message,
    };
  });
  child.on('exit', (code) => {
    if (settled) return;
    settled = true;
    if (code === 0) {
      try {
        reloadData();
        dataRefresh = {
          status: 'done',
          startedAt: dataRefresh.startedAt,
          finishedAt: new Date().toISOString(),
          error: null,
        };
        void refreshLatestPatch(true);
      } catch (err) {
        dataRefresh = { ...dataRefresh, status: 'failed', finishedAt: new Date().toISOString(), error: err.message };
      }
    } else {
      const lastLine = output.trim().split(/\r?\n/).filter(Boolean).pop();
      dataRefresh = {
        status: 'failed',
        startedAt: dataRefresh.startedAt,
        finishedAt: new Date().toISOString(),
        error: lastLine || `build-data a échoué (code ${code})`,
      };
    }
  });
  return true;
}
const iconCache = new Map();
const profileIconCache = new Map();
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};
const ROLE_MAP = {
  top: 'top', jungle: 'jungle', middle: 'middle', bottom: 'bottom', utility: 'support', support: 'support',
};
const PHASE_LABELS = {
  PLANNING: 'Préparation',
  BAN_PHASE: 'Phase de bans',
  PICK_PHASE: 'Phase de picks',
  FINALIZATION: 'Finalisation',
  GAME_STARTING: 'Lancement de la partie',
};
const GAMEFLOW_LABELS = {
  None: 'Client inactif',
  Lobby: 'Salon',
  Matchmaking: 'Recherche de partie',
  ReadyCheck: 'Partie trouvée',
  ChampSelect: 'Sélection des champions',
  GameStart: 'Démarrage',
  InProgress: 'Partie en cours',
  Reconnect: 'Reconnexion',
  WaitingForStats: 'Fin de partie',
  PreEndOfGame: 'Fin de partie',
  EndOfGame: 'Fin de partie',
};

function timingSafeEqualText(left, right) {
  const a = Buffer.from(String(left));
  const b = Buffer.from(String(right));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function allowedHost(req) {
  const host = String(req.headers.host || '').toLowerCase();
  return host === `127.0.0.1:${PORT}` || host === `localhost:${PORT}`;
}

function allowedOrigin(req) {
  const origin = String(req.headers.origin || '').toLowerCase();
  if (origin === `http://127.0.0.1:${PORT}` || origin === `http://localhost:${PORT}`) return true;
  // Some same-origin POSTs omit Origin; Sec-Fetch-Site is browser-generated.
  return !origin && String(req.headers['sec-fetch-site'] || '').toLowerCase() === 'same-origin';
}

function hasApiToken(req) {
  if (!API_TOKEN) return true;
  return timingSafeEqualText(req.headers['x-draftpick-token'] || '', API_TOKEN);
}

function requiresApiToken(pathname) {
  return pathname === '/api/state'
    || pathname === '/api/data/refresh'
    || pathname === '/api/open-release'
    || pathname === '/api/install-update';
}

function securityHeaders(extra = {}) {
  return {
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'x-frame-options': 'DENY',
    'content-security-policy': "frame-ancestors 'none'",
    'cross-origin-resource-policy': 'same-origin',
    ...extra,
  };
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = decodeURIComponent(url.pathname);

    // Le service est strictement loopback : un Host étranger est une tentative
    // de DNS rebinding, même si TCP a atteint 127.0.0.1.
    if (!allowedHost(req)) return sendText(res, 403, 'Hôte non autorisé');
    // Un appel API depuis une origine web tierce est refusé ; le client local
    // (curl, Tauri) peut ne pas envoyer Sec-Fetch-Site.
    const fetchSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
    if (pathname.startsWith('/api/') && fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
      return sendText(res, 403, 'Origine non autorisée');
    }
    if (pathname.startsWith('/api/') && requiresApiToken(pathname) && !hasApiToken(req)) {
      return sendJson(res, { ok: false, error: 'Jeton local requis' }, 401);
    }
    if (req.method !== 'GET' && req.method !== 'HEAD' && pathname.startsWith('/api/') && !allowedOrigin(req)) {
      return sendJson(res, { ok: false, error: 'Origine non autorisée' }, 403);
    }
    if (pathname === '/api/state' && req.method !== 'GET' && req.method !== 'HEAD') {
      return sendJson(res, { ok: false, error: 'Méthode non autorisée' }, 405);
    }

    if (pathname === '/api/data/refresh' && req.method === 'POST') {
      if (!startDataRefresh()) {
        return sendJson(res, { ok: false, error: 'Mise à jour déjà en cours', refresh: dataRefresh }, 409);
      }
      return sendJson(res, { ok: true, refresh: dataRefresh }, 202);
    }

    if (pathname === '/api/open-release' && req.method === 'POST') {
      if (!(await openReleasePage())) return sendJson(res, { ok: false, error: 'Release indisponible' }, 503);
      return sendJson(res, { ok: true }, 200);
    }

    if (pathname === '/api/install-update' && req.method === 'POST') {
      try {
        const result = await installUpdate({ dry: url.searchParams.get('dry') === '1' });
        return sendJson(res, result, result.ok || result.mode === 'manual' ? 200 : (result.status || 502));
      } catch (error) {
        return sendJson(res, { ok: false, error: error.message }, 502);
      }
    }

    if (pathname === '/api/state') {
      const demo = url.searchParams.get('demo') === '1';
      const elapsed = Math.max(0, Number(url.searchParams.get('t')) || 0);
      const roleOverride = normalizeRole(url.searchParams.get('role'));
      const enemyRoleOverrides = parseEnemyRoles(url.searchParams.get('enemyRoles'));
      const offMeta = url.searchParams.get('offmeta') === '1';
      const state = await buildState({ demo, demoElapsedMs: elapsed, roleOverride, enemyRoleOverrides, offMeta });
      return sendJson(res, state, 200);
    }

    let match = pathname.match(/^\/api\/icon\/(\d+)$/);
    if (match) return serveLcuImage(res, 'champion', Number(match[1]));

    match = pathname.match(/^\/api\/profile-icon\/(\d+)$/);
    if (match) return serveLcuImage(res, 'profile', Number(match[1]));

    match = pathname.match(/^\/api\/splash\/(\d+)$/);
    if (match) {
      const champion = byId.get(Number(match[1]));
      if (!champion) return sendText(res, 404, 'Champion inconnu');
      return redirect(res, `https://ddragon.leagueoflegends.com/cdn/img/champion/splash/${encodeURIComponent(champion.imageKey)}_0.jpg`);
    }

    match = pathname.match(/^\/api\/loading\/(\d+)$/);
    if (match) {
      const champion = byId.get(Number(match[1]));
      if (!champion) return sendText(res, 404, 'Champion inconnu');
      return redirect(res, `https://ddragon.leagueoflegends.com/cdn/${encodeURIComponent(data.ddragonVersion)}/img/champion/loading/${encodeURIComponent(champion.imageKey)}_0.jpg`);
    }

    match = pathname.match(/^\/api\/portrait\/(\d+)$/);
    if (match) {
      const champion = byId.get(Number(match[1]));
      if (!champion) return sendText(res, 404, 'Champion inconnu');
      const key = String(champion.alias || champion.imageKey || '').toLowerCase();
      if (!key) return sendText(res, 404, 'Champion inconnu');
      return redirect(res, `https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/default/assets/characters/${encodeURIComponent(key)}/skins/base/images/${encodeURIComponent(key)}_splash_centered_0.jpg`);
    }

    if (pathname.startsWith('/api/')) return sendJson(res, { ok: false, error: 'Route inconnue' }, 404);

    return serveStatic(res, pathname);
  } catch (err) {
    console.error('[http]', err.message);
    if (!res.headersSent) sendJson(res, { ok: false, error: err.message }, 500);
    else res.end();
  }
});

// ------------------------------------------------------------------ état

async function buildState({ demo, demoElapsedMs = 0, roleOverride = null, enemyRoleOverrides = {}, offMeta = false }) {
  if (demo) {
    const simulation = buildDemoSession(demoElapsedMs);
    const draft = normalizeSession(simulation.session);
    const bracket = forcedBracket || bracketForRank(DEMO_RANK);
    const context = tierContext(bracket);
    return composeDraftState({
      demo: true,
      connected: true,
      summoner: DEMO_SUMMONER,
      gameflow: 'ChampSelect',
      draft,
      owned: null,
      context,
      rank: rankPayload(DEMO_RANK, context),
      roleOverride,
      enemyRoleOverrides,
      offMeta,
      patchInfo: getPatchCheck(null),
      refresh: dataRefresh,
      appUpdateInfo: appUpdatePayload(),
      demoInfo: simulation.info,
    });
  }

  const conn = await lcu.ensureConnection();
  if (!conn) {
    lastInChampSelect = false;
    const context = tierContext(forcedBracket || data.defaultBracket || 'emerald_plus');
    return {
      ok: true,
      demo: false,
      connected: false,
      inDraft: false,
      summoner: null,
      gameflow: null,
      rank: rankPayload(null, context),
      patchCheck: getPatchCheck(null),
      refresh: dataRefresh,
      appUpdate: appUpdatePayload(),
      message: "League of Legends n'est pas détecté. Lancez le client puis ouvrez un draft.",
      hint: lcu.lastError || null,
      data: context.meta,
    };
  }

  const summoner = await lcu.getSummoner();
  let session = null;
  let error = null;
  try {
    session = await lcu.getChampSelect();
  } catch (err) {
    error = err.message;
    lcu.invalidateConnection();
  }
  const enteredChampSelect = Boolean(session) && !lastInChampSelect;
  lastInChampSelect = Boolean(session);

  const rank = await lcu.getRank(enteredChampSelect);
  const bracket = forcedBracket || (rank ? bracketForRank(rank) : (data.defaultBracket || 'emerald_plus'));
  ensureRankMatchups(bracket);
  const context = tierContext(bracket);
  const gameflow = await lcu.getGameflowPhase();
  const clientVersion = await lcu.getGameVersion();
  const patchInfo = getPatchCheck(clientVersion);

  if (!session) {
    return {
      ok: true,
      demo: false,
      connected: !error,
      inDraft: false,
      summoner,
      gameflow: { id: gameflow, label: GAMEFLOW_LABELS[gameflow] || gameflow || '—' },
      rank: rankPayload(rank, context),
      patchCheck: patchInfo,
      refresh: dataRefresh,
      appUpdate: appUpdatePayload(),
      message: error
        ? "Connexion au client perdue. Vérifiez que le client est ouvert."
        : 'En attente d’une sélection des champions…',
      hint: error,
      data: context.meta,
    };
  }

  const owned = await lcu.getOwnedChampions();
  const draft = normalizeSession(session);
  return composeDraftState({
    demo: false,
    connected: true,
    summoner,
    gameflow: 'ChampSelect',
    draft,
    owned,
    context,
    rank: rankPayload(rank, context),
    roleOverride,
    enemyRoleOverrides,
    offMeta,
    patchInfo,
    refresh: dataRefresh,
    appUpdate: appUpdatePayload(),
  });
}

function normalizeSession(session) {
  const localCellId = session.localPlayerCellId;
  const flat = (session.actions || []).flat();
  const active = flat.filter((a) => a.isInProgress);
  const myActive = active.find((a) => a.actorCellId === localCellId) || null;

  function fighter(raw) {
    const championId = raw.championId || 0;
    const pickIntent = raw.championPickIntent || 0;
    const champion = championId ? byId.get(championId) : null;
    const picking = active.some((a) => a.actorCellId === raw.cellId && a.type === 'pick');
    return {
      cellId: raw.cellId,
      role: ROLE_MAP[raw.assignedPosition] || null,
      roleLabel: ROLE_LABELS[ROLE_MAP[raw.assignedPosition]] || '—',
      championId,
      pickIntent,
      championName: champion?.name || null,
      imageKey: champion?.imageKey || null,
      isMe: raw.cellId === localCellId,
      state: championId ? 'locked' : picking ? 'picking' : pickIntent ? 'hover' : 'empty',
    };
  }

  const allies = (session.myTeam || []).map(fighter);
  const enemies = (session.theirTeam || []).map(fighter);
  const me = allies.find((a) => a.isMe);
  const timer = session.timer || {};
  // Le LCU expose la phase agrégée BAN_PICK. On dérive la sous-phase des
  // actions réellement en cours, sinon les bans suggérés et l'onglet restent
  // bloqués sur la phase de pick.
  const activeBan = active.some((action) => action.type === 'ban');
  const activePick = active.some((action) => action.type === 'pick');
  const phase = activeBan
    ? 'BAN_PHASE'
    : activePick
      ? 'PICK_PHASE'
      : (timer.phase === 'BAN_PICK' ? 'BAN_PHASE' : (timer.phase || 'PLANNING'));
  const actionable = phase === 'BAN_PHASE' || phase === 'PICK_PHASE';
  const actionKey = active.length
    ? active.map((action) => `${action.actorCellId}:${action.type}:${action.id}`).sort().join('|')
    : String(timer.phase || '');
  // internalNow permet de retirer le temps déjà écoulé depuis le snapshot LCU.
  const lcuNow = Number(timer.internalNowInEpochMs || 0);
  const age = lcuNow > 0 && lcuNow <= Date.now() ? Math.min(5000, Date.now() - lcuNow) : 0;
  const remaining = Math.max(0, Number(timer.adjustedTimeLeftInPhase ?? 0) - age);

  return {
    myRole: me?.role || null,
    localCellId,
    allies,
    enemies,
    bans: collectBans(session, flat),
    phase,
    actionKey,
    remainingMs: remaining,
    totalMs: timer.totalTimeInPhase || 0,
    myActionType: actionable ? myActive?.type || null : null,
    myTurn: actionable && Boolean(myActive),
  };
}

function composeDraftState({ demo, connected, summoner, gameflow, draft, owned, context, rank, roleOverride = null, enemyRoleOverrides = {}, offMeta = false, patchInfo = null, refresh = null, appUpdateInfo = null, demoInfo = null }) {
  const meta = context.meta;
  const detectedRole = draft.myRole || null;
  const effectiveRole = detectedRole || roleOverride || null;
  if (!detectedRole && effectiveRole) {
    draft = {
      ...draft,
      myRole: effectiveRole,
      allies: draft.allies.map((fighter) => fighter.isMe
        ? { ...fighter, role: effectiveRole, roleLabel: ROLE_LABELS[effectiveRole] || fighter.roleLabel }
        : fighter),
    };
  }
  // Les rôles adverses sont devinés à partir des distributions de lanes,
  // puis recalculés à chaque nouveau pick. Un choix manuel prend le dessus.
  const inferredEnemies = inferEnemyRoles(draft.enemies || [], context.byId, enemyRoleOverrides);
  const enemyInfoByCell = new Map(inferredEnemies.entries.map((entry) => [entry.cellId, entry]));
  draft = {
    ...draft,
    enemies: (draft.enemies || []).map((fighter) => {
      const info = enemyInfoByCell.get(fighter.cellId);
      const role = info?.role || (fighter.championId ? fighter.role : null) || null;
      return {
        ...fighter,
        role,
        roleLabel: role ? (ROLE_LABELS[role] || role) : '—',
        roleSource: info?.source || 'unknown',
        roleConfidence: info?.confidence ?? 0,
        roleCandidates: info?.candidates || [],
      };
    }),
  };

  const me = draft.allies.find((f) => f.isMe);
  const myIntentId = me && !me.championId ? me.pickIntent || 0 : 0;

  const used = new Set();
  for (const f of [...draft.allies, ...draft.enemies]) {
    if (f.championId) used.add(f.championId);
    // Le hover du joueur local doit rester dans le pool pour être évalué.
    if (f.pickIntent && !(f.isMe && !f.championId)) used.add(f.pickIntent);
  }
  for (const id of [...draft.bans.allies, ...draft.bans.enemies]) {
    const championId = Number(id);
    if (championId > 0) used.add(championId);
  }

  const pool = data.champions
    .map((c) => c.id)
    .filter((id) => !used.has(id) && (demo || !owned || owned.has(id)));

  const draftInput = { myRole: draft.myRole, allies: draft.allies, enemies: draft.enemies, bans: draft.bans };
  const recommendations = context.engine.analyzeDraft({
    draft: draftInput,
    pool,
    limit: 200,
    offMeta,
  });

  // En solo/duo, les bans sont terminés avant la phase de picks.
  const banSuggestions = draft.phase === 'BAN_PHASE' ? recommendations.bans : [];

  const myLocked = draft.allies.find((a) => a.isMe && a.championId)?.championId || null;

  return {
    ok: true,
    demo,
    connected,
    inDraft: true,
    summoner,
    rank,
    gameflow: { id: gameflow, label: GAMEFLOW_LABELS[gameflow] || gameflow },
    phase: {
      id: draft.phase,
      label: PHASE_LABELS[draft.phase] || draft.phase,
      remainingMs: draft.remainingMs,
      totalMs: draft.totalMs,
      actionKey: draft.actionKey || null,
      myTurn: draft.myTurn,
      myActionType: draft.myActionType,
      serverNow: Date.now(),
    },
    draft: {
      myRole: draft.myRole,
      myRoleLabel: draft.myRole ? ROLE_LABELS[draft.myRole] : '—',
      detectedRole,
      roleOverride: detectedRole ? null : (roleOverride || null),
      myChampionId: myLocked,
      myIntentId,
      allies: enrichFighters(draft.allies, context.byId),
      // Colonnes top → jgl → mid → bot → sup dès les premières inférences.
      enemies: orderByRoleSlots(enrichFighters(draft.enemies, context.byId)),
      bans: {
        allies: draft.bans.allies.map((id) => championRef(id)).filter(Boolean),
        enemies: draft.bans.enemies.map((id) => championRef(id)).filter(Boolean),
      },
      ownedCount: owned ? [...owned].filter((id) => byId.has(id)).length : null,
    },
    picks: recommendations.picks,
    banSuggestions,
    analysis: recommendations.analysis,
    winEstimate: recommendations.winEstimate,
    demoInfo,
    patchCheck: patchInfo,
    refresh,
    appUpdate: appUpdateInfo || appUpdatePayload(),
    data: meta,
  };
}

function enrichFighters(list, lookup = byId) {
  return list.map((f) => {
    const fighterId = Number(f.championId || f.pickIntent || 0);
    const champion = fighterId ? lookup.get(fighterId) : null;
    const lane = champion && f.role ? champion.lanes?.[f.role] : null;
    return {
      ...f,
      // Un champion verrouillé absent du snapshot statique reste affichable.
      displayName: champion?.name || (fighterId ? `Champion ${fighterId}` : null),
      displayKey: champion?.imageKey || null,
      displayId: champion?.id || fighterId || null,
      damageType: champion?.damageType || null,
      meta: lane ? { tierLabel: lane.tierLabel, wr: lane.wr, pr: lane.pr, games: lane.games } : null,
    };
  });
}

function championRef(id) {
  const championId = Number(id);
  if (!Number.isInteger(championId) || championId <= 0) return null;
  const c = byId.get(championId);
  // Un champion inconnu du snapshot reste un ban réel : on garde la référence.
  return c
    ? { id: c.id, name: c.name, imageKey: c.imageKey }
    : { id: championId, name: `Champion ${championId}`, imageKey: null };
}

// ------------------------------------------------------------------ fichiers

function serveStatic(res, pathname) {
  let rel = pathname === '/' ? '/index.html' : pathname;
  if (rel.includes('\0')) return sendText(res, 400, 'Requête invalide');
  const file = path.resolve(PUBLIC, '.' + rel);
  if (file !== PUBLIC && !file.startsWith(PUBLIC + path.sep)) return sendText(res, 403, 'Interdit');

  fs.stat(file, (err, stat) => {
    if (err || !stat.isFile()) return sendText(res, 404, 'Fichier introuvable');
    const ext = path.extname(file).toLowerCase();
    res.writeHead(200, securityHeaders({
      'content-type': MIME[ext] || 'application/octet-stream',
      'cache-control': 'no-cache',
    }));
    fs.createReadStream(file).pipe(res);
  });
}

async function serveLcuImage(res, kind, id) {
  if (!Number.isInteger(id) || id <= 0) return sendText(res, 400, 'Identifiant invalide');
  const cache = kind === 'champion' ? iconCache : profileIconCache;
  const safeType = (type) => (String(type || '').toLowerCase().startsWith('image/')
    ? String(type)
    : 'application/octet-stream');
  const cached = cache.get(id);
  if (cached) {
    res.writeHead(200, securityHeaders({
      'content-type': safeType(cached.type),
      'cache-control': 'public, max-age=86400',
    }));
    return res.end(cached.body);
  }

  try {
    if (await lcu.ensureConnection()) {
      const image = kind === 'champion' ? await lcu.getChampionIcon(id) : await lcu.getProfileIcon(id);
      if (image) {
        if (cache.size > 500) cache.clear();
        cache.set(id, image);
        res.writeHead(200, securityHeaders({
          'content-type': safeType(image.type),
          'cache-control': 'public, max-age=86400',
        }));
        return res.end(image.body);
      }
    }
  } catch {
    // fallback CDN
  }

  if (kind === 'champion') {
    const c = byId.get(id);
    if (!c) return sendText(res, 404, 'Champion inconnu');
    return redirect(res, `https://ddragon.leagueoflegends.com/cdn/${encodeURIComponent(data.ddragonVersion)}/img/champion/${encodeURIComponent(c.imageKey)}.png`);
  }
  return redirect(res, `https://ddragon.leagueoflegends.com/cdn/${encodeURIComponent(data.ddragonVersion)}/img/profileicon/${id}.png`);
}

function redirect(res, location) {
  res.writeHead(302, securityHeaders({ location, 'cache-control': 'public, max-age=86400' }));
  res.end();
}

function sendJson(res, payload, status = 200) {
  const body = JSON.stringify(payload);
  res.writeHead(status, securityHeaders({
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  }));
  res.end(body);
}

function sendText(res, status, text) {
  res.writeHead(status, securityHeaders({ 'content-type': 'text/plain; charset=utf-8' }));
  res.end(text);
}

// ------------------------------------------------------------------ cli

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) continue;
    const [key, inline] = arg.slice(2).split('=');
    out[key] = inline ?? argv[i + 1] ?? true;
    if (inline === undefined && argv[i + 1] && !argv[i + 1].startsWith('--')) i++;
  }
  return out;
}

server.listen(PORT, HOST, async () => {
  if (HANDSHAKE_FILE && API_TOKEN) {
    try {
      fs.writeFileSync(HANDSHAKE_FILE, API_TOKEN, { mode: 0o600 });
    } catch (error) {
      console.error('[handshake]', error.message);
    }
  }
  const conn = await lcu.ensureConnection();
  const summoner = conn ? await lcu.getSummoner() : null;
  console.log('');
  console.log('  ◆ lol-drafter');
  console.log(`  → http://${HOST}:${PORT}`);
  console.log(`  → données : patch ${data.patch} · ${data.champions.length} champions · ${Object.keys(data.matchups).length} avec matchups`);
  console.log(`  → client  : ${conn ? `détecté${summoner ? ' — ' + summoner.gameName + (summoner.tagLine ? '#' + summoner.tagLine : '') : ''}` : 'non détecté (le serveur reste actif)'}`);
  console.log('  → lecture seule : aucun pick/ban automatique.');
  console.log('');

  if (args.open) {
    const url = `http://${HOST}:${PORT}`;
    const [command, commandArgs] = process.platform === 'win32'
      ? ['cmd.exe', ['/c', 'start', '', url]]
      : process.platform === 'darwin'
        ? ['open', [url]]
        : ['xdg-open', [url]];
    launchExternal(command, commandArgs).catch((error) => console.error('[open]', error.message));
  }
});

process.on('SIGINT', () => {
  console.log('\n  Arrêt.');
  server.close(() => process.exit(0));
});
