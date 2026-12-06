/** Comparaison de versions de patch, sans dépendance. */

export function majorMinor(version) {
  const match = String(version || '').match(/(\d+)\.(\d+)/);
  return match ? `${match[1]}.${match[2]}` : null;
}

/**
 * Construit l'état du contrôle de patch.
 * Le client (s'il est ouvert) est prioritaire sur le dernier patch public.
 */
export function patchCheck(snapshotVersion, clientVersion, publicVersion) {
  const snapshot = majorMinor(snapshotVersion) || String(snapshotVersion || 'inconnu');
  const client = majorMinor(clientVersion);
  const latest = majorMinor(publicVersion);
  const target = client || latest;
  const outdated = Boolean(target && snapshot !== 'inconnu' && target !== snapshot);
  return {
    snapshotPatch: snapshot,
    clientPatch: client,
    latestPatch: latest,
    targetPatch: target,
    outdated,
    message: outdated
      ? `Stats ${snapshot} · ${client ? 'client' : 'dernier patch'} ${target}`
      : null,
  };
}
