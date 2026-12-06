import test from 'node:test';
import assert from 'node:assert/strict';
import { inferEnemyRoles } from '../src/enemyRoles.mjs';

function champion(id, name, lanePcts) {
  return {
    id,
    name,
    lanes: Object.fromEntries(Object.entries(lanePcts).map(([role, pctLane]) => [
      role,
      { pctLane, games: 5000 },
    ])),
  };
}

const byId = new Map([
  [1, champion(1, 'Aatrox', { top: 92, jungle: 8 })],
  [2, champion(2, 'Lee Sin', { jungle: 88, top: 12 })],
  [3, champion(3, 'Ahri', { middle: 94, top: 6 })],
  [4, champion(4, 'Jinx', { bottom: 96, middle: 4 })],
  [5, champion(5, 'Thresh', { support: 95, bottom: 5 })],
  [6, champion(6, 'Vex', {})],
]);

function fighter(cellId, championId) {
  return { cellId, championId, isMe: false };
}

test('assigne cinq rôles uniques aux cinq champions', () => {
  const result = inferEnemyRoles([
    fighter(5, 1), fighter(6, 2), fighter(7, 3), fighter(8, 4), fighter(9, 5),
  ], byId);

  assert.deepEqual(result.entries.map((entry) => entry.role).sort(), [
    'bottom', 'jungle', 'middle', 'support', 'top',
  ]);
  assert.ok(result.entries.every((entry) => entry.source === 'inferred'));
  assert.equal(result.openRoles.length, 0);
  assert.ok(result.entries.find((entry) => entry.cellId === 7).confidence > 0.8);
});

test('un override manuel est respecté et les autres rôles se réassignent', () => {
  const result = inferEnemyRoles([
    fighter(5, 1), fighter(6, 2), fighter(7, 3), fighter(8, 4), fighter(9, 5),
  ], byId, { 6: 'top' });

  const lee = result.entries.find((entry) => entry.cellId === 6);
  const aatrox = result.entries.find((entry) => entry.cellId === 5);
  assert.equal(lee.role, 'top');
  assert.equal(lee.source, 'manual');
  assert.equal(aatrox.role, 'jungle');
  assert.equal(aatrox.source, 'inferred');
  assert.equal(new Set(result.entries.map((entry) => entry.role)).size, 5);
});

test('les rôles non couverts restent ouverts', () => {
  const result = inferEnemyRoles([fighter(5, 1), fighter(7, 3)], byId);
  assert.equal(result.openRoles.length, 3);
  assert.ok(result.openRoles.includes('support'));
  assert.equal(result.entries.find((entry) => entry.cellId === 5).role, 'top');
  assert.equal(result.entries.find((entry) => entry.cellId === 7).role, 'middle');
});

test('un champion sans données reçoit un rôle restant avec confiance faible', () => {
  const result = inferEnemyRoles([fighter(6, 6)], byId);
  assert.equal(result.entries[0].source, 'inferred');
  assert.ok(result.entries[0].confidence <= 0.25);
  assert.equal(result.openRoles.length, 4);
});

test('un slot vide reste inconnu', () => {
  const result = inferEnemyRoles([fighter(7, 0)], byId);
  assert.equal(result.entries[0].role, null);
  assert.equal(result.entries[0].source, 'unknown');
  assert.equal(result.openRoles.length, 5);
});

test('deux overrides sur le même rôle ne créent pas de doublon', () => {
  const result = inferEnemyRoles([
    fighter(5, 1), fighter(6, 2), fighter(7, 3),
  ], byId, { 5: 'jungle', 6: 'jungle' });

  const roles = result.entries.map((entry) => entry.role);
  assert.equal(new Set(roles).size, roles.length);
  assert.equal(result.entries.find((entry) => entry.cellId === 5).source, 'manual');
});
