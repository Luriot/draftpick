import assert from 'node:assert/strict';
import test from 'node:test';
import { extractVersion } from '../src/lcu.mjs';

test('extractVersion lit la version du client (chaîne et objet)', () => {
  assert.equal(extractVersion('16.24.1.4093'), '16.24.1.4093');
  assert.equal(extractVersion('  16.24.1.4093  '), '16.24.1.4093');
  assert.equal(extractVersion({ currentVersion: '16.24.1.4093' }), '16.24.1.4093');
  assert.equal(extractVersion({ gameVersion: '16.24.1.4093' }), '16.24.1.4093');
});

test('extractVersion retourne null quand la version est absente', () => {
  assert.equal(extractVersion(null), null);
  assert.equal(extractVersion({}), null);
  assert.equal(extractVersion({ currentVersion: '' }), null);
  assert.equal(extractVersion(42), null);
});
