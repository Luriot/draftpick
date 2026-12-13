import assert from 'node:assert/strict';
import test from 'node:test';
import { orderByRoleSlots } from '../src/teamOrder.mjs';

test('les ennemis connus occupent leur colonne de rôle', () => {
  const fighters = [
    { cellId: 5, role: 'support' },
    { cellId: 6, role: null },
    { cellId: 7, role: 'jungle' },
    { cellId: 8, role: null },
    { cellId: 9, role: null },
  ];
  assert.deepEqual(orderByRoleSlots(fighters).map((f) => f.cellId), [6, 7, 8, 9, 5]);
});

test('les rôles inconnus remplissent les colonnes libres dans l’ordre des cellules', () => {
  const fighters = [
    { cellId: 5, role: null },
    { cellId: 6, role: 'middle' },
    { cellId: 7, role: null },
    { cellId: 8, role: 'bottom' },
    { cellId: 9, role: null },
  ];
  assert.deepEqual(orderByRoleSlots(fighters).map((f) => f.cellId), [5, 7, 6, 8, 9]);
});
