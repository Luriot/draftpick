/** Rôles de draft, ordre et libellés partagés. */

export const ROLES = ['top', 'jungle', 'middle', 'bottom', 'support'];

export const ROLE_LABELS = {
  top: 'TOP',
  jungle: 'JGL',
  middle: 'MID',
  bottom: 'BOT',
  support: 'SUP',
};

export const ROLE_NAMES = {
  top: 'Top',
  jungle: 'Jungle',
  middle: 'Mid',
  bottom: 'Bot',
  support: 'Support',
};

export function normalizeRole(value) {
  const role = String(value || '').toLowerCase();
  return ROLES.includes(role) ? role : null;
}
