import test from 'node:test';
import assert from 'node:assert/strict';
import { majorMinor, patchCheck } from '../src/version.mjs';

test('majorMinor extrait le patch', () => {
  assert.equal(majorMinor('16.23.1.4567890'), '16.23');
  assert.equal(majorMinor('16.23'), '16.23');
  assert.equal(majorMinor('inconnu'), null);
});

test('le client est prioritaire sur le dernier patch public', () => {
  const check = patchCheck('16.23', '16.23.1.42', '16.24.1');
  assert.equal(check.outdated, false);
  assert.equal(check.clientPatch, '16.23');
  assert.equal(check.targetPatch, '16.23');
});

test('détecte un client en avance sur le snapshot', () => {
  const check = patchCheck('16.23', '16.24.1.42', '16.24.1');
  assert.equal(check.outdated, true);
  assert.match(check.message, /client 16\.24/);
});

test('utilise le dernier patch public si le client est inconnu', () => {
  const check = patchCheck('16.23', null, '16.24.1');
  assert.equal(check.outdated, true);
  assert.match(check.message, /dernier patch 16\.24/);
});

test('sans version connue, pas de fausse alerte', () => {
  assert.equal(patchCheck('16.23', null, null).outdated, false);
});
