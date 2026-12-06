import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { createEngine } from '../src/engine.mjs';

const data = JSON.parse(fs.readFileSync(new URL('../data/meta.json', import.meta.url), 'utf8'));
const pack = JSON.parse(fs.readFileSync(new URL('../data/rank-matchups/platinum.json', import.meta.url), 'utf8'));

test('le pack de matchups Platine correspond au snapshot courant', () => {
  assert.equal(pack.bracket, 'platinum');
  assert.equal(pack.patch, data.patch);
  assert.ok(Object.keys(pack.matchups).length > 50);
});

test('le moteur utilise les deltas du pack Platine quand ils existent', () => {
  let found = null;
  for (const [championId, lanes] of Object.entries(pack.matchups)) {
    for (const [lane, entry] of Object.entries(lanes)) {
      for (const [opponentId, value] of Object.entries(entry)) {
        const base = data.matchups?.[championId]?.[lane]?.[opponentId];
        if (base && base[0] !== value[0]) { found = { championId, lane, opponentId }; break; }
      }
      if (found) break;
    }
    if (found) break;
  }
  assert.ok(found, 'au moins un matchup doit différer du baseline');
  const engineBase = createEngine(data);
  const enginePlat = createEngine({ ...data, matchups: pack.matchups });
  const base = engineBase.matchup(Number(found.championId), found.lane, Number(found.opponentId));
  const plat = enginePlat.matchup(Number(found.championId), found.lane, Number(found.opponentId));
  assert.ok(base && plat);
  assert.notEqual(base.d, plat.d);
});
