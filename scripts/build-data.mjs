#!/usr/bin/env node
/**
 * Construit data/meta.json : référentiel champions + stats de lane + matchups.
 *
 * Sources (aucune clé requise) :
 *  - Riot Data Dragon        : noms, tags, images
 *  - CommunityDragon 16.23   : classes, type de dégâts, playstyle
 *  - Lolalytics (Emerald+)   : tier lists par lane + winrates de matchup
 *
 * Les réponses brutes sont mises en cache dans .cache/ ; relancer le script
 * ne refait que les requêtes manquantes. Supprimer .cache/ pour tout rafraîchir.
 */
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BRACKETS, BRACKET_LABELS } from '../src/rank.mjs';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const CACHE = path.join(ROOT, '.cache');
const OUT = path.join(ROOT, 'data', 'meta.json');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) lol-drafter/1.0 (personal draft assistant)';
const LANES = ['top', 'jungle', 'middle', 'bottom', 'support'];
const LANE_LABEL = { top: 'TOP', jungle: 'JGL', middle: 'MID', bottom: 'BOT', support: 'SUP' };
// Tier lolalytics : 1 = S+, 2 = S, 3 = S-, puis A+, A, A-...
const TIER_LABELS = ['', 'S+', 'S', 'S-', 'A+', 'A', 'A-', 'B+', 'B', 'C', 'D'];
const COUNTER_MIN_PCT_LANE = 5;   // on ne fetch les matchups que des lanes réellement jouées
const COUNTER_MIN_GAMES = 1000;
const COUNTER_MIN_SAMPLE = 75;    // matchups à échantillon trop faible ignorés

const cdragonVer = process.env.CDRAGON_PATCH || '16.23';
const fresh = process.argv.includes('--fresh');

// ---------------------------------------------------------------- utils

async function fetchJson(url, { timeout = 30000, retries = 3 } = {}) {
  let lastErr;
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { 'user-agent': UA, accept: 'application/json' },
        signal: AbortSignal.timeout(timeout),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
      return await res.json();
    } catch (err) {
      lastErr = err;
      if (attempt < retries) await sleep(600 * attempt);
    }
  }
  throw lastErr;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function cachedJson(cachePath, url, { fresh = false } = {}) {
  const cacheRoot = path.resolve(CACHE);
  const target = path.resolve(cachePath);
  if (target !== cacheRoot && !target.startsWith(cacheRoot + path.sep)) {
    throw new Error('Chemin de cache hors de .cache');
  }
  if (!fresh && existsSync(target)) {
    try { return JSON.parse(await fs.readFile(target, 'utf8')); } catch { /* corrompu -> refetch */ }
  }
  const json = await fetchJson(url);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, JSON.stringify(json));
  return json;
}

/** Décode le format de sérialisation Qwik des routes q-data.json de lolalytics. */
function decodeQwik(raw) {
  const objs = raw._objs || [];
  const decodeValue = (v, level = 0) => {
    if (level > 200) throw new Error('Réponse Qwik trop profonde');
    if (Array.isArray(v)) return v.map((item) => resolveRef(item, level + 1));
    if (v && typeof v === 'object') {
      const out = {};
      for (const [k, ref] of Object.entries(v)) out[k] = resolveRef(ref, level + 1);
      return out;
    }
    return v;
  };
  const resolveRef = (ref, level = 0) => {
    if (typeof ref !== 'string') return decodeValue(ref, level);
    const index = parseInt(ref, 36);
    if (!Number.isInteger(index) || index < 0 || index >= objs.length) {
      throw new Error('Référence Qwik invalide');
    }
    return decodeValue(objs[index], level);
  };
  return resolveRef(raw._entry);
}

function tierLoader(qdata) {
  return Object.values(qdata.loaders || {}).find(
    (l) => l && l.cid && typeof l.cid === 'object' && !l.champions,
  );
}

function counterLoader(qdata) {
  return Object.values(qdata.loaders || {}).find((l) => l && Array.isArray(l.counters));
}

async function pool(items, limit, fn, delayMs = 0) {
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const item = items[cursor++];
      await fn(item, cursor - 1);
      if (delayMs) await sleep(delayMs);
    }
  });
  await Promise.all(workers);
}

// ---------------------------------------------------------------- données lolalytics

async function fetchBracketLaneStats(report) {
  const stats = Object.fromEntries(BRACKETS.map((bracket) => [bracket, {
    avgWr: 51.5, lanes: {}, champions: null,
  }]));
  const tasks = [];
  for (const bracket of BRACKETS) for (const lane of LANES) tasks.push({ bracket, lane });
  let done = 0;

  await pool(tasks, 3, async ({ bracket, lane }) => {
    const cache = path.join(CACHE, 'lolalytics', `tierlist-${bracket}-${lane}.json`);
    const url = `https://lolalytics.com/lol/tierlist/q-data.json?lane=${lane}&tier=${bracket}`;
    try {
      const raw = await cachedJson(cache, url, { fresh });
      const q = decodeQwik(raw);
      const loader = tierLoader(q);
      if (!loader?.cid) throw new Error('loader introuvable');
      const patch = Object.values(q.loaders || {}).find((item) => item?.patch)?.patch;
      stats[bracket].lanes[lane] = { avgWr: loader.avgWr ?? 51.5, champs: loader.cid };
      stats[bracket].avgWr = loader.avgWr ?? stats[bracket].avgWr;
      stats[bracket].patch = stats[bracket].patch || patch || null;
      stats[bracket].champions = stats[bracket].champions || loader.champions || null;
    } catch (err) {
      report.warnings.push(`tier list ${bracket}/${lane}: ${err.message}`);
      stats[bracket].lanes[lane] = { avgWr: 51.5, champs: {} };
    }
    done++;
    if (done % 10 === 0) console.log(`  tier lists ${done}/${tasks.length}`);
  }, 120);

  return stats;
}

async function fetchCounters(slug, lane) {
  const cache = path.join(CACHE, 'lolalytics', 'counters', `${slug}-${lane}.json`);
  const url = `https://lolalytics.com/lol/${slug}/counters/q-data.json?lane=${lane}`;
  const raw = await cachedJson(cache, url, { fresh });
  const q = decodeQwik(raw);
  return counterLoader(q);
}

// ---------------------------------------------------------------- référentiel champions

async function fetchChampions(report) {
  const versions = await fetchJson('https://ddragon.leagueoflegends.com/api/versions.json');
  const ddVersion = Array.isArray(versions)
    ? versions.find((version) => /^\d+\.\d+\.\d+$/.test(String(version)))
    : null;
  if (!ddVersion) throw new Error('Version Data Dragon invalide');
  const ddRaw = await cachedJson(
    path.join(CACHE, `ddragon-${ddVersion}.json`),
    `https://ddragon.leagueoflegends.com/cdn/${ddVersion}/data/en_US/champion.json`,
  );
  const ddById = {};
  for (const c of Object.values(ddRaw.data || {})) {
    ddById[Number(c.key)] = {
      imageKey: c.id,
      title: c.title,
      tags: c.tags || [],
      info: c.info,
    };
  }

  const summaryUrl = `https://raw.communitydragon.org/${cdragonVer}/plugins/rcp-be-lol-game-data/global/default/v1/champion-summary.json`;
  const summary = await cachedJson(path.join(CACHE, 'cdragon-summary.json'), summaryUrl);
  const ids = summary.filter((c) => c.id > 0).map((c) => c.id);

  const metas = {};
  let fetched = 0;
  await pool(ids, 8, async (id) => {
    const url = `https://raw.communitydragon.org/${cdragonVer}/plugins/rcp-be-lol-game-data/global/default/v1/champions/${id}.json`;
    try {
      const cd = await cachedJson(path.join(CACHE, 'cdragon', `${id}.json`), url);
      const dd = ddById[id];
      metas[id] = {
        id,
        name: cd.name,
        alias: cd.alias,
        classes: cd.roles || [],
        damageType: mapDamage(cd.tacticalInfo?.damageType, cd.roles, dd),
        attackType: cd.tacticalInfo?.attackType || (dd?.tags?.includes('Marksman') ? 'ranged' : 'melee'),
        playstyle: cd.playstyleInfo || {},
        tags: dd?.tags || [],
        imageKey: dd?.imageKey || cd.alias,
        title: dd?.title || '',
      };
    } catch (err) {
      report.warnings.push(`cdragon ${id}: ${err.message}`);
    }
    fetched++;
    if (fetched % 40 === 0) console.log(`  champions cdragon ${fetched}/${ids.length}`);
  });

  // Filet de sécurité : les champions absents de cdragon (fetch raté) viennent du summary.
  for (const s of summary) {
    if (s.id <= 0 || metas[s.id]) continue;
    metas[s.id] = {
      id: s.id, name: s.name, alias: s.alias, classes: s.roles || [],
      damageType: 'mixed', attackType: 'melee', playstyle: {},
      tags: ddById[s.id]?.tags || [], imageKey: ddById[s.id]?.imageKey || s.alias,
    };
  }
  return { ddVersion, metas };
}

function mapDamage(t, classes = [], dd) {
  if (t === 'kMagic') return 'magic';
  if (t === 'kPhysical') return 'physical';
  if (t === 'kMixed') return 'mixed';
  if ((classes.includes('mage') || classes.includes('support')) && !classes.includes('marksman')) return 'magic';
  const magic = dd?.info?.magic ?? 0;
  const attack = dd?.info?.attack ?? 0;
  if (magic > attack + 2) return 'magic';
  return 'physical';
}

// ---------------------------------------------------------------- main

async function main() {
  const started = Date.now();
  const report = { warnings: [] };
  await fs.mkdir(CACHE, { recursive: true });
  await fs.mkdir(path.dirname(OUT), { recursive: true });

  console.log('1/4 · Data Dragon + CommunityDragon + tier lists par palier…');
  const [{ ddVersion, metas }, bracketStats] = await Promise.all([
    fetchChampions(report),
    fetchBracketLaneStats(report),
  ]);
  console.log(`  ${Object.keys(metas).length} champions, patch DDragon ${ddVersion}`);

  // noms lolalytics -> slug (source : le loader champions des q-data)
  const slugByName = new Map();
  for (const bracket of BRACKETS) {
    for (const [slug, name] of Object.entries(bracketStats[bracket].champions || {})) {
      slugByName.set(normName(name), slug);
    }
  }

  const champions = [];
  for (const meta of Object.values(metas)) {
    // ignore les clones de modes annexes (TFT/Arena) présents dans CommunityDragon
    if (meta.id >= 60000) continue;
    const aliasSlug = normName(meta.alias);
    const rawSlug = slugByName.get(normName(meta.name))
      || (aliasSlug === 'monkeyking' ? 'wukong' : aliasSlug);
    const slug = normName(rawSlug) || aliasSlug;
    const lanesByTier = {};

    for (const bracket of BRACKETS) {
      const lanes = {};
      for (const lane of LANES) {
        const raw = bracketStats[bracket].lanes[lane]?.champs?.[meta.id];
        if (!raw || !raw.games) continue;
        lanes[lane] = {
          rank: raw.rank || 0,
          tier: raw.tier || 0,
          tierLabel: TIER_LABELS[raw.tier] || '',
          wr: round(raw.wr, 2),
          delta: round(raw.avgWrDelta, 2),
          pr: round(Number(raw.pr), 2),
          br: round(Number(raw.br), 2),
          pctLane: round(raw.pctLane, 2),
          games: raw.games,
        };
      }
      if (Object.keys(lanes).length) lanesByTier[bracket] = lanes;
    }

    // Le dataset par défaut (Emerald+) reste la référence pour les tests et les
    // anciennes vues. Le serveur choisit lanesByTier[palier du joueur].
    const lanes = lanesByTier.emerald_plus || lanesByTier.emerald || {};
    const mainLane = Object.entries(lanes).sort((a, b) => b[1].pctLane - a[1].pctLane)[0]?.[0] || null;
    if (!mainLane) continue; // pas de données de lane : inutilisable pour un conseil de draft
    champions.push({ ...meta, slug, lanes, lanesByTier, mainLane });
  }
  champions.sort((a, b) => a.name.localeCompare(b.name));

  // Sans aucune lane exploitable, écraser le snapshot livré rendrait l'app
  // inutilisable : on échoue avant l'écriture pour que l'ancien fichier survive.
  if (!champions.length) {
    throw new Error('aucune donnée de lane récupérée (tier lists Lolalytics indisponibles) — snapshot existant conservé');
  }

  // matchups : un fetch par (champion, lane réellement jouée)
  const pairs = [];
  for (const c of champions) {
    for (const lane of LANES) {
      const s = c.lanes[lane];
      if (s && s.pctLane >= COUNTER_MIN_PCT_LANE && s.games >= COUNTER_MIN_GAMES) {
        pairs.push({ c, lane });
      }
    }
  }
  console.log(`2/4 · matchups lolalytics : ${pairs.length} pages (champion × lane)…`);

  const matchups = {};
  let processed = 0;
  let failed = 0;
  let pairsStored = 0;
  await pool(pairs, 3, async ({ c, lane }) => {
    try {
      const loader = await fetchCounters(c.slug, lane);
      if (loader?.counters?.length) {
        const bucket = (matchups[c.id] ||= {});
        const entry = (bucket[lane] ||= {});
        for (const m of loader.counters) {
          const oppId = Number(m.cid);
          if (!oppId || !metas[oppId]) continue;
          if (!Number.isFinite(m.d2) || !Number.isFinite(m.n)) continue;
          if (m.n < COUNTER_MIN_SAMPLE) continue;
          entry[oppId] = [round(m.d2, 2), m.n];
          pairsStored++;
        }
      }
    } catch (err) {
      failed++;
      report.warnings.push(`counters ${c.slug}/${lane}: ${err.message}`);
    }
    processed++;
    if (processed % 25 === 0) console.log(`  ${processed}/${pairs.length} (${pairsStored} matchups)`);
  }, 180);

  // petite inversion de secours calculée à la volée par le moteur, pas stockée ici.
  const data = {
    schema: 1,
    schema: 2,
    patch: BRACKETS.map((bracket) => bracketStats[bracket].patch).find(Boolean)
      || ddVersion.split('.').slice(0, 2).join('.'),
    ddragonVersion: ddVersion,
    generatedAt: new Date().toISOString(),
    source: 'Lolalytics · Riot Data Dragon · CommunityDragon',
    defaultBracket: 'emerald_plus',
    brackets: Object.fromEntries(BRACKETS.map((bracket) => [bracket, {
      label: BRACKET_LABELS[bracket],
      avgWr: round(bracketStats[bracket].lanes.middle?.avgWr ?? bracketStats[bracket].avgWr ?? 51.5, 2),
    }])),
    avgWr: round(bracketStats.emerald_plus.lanes.middle?.avgWr ?? 51.67, 2),
    matchupBracket: 'emerald_plus',
    tierLabels: TIER_LABELS,
    lanes: Object.fromEntries(LANES.map((l) => [l, {
      label: LANE_LABEL[l],
      avgWr: round(bracketStats.emerald_plus.lanes[l]?.avgWr ?? 51.5, 2),
    }])),
    champions,
    matchups,
  };
  const temporary = `${OUT}.tmp`;
  await fs.writeFile(temporary, JSON.stringify(data));
  await fs.rename(temporary, OUT);
  const size = (await fs.stat(OUT)).size;
  const withMatchups = Object.keys(matchups).length;
  console.log(`3/4 · ${OUT} écrit (${(size / 1024).toFixed(0)} Ko)`);
  console.log(`4/4 · ${champions.length} champions · ${withMatchups} avec matchups · ${pairsStored} lignes de matchup · ${failed} échecs · ${((Date.now() - started) / 1000).toFixed(0)}s`);
  if (report.warnings.length) {
    console.log(`\n${report.warnings.length} avertissement(s) :`);
    for (const w of report.warnings.slice(0, 15)) console.log(' -', w);
    await fs.writeFile(path.join(CACHE, 'build-warnings.log'), report.warnings.join('\n'));
  }
}

const normName = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
const round = (n, digits = 2) => Math.round(Number(n) * 10 ** digits) / 10 ** digits;

main().catch((err) => {
  console.error('Échec de la construction des données :', err);
  process.exit(1);
});
