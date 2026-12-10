import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createEngine } from '../src/engine.mjs';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const meta = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'meta.json'), 'utf8'));

function syntheticChampion(id, name, overrides = {}) {
  return {
    id,
    name,
    slug: name.toLowerCase(),
    classes: ['mage'],
    tags: ['Mage'],
    damageType: 'magic',
    attackType: 'ranged',
    playstyle: { damage: 2, durability: 1, crowdControl: 1, mobility: 2, utility: 1 },
    lanes: {
      middle: { rank: 1, tier: 2, tierLabel: 'S', wr: 52, delta: 0.5, pr: 5, br: 2, pctLane: 90, games: 100000 },
    },
    mainLane: 'middle',
    imageKey: name,
    ...overrides,
  };
}

function syntheticData(champions, matchups = {}) {
  return {
    champions,
    matchups,
    lanes: { middle: { label: 'MID', avgWr: 51.5 } },
    avgWr: 51.5,
    tierLabels: [],
  };
}

test('un matchup favorable améliore le score du candidat', () => {
  const a = syntheticChampion(1, 'Alpha');
  const b = syntheticChampion(2, 'Beta');
  const engine = createEngine(syntheticData([a, b], { 1: { middle: { 2: [2.5, 5000] } } }));
  const draft = {
    myRole: 'middle',
    allies: [],
    enemies: [{ cellId: 5, role: 'middle', championId: 2 }],
    bans: { allies: [], enemies: [] },
  };
  const picks = engine.recommendPicks({ draft, pool: [1] });
  assert.equal(picks.length, 1);
  assert.ok(picks[0].components.matchup > 55, `matchup=${picks[0].components.matchup}`);
  assert.ok(picks[0].reasons.some((reason) => reason.text.includes('Bon matchup contre Beta')));
});

test('un matchup inversé est bien retourné', () => {
  const a = syntheticChampion(1, 'Alpha');
  const b = syntheticChampion(2, 'Beta');
  const engine = createEngine(syntheticData([a, b], { 2: { middle: { 1: [2, 1000] } } }));
  assert.equal(engine.matchup(1, 'middle', 2).d, -2);
});

test('le filtre méta exclut les picks hors de leur rôle principal', () => {
  const metaPick = syntheticChampion(1, 'Meta');
  const offPick = syntheticChampion(2, 'Off', {
    lanes: {
      middle: { rank: 2, tier: 3, tierLabel: 'B', wr: 53, delta: 1, pr: 0.5, br: 0, pctLane: 10, games: 20000 },
    },
  });
  const engine = createEngine(syntheticData([metaPick, offPick]));
  const draft = { myRole: 'middle', allies: [], enemies: [], bans: { allies: [], enemies: [] } };
  const ids = (offMeta) => engine.recommendPicks({ draft, pool: [1, 2], limit: 10, offMeta })
    .map((pick) => pick.id).sort((a, b) => a - b);
  assert.deepEqual(ids(false), [1]);
  assert.deepEqual(ids(true), [1, 2]);
});

test('les champions bannis, pickés ou hors pool sont exclus', () => {
  const a = syntheticChampion(1, 'Alpha');
  const b = syntheticChampion(2, 'Beta');
  const c = syntheticChampion(3, 'Gamma');
  const engine = createEngine(syntheticData([a, b, c]));
  const draft = {
    myRole: 'middle',
    allies: [{ cellId: 0, role: 'top', championId: 99 }],
    enemies: [{ cellId: 5, role: 'middle', championId: 2 }],
    bans: { allies: [3], enemies: [] },
  };
  const picks = engine.recommendPicks({ draft, pool: [1, 2, 3], limit: 10 });
  assert.deepEqual(picks.map((pick) => pick.id), [1]);
});

test('les bans ciblent les counters de la pré-sélection', () => {
  const picked = syntheticChampion(1, 'Alpha');
  const counter = syntheticChampion(2, 'Beta');
  const engine = createEngine(syntheticData([picked, counter], { 2: { middle: { 1: [3, 1200] } } }));
  const bans = engine.recommendBans({
    draft: {
      myRole: 'middle',
      allies: [{ cellId: 2, role: 'middle', championId: 0, pickIntent: 1, isMe: true }],
      enemies: [{ cellId: 5, role: 'middle', championId: 0 }],
      bans: { allies: [], enemies: [] },
    },
    myPickIds: [],
  });
  assert.equal(bans[0].id, 2);
  assert.match(bans[0].reasons[0], /Counter votre Alpha/);
  assert.equal(bans[0].protects?.id, 1);
  assert.ok(!bans.some((ban) => ban.id === 1), 'le pré-pick ne doit jamais être banni');
});

test('un ban sans counter crédible n’affirme pas protéger la pré-sélection', () => {
  const picked = syntheticChampion(1, 'Alpha');
  const other = syntheticChampion(2, 'Beta');
  const engine = createEngine(syntheticData([picked, other], { 2: { middle: { 1: [0.2, 5000] } } }));
  const bans = engine.recommendBans({
    draft: {
      myRole: 'middle',
      allies: [{ cellId: 2, role: 'middle', championId: 0, pickIntent: 1, isMe: true }],
      enemies: [{ cellId: 5, role: 'middle', championId: 0 }],
      bans: { allies: [], enemies: [] },
    },
    myPickIds: [],
  });
  assert.ok(bans.length > 0);
  assert.equal(bans[0].protects, null);
  assert.ok(!bans[0].reasons.some((reason) => String(reason).includes('Counter votre Alpha')));
});

test('les bans sont vides quand tous les rôles adverses sont verrouillés', () => {
  const a = syntheticChampion(1, 'Alpha');
  const b = syntheticChampion(2, 'Beta');
  const engine = createEngine(syntheticData([a, b]));
  const bans = engine.recommendBans({
    draft: {
      myRole: 'middle',
      allies: [],
      enemies: [{ cellId: 5, role: 'middle', championId: 2 }],
      bans: { allies: [], enemies: [] },
    },
    myPickIds: [],
  });
  assert.equal(bans.length, 0);
});

test('les bans ciblent un rôle adverse encore ouvert', () => {
  const a = syntheticChampion(1, 'Alpha');
  const b = syntheticChampion(2, 'Beta');
  const engine = createEngine(syntheticData([a, b]));
  const bans = engine.recommendBans({
    draft: {
      myRole: 'middle',
      allies: [{ cellId: 0, role: 'top', championId: 2 }],
      enemies: [{ cellId: 5, role: 'middle', championId: 0 }],
      bans: { allies: [], enemies: [] },
    },
    myPickIds: [2],
  });
  assert.ok(bans.length > 0);
  assert.equal(bans[0].role, 'middle');
});

test('le hover du joueur local reste évalué', () => {
  const a = syntheticChampion(1, 'Alpha');
  const b = syntheticChampion(2, 'Beta');
  const engine = createEngine(syntheticData([a, b]));
  const draft = {
    myRole: 'middle',
    allies: [{ cellId: 2, role: 'middle', championId: 0, pickIntent: 1, isMe: true }],
    enemies: [{ cellId: 5, role: 'middle', championId: 2 }],
    bans: { allies: [], enemies: [] },
  };
  const picks = engine.recommendPicks({ draft, pool: [1] });
  assert.deepEqual(picks.map((pick) => pick.id), [1]);
});

test('les recommandations réelles sont cohérentes sur un draft de démo', () => {
  const engine = createEngine(meta);
  const draft = {
    myRole: 'middle',
    allies: [
      { cellId: 0, role: 'top', championId: 875 },
      { cellId: 1, role: 'jungle', championId: 254 },
      { cellId: 2, role: 'middle', championId: 0 },
      { cellId: 3, role: 'bottom', championId: 0, pickIntent: 222 },
      { cellId: 4, role: 'utility', championId: 0 },
    ],
    enemies: [
      { cellId: 5, role: 'top', championId: 266 },
      { cellId: 6, role: 'jungle', championId: 64 },
      { cellId: 7, role: 'middle', championId: 103 },
      { cellId: 8, role: 'bottom', championId: 202 },
      { cellId: 9, role: 'utility', championId: 412 },
    ],
    bans: { allies: [157, 238], enemies: [24, 8] },
  };
  const pool = meta.champions.map((champion) => champion.id);
  const result = engine.analyzeDraft({ draft, pool });
  const unavailable = new Set([875, 254, 266, 64, 103, 202, 412, 157, 238, 24, 8, 222]);

  assert.equal(result.picks.length, 6);
  for (const pick of result.picks) {
    assert.equal(pick.role, 'middle');
    assert.ok(!unavailable.has(pick.id), `${pick.name} ne devrait pas être proposé`);
    assert.ok(Number.isFinite(pick.score) && pick.score >= 0 && pick.score <= 100);
    assert.ok(Number.isFinite(pick.impact) && pick.impact >= -2.5 && pick.impact <= 2.5);
    assert.ok(pick.impactBreakdown && typeof pick.impactBreakdown.matchup === 'number');
    assert.ok(pick.reasons.length > 0);
    assert.equal(typeof pick.components.matchup, 'number');
  }
  assert.deepEqual(result.picks.map((pick) => pick.id), engine.analyzeDraft({ draft, pool }).picks.map((pick) => pick.id));
  const full = engine.analyzeDraft({ draft, pool, limit: 200 });
  assert.ok(full.picks.length > 6, `liste complète trop courte: ${full.picks.length}`);
  assert.equal(result.bans.length, 0);
  assert.ok(result.winEstimate.blue + result.winEstimate.red === 100);
  assert.equal(result.winEstimate.blue + result.winEstimate.red, 100);
  assert.ok(result.winEstimate.blue >= 0 && result.winEstimate.blue <= 100);
  assert.ok(result.analysis.allies.known === 2);
  assert.ok(result.analysis.needs.includes('Dégâts magiques'));
});


test('la maîtrise ne modifie pas le classement des picks', () => {
  const engine = createEngine(meta);
  const draft = {
    myRole: 'middle',
    allies: [{ cellId: 2, role: 'middle', championId: 0, isMe: true }],
    enemies: [],
    bans: { allies: [], enemies: [] },
  };
  const pool = meta.champions.map((champion) => champion.id);
  const base = engine.analyzeDraft({ draft, pool, limit: 200 }).picks.map((pick) => pick.id);
  const withMastery = engine.analyzeDraft({
    draft,
    pool,
    limit: 200,
    mastery: { 134: { points: 9_000_000, level: 100 } },
  }).picks.map((pick) => pick.id);
  assert.deepEqual(withMastery, base);
});
