/**
 * Bans d'une session de champ select.
 *
 * Le LCU expose les bans dans `bans.myTeamBans`/`theirTeamBans` (nombres) et
 * dans les actions de type `ban`. Selon le client, l'un des deux peut être vide
 * ou contenir des objets : on accepte toutes les formes rencontrées.
 */

function banId(entry) {
  if (typeof entry === 'number') return Number.isInteger(entry) && entry > 0 ? entry : 0;
  if (typeof entry === 'string' && /^\d+$/.test(entry)) return Number(entry);
  if (entry && typeof entry === 'object') {
    return banId(entry.championId ?? entry.id ?? entry.champion ?? 0);
  }
  return 0;
}

export function collectBans(session, actions = []) {
  const allies = new Set();
  const enemies = new Set();
  const add = (target, entry) => {
    const id = banId(entry);
    if (id) target.add(id);
  };

  for (const entry of session?.bans?.myTeamBans || []) add(allies, entry);
  for (const entry of session?.bans?.theirTeamBans || []) add(enemies, entry);

  for (const action of actions) {
    if (action?.type !== 'ban' || action.isInProgress) continue;
    const isAlly = action.isAllyAction ?? (Number(action.actorCellId) < 5);
    add(isAlly ? allies : enemies, action);
  }

  return { allies: [...allies], enemies: [...enemies] };
}
