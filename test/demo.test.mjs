import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildDemoSession,
  DEMO_DURATION,
  DEMO_MY_PICK,
  DEMO_PICKS,
  DEMO_BANS,
} from '../src/demo.mjs';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const meta = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'meta.json'), 'utf8'));
const known = new Set(meta.champions.map((champion) => champion.id));

const flat = (session) => session.actions.flat();
const pickOf = (session, cellId) => [...session.myTeam, ...session.theirTeam].find((player) => player.cellId === cellId);
const active = (session, cellId) => flat(session).find((action) => action.actorCellId === cellId && action.isInProgress);

test('la démo commence en préparation, sans pick ni ban', () => {
  const { session, info } = buildDemoSession(0);
  assert.equal(session.timer.phase, 'PLANNING');
  assert.equal(info.completed, false);
  assert.ok(session.timer.adjustedTimeLeftInPhase > 0);
  assert.deepEqual(session.bans.myTeamBans, []);
  assert.deepEqual(session.bans.theirTeamBans, []);
  for (const player of [...session.myTeam, ...session.theirTeam]) {
    assert.equal(player.championId, 0);
    if (player.cellId === 2) assert.equal(player.championPickIntent, 711);
    else assert.equal(player.championPickIntent, 0);
  }
  assert.equal(flat(session).some((action) => action.isInProgress), false);
});

test('les bans sont simultanés et le joueur local ban en même temps', () => {
  const { session } = buildDemoSession(5_500);
  assert.equal(session.timer.phase, 'BAN_PHASE');
  assert.equal(active(session, 2)?.type, 'ban');
  assert.equal(active(session, 7)?.type, 'ban');

  const afterMine = buildDemoSession(6_950).session;
  assert.equal(active(afterMine, 2), undefined);
  assert.ok(afterMine.bans.myTeamBans.includes(8));
});

test('les picks suivent l’ordre standard et passent par le hover', () => {
  const { session } = buildDemoSession(12_100);
  assert.equal(session.timer.phase, 'PICK_PHASE');
  assert.equal(active(session, 0)?.type, 'pick');
  assert.equal(pickOf(session, 0).championId, 0);
  assert.equal(pickOf(session, 0).championPickIntent, 875);

  const locked = buildDemoSession(16_500).session;
  assert.equal(pickOf(locked, 0).championId, 875);
  assert.equal(pickOf(locked, 0).championPickIntent, 0);
  assert.equal(active(locked, 0), undefined);
});

test("les hovers adverses restent cachés jusqu'au lock", () => {
  const hover = buildDemoSession(DEMO_PICKS[1].start).session;
  assert.equal(pickOf(hover, 5).championId, 0);
  assert.equal(pickOf(hover, 5).championPickIntent, 0);

  const locked = buildDemoSession(DEMO_PICKS[1].lockAt).session;
  assert.equal(pickOf(locked, 5).championId, 266);
});

test('le joueur local a son tour, puis son pick est verrouillé', () => {
  const hover = buildDemoSession(DEMO_MY_PICK.start).session;
  assert.equal(active(hover, 2)?.type, 'pick');
  assert.equal(pickOf(hover, 2).championId, 0);
  assert.equal(pickOf(hover, 2).championPickIntent, 711);

  const locked = buildDemoSession(DEMO_MY_PICK.lockAt).session;
  assert.equal(pickOf(locked, 2).championId, 711);
  assert.equal(active(locked, 2), undefined);
});

test('la démo se termine avec 10 picks, 10 bans et aucune collisions', () => {
  const { session, info } = buildDemoSession(DEMO_DURATION);
  assert.equal(info.completed, true);
  assert.equal(session.timer.phase, 'FINALIZATION');
  assert.equal(flat(session).filter((action) => action.type === 'pick' && action.completed).length, 10);
  assert.equal(session.bans.myTeamBans.length, 5);
  assert.equal(session.bans.theirTeamBans.length, 5);

  const picks = [...session.myTeam, ...session.theirTeam].map((player) => player.championId);
  const bans = [...session.bans.myTeamBans, ...session.bans.theirTeamBans];
  assert.equal(new Set(picks).size, 10);
  assert.equal(new Set(bans).size, 10);
  for (const id of [...picks, ...bans]) assert.ok(known.has(id), `champion inconnu: ${id}`);
  for (const ban of bans) assert.ok(!picks.includes(ban), `champion pické et banni: ${ban}`);

  // Au-delà de la durée, l'état reste figé sur la fin de draft.
  const capped = buildDemoSession(10 * 60 * 1000);
  assert.equal(capped.info.completed, true);
  assert.deepEqual(capped.session.myTeam, session.myTeam);
});

test('le timer de démo correspond à la durée réelle de l action', () => {
  const pick = DEMO_PICKS[1];
  const atStart = buildDemoSession(pick.start).session.timer;
  assert.equal(atStart.totalTimeInPhase, pick.end - pick.start);
  assert.equal(atStart.adjustedTimeLeftInPhase, pick.end - pick.start);
  const later = buildDemoSession(pick.start + 1_000).session.timer;
  assert.equal(later.adjustedTimeLeftInPhase, pick.end - pick.start - 1_000);
  const ban = buildDemoSession(6_000).session.timer;
  assert.equal(ban.totalTimeInPhase, 7_000);
});

test('les listes de picks/bans exportées correspondent aux ids attendus', () => {
  assert.equal(DEMO_PICKS.length, 10);
  assert.equal(DEMO_BANS.length, 10);
  assert.equal(DEMO_MY_PICK.cellId, 2);
});
