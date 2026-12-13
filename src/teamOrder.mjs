import { ROLES } from './roles.mjs';

/**
 * Ordonne l'équipe adverse dans les 5 colonnes de rôle, même quand l'inférence
 * est partielle : les rôles connus vont à leur place, les autres remplissent
 * les colonnes libres dans l'ordre des cellules. Évite l'effet « compacté à
 * gauche » où un jungler apparaissait dans la colonne top.
 */
export function orderByRoleSlots(fighters = []) {
  const slots = new Array(ROLES.length).fill(null);
  const rest = [];
  for (const fighter of fighters) {
    const index = ROLES.indexOf(fighter.role);
    if (index >= 0 && !slots[index]) slots[index] = fighter;
    else rest.push(fighter);
  }
  rest.sort((a, b) => (a.cellId ?? 0) - (b.cellId ?? 0));
  for (let i = 0; i < slots.length; i++) {
    if (!slots[i]) slots[i] = rest.shift() || null;
  }
  return slots.filter(Boolean);
}
