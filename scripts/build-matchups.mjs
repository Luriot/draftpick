#!/usr/bin/env node
/**
 * Construit un pack de matchups pour un palier précis.
 *
 * Lolalytics expose les counters par tier (`&tier=platinum`). On ne construit
 * que le palier demandé, à la demande, puis on le met en cache dans
 * data/rank-matchups/<bracket>.json. Le serveur utilise le pack du joueur dès
 * qu'il est prêt ; sinon il garde le baseline Émeraude+.
 *
 * Usage : node scripts/build-matchups.mjs --bracket=platinum [--fresh]
 */
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BRACKETS, BRACKET_LABELS } from '../src/rank.mjs';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const DATA_FILE = path.join(ROOT, 'data', 'meta.json');
const PACK_DIR = path.join(ROOT, 'data', 'rank-matchups');
const CACHE = path.join(ROOT, '.cache', 'lolalytics', 'counters-rank');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) lol-drafter/1.0 (personal draft assistant)';
const LANES = ['top', 'jungle', 'middle', 'bottom', 'support'];
const MIN_LANE_PCT = 5;
const MIN_LANE_GAMES = 1000;
const MIN_SAMPLE = 75;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const round = (value, digits = 2) => Math.round(Number(value) * 10 ** digits) / 10 ** digits;

const args = parseArgs(process.argv.slice(2));
const bracket = args.bracket;
const fresh = Boolean(args.fresh);
if (!bracket || !BRACKETS.includes(bracket)) {
  console.error(`Palier invalide. Valeurs : ${BRACKETS.join(', ')}`);
  process.exit(1);
}

const data = JSON.parse(await fs.readFile(DATA_FILE, 'utf8'));
const knownOpponents = new Set(data.champions.map((champion) => champion.id));
const pairs = [];
for (const champion of data.champions) {
  const lanes = champion.lanesByTier?.[bracket] || champion.lanes || {};
  for (const lane of LANES) {
    const stats = lanes[lane];
    if (stats && stats.pctLane >= MIN_LANE_PCT && stats.games >= MIN_LANE_GAMES) {
      pairs.push({ champion, lane });
    }
  }
}

const started = Date.now();
console.log(`matchups ${bracket} · ${pairs.length} pages (patch ${data.patch})`);
const matchups = {};
let processed = 0;
let failed = 0;
let stored = 0;

await pool(pairs, 3, async ({ champion, lane }) => {
  try {
    const cache = path.join(CACHE, bracket, `${champion.slug}-${lane}.json`);
    const url = `https://lolalytics.com/lol/${champion.slug}/counters/q-data.json?lane=${lane}&tier=${bracket}`;
    const raw = await cachedJson(cache, url);
    const loader = counterLoader(decodeQwik(raw));
    if (!loader?.counters?.length) throw new Error('counters introuvables');
    const bucket = (matchups[champion.id] ||= {});
    const entry = (bucket[lane] ||= {});
    for (const counter of loader.counters) {
      const opponentId = Number(counter.cid);
      if (!knownOpponents.has(opponentId)) continue;
      if (!Number.isFinite(counter.d2) || !Number.isFinite(counter.n)) continue;
      if (counter.n < MIN_SAMPLE) continue;
      entry[opponentId] = [round(counter.d2, 2), counter.n];
      stored++;
    }
  } catch (error) {
    failed++;
    console.warn(`  ! ${champion.slug}/${lane}: ${error.message}`);
  }
  processed++;
  if (processed % 25 === 0) console.log(`  ${processed}/${pairs.length} (${stored} lignes)`);
}, 80);

if (!stored) {
  console.error(`aucun matchup récupéré pour ${bracket} — pack existant conservé`);
  process.exit(1);
}

const pack = {
  schema: 1,
  patch: data.patch,
  bracket,
  bracketLabel: BRACKET_LABELS[bracket] || bracket,
  generatedAt: new Date().toISOString(),
  source: 'Lolalytics',
  matchups,
};
await fs.mkdir(PACK_DIR, { recursive: true });
const output = path.join(PACK_DIR, `${bracket}.json`);
const temporary = `${output}.tmp`;
await fs.writeFile(temporary, JSON.stringify(pack));
await fs.rename(temporary, output);
const size = (await fs.stat(output)).size;
console.log(`écrit ${output} (${(size / 1024).toFixed(0)} Ko) · ${stored} lignes · ${failed} échecs · ${((Date.now() - started) / 1000).toFixed(0)}s`);

function parseArgs(argv) {
  const result = {};
  for (const arg of argv) {
    if (arg.startsWith('--bracket=')) result.bracket = arg.slice('--bracket='.length);
    else if (arg === '--fresh') result.fresh = true;
  }
  return result;
}

async function fetchJson(url, { timeout = 30000, retries = 3 } = {}) {
  let lastError;
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const response = await fetch(url, {
        headers: { 'user-agent': UA, accept: 'application/json' },
        signal: AbortSignal.timeout(timeout),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.json();
    } catch (error) {
      lastError = error;
      if (attempt < retries) await sleep(600 * attempt);
    }
  }
  throw lastError;
}

async function cachedJson(cachePath, url) {
  if (!fresh && existsSync(cachePath)) {
    try { return JSON.parse(await fs.readFile(cachePath, 'utf8')); } catch { /* refetch */ }
  }
  const json = await fetchJson(url);
  await fs.mkdir(path.dirname(cachePath), { recursive: true });
  await fs.writeFile(cachePath, JSON.stringify(json));
  return json;
}

function decodeQwik(raw) {
  const objects = raw._objs || [];
  const resolveRef = (ref) => {
    if (typeof ref !== 'string') return decodeValue(ref);
    return decodeValue(objects[parseInt(ref, 36)]);
  };
  const decodeValue = (value) => {
    if (Array.isArray(value)) return value.map(resolveRef);
    if (value && typeof value === 'object') {
      const output = {};
      for (const [key, ref] of Object.entries(value)) output[key] = resolveRef(ref);
      return output;
    }
    return value;
  };
  return resolveRef(raw._entry);
}

function counterLoader(qdata) {
  return Object.values(qdata.loaders || {}).find((loader) => loader && Array.isArray(loader.counters));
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
