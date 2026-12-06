/** Inférence des rôles adverses à partir des distributions de lanes. */
import { ROLES, ROLE_LABELS, normalizeRole } from './roles.mjs';

const PRIOR = 0.004;

function championOf(fighter, byId) {
  const id = Number(fighter.championId || fighter.pickIntent || 0);
  return id ? byId.get(id) || null : null;
}

function roleProbabilities(champion) {
  const raw = {};
  let total = 0;
  for (const role of ROLES) {
    const lane = champion?.lanes?.[role];
    const value = lane && Number.isFinite(Number(lane.pctLane))
      ? Math.max(Number(lane.pctLane) / 100, PRIOR)
      : PRIOR;
    raw[role] = value;
    total += value;
  }
  if (!champion || total <= 0) {
    return Object.fromEntries(ROLES.map((role) => [role, 1 / ROLES.length]));
  }
  return Object.fromEntries(ROLES.map((role) => [role, raw[role] / total]));
}

function assignments(items, roles, onScore) {
  let best = null;
  let bestScore = -Infinity;

  function walk(index, remaining, picked, score) {
    if (index >= items.length) {
      if (score > bestScore) {
        bestScore = score;
        best = [...picked];
      }
      return;
    }
    for (const role of remaining) {
      const item = items[index];
      const p = item.probabilities[role] || PRIOR;
      walk(
        index + 1,
        remaining.filter((candidate) => candidate !== role),
        [...picked, role],
        score + Math.log(p + 1e-6),
      );
    }
    if (remaining.length < items.length - index) {
      // Pas assez de rôles libres pour tous les champions : on laisse les
      // suivants sans rôle.
      if (score > bestScore) {
        bestScore = score;
        best = [...picked];
      }
    }
  }

  walk(0, roles, [], 0);
  return { roles: best || [], score: bestScore };
}

/**
 * @param {Array} fighters liste ennemie normalisée
 * @param {Map<number, object>} byId champions du palier courant
 * @param {Record<string, string>} overrides map cellId -> role
 */
export function inferEnemyRoles(fighters, byId, overrides = {}) {
  const entries = (fighters || []).map((fighter) => {
    const champion = championOf(fighter, byId);
    const probabilities = roleProbabilities(champion);
    const manualRole = normalizeRole(overrides?.[fighter.cellId]);
    const candidates = [...ROLES]
      .map((role) => ({ role, probability: Math.round(probabilities[role] * 100) / 100 }))
      .sort((a, b) => b.probability - a.probability)
      .slice(0, 3);

    return {
      fighter,
      champion,
      probabilities,
      candidates,
      manualRole,
      role: null,
      source: 'unknown',
      confidence: 0,
    };
  });

  const active = entries.filter((entry) => entry.champion);
  const usedRoles = new Set();
  const pinned = [];

  for (const entry of active) {
    if (entry.manualRole && !usedRoles.has(entry.manualRole)) {
      entry.role = entry.manualRole;
      entry.source = 'manual';
      entry.confidence = 1;
      usedRoles.add(entry.manualRole);
      pinned.push(entry);
    }
  }

  const freeEntries = active.filter((entry) => !entry.role);
  const freeRoles = ROLES.filter((role) => !usedRoles.has(role));
  const result = assignments(freeEntries, freeRoles, () => 0);
  result.roles.forEach((role, index) => {
    const entry = freeEntries[index];
    if (!entry) return;
    entry.role = role;
    entry.source = 'inferred';
    entry.confidence = Math.round((entry.probabilities[role] || 0) * 100) / 100;
  });

  return {
    entries: entries.map((entry) => ({
      cellId: entry.fighter.cellId,
      championId: Number(entry.fighter.championId || entry.fighter.pickIntent || 0) || null,
      championName: entry.champion?.name || null,
      role: entry.role,
      roleLabel: entry.role ? ROLE_LABELS[entry.role] : null,
      source: entry.source,
      confidence: entry.confidence,
      candidates: entry.candidates,
    })),
    usedRoles: [...usedRoles, ...result.roles],
    openRoles: ROLES.filter((role) => !usedRoles.has(role) && !result.roles.includes(role)),
  };
}
