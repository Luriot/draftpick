/** Rang du joueur, palier de stats et parsing des réponses LCU. */

export const RANK_LABELS = {
  IRON: 'Fer',
  BRONZE: 'Bronze',
  SILVER: 'Argent',
  GOLD: 'Or',
  PLATINUM: 'Platine',
  EMERALD: 'Émeraude',
  DIAMOND: 'Diamant',
  MASTER: 'Maître',
  GRANDMASTER: 'Grand Maître',
  CHALLENGER: 'Challenger',
};

export const BRACKET_LABELS = {
  iron: 'Fer',
  bronze: 'Bronze',
  silver: 'Argent',
  gold: 'Or',
  platinum: 'Platine',
  emerald: 'Émeraude',
  diamond: 'Diamant',
  master: 'Maître',
  grandmaster: 'Grand Maître',
  challenger: 'Challenger',
  emerald_plus: 'Émeraude+',
};

export const BRACKETS = Object.keys(BRACKET_LABELS);

const RANK_TO_BRACKET = {
  IRON: 'iron',
  BRONZE: 'bronze',
  SILVER: 'silver',
  GOLD: 'gold',
  PLATINUM: 'platinum',
  EMERALD: 'emerald',
  DIAMOND: 'diamond',
  MASTER: 'master',
  GRANDMASTER: 'grandmaster',
  CHALLENGER: 'challenger',
};

/** Palier de stats Lolalytics correspondant au rang Riot. */
export function bracketForRank(rank) {
  if (!rank?.tier) return 'emerald_plus';
  return RANK_TO_BRACKET[String(rank.tier).toUpperCase()] || 'emerald_plus';
}

export function shortRank(rank) {
  if (!rank?.tier || String(rank.tier).toUpperCase() === 'UNRANKED') return 'Non classé';
  const tier = RANK_LABELS[String(rank.tier).toUpperCase()] || rank.tier;
  return rank.division ? `${tier} ${String(rank.division).toUpperCase()}` : tier;
}

export function fullRank(rank) {
  if (!rank?.tier || String(rank.tier).toUpperCase() === 'UNRANKED') return 'Non classé';
  const base = shortRank(rank);
  return rank.leaguePoints != null ? `${base} · ${rank.leaguePoints} LP` : base;
}

/**
 * Extrait la file RANKED_SOLO_5x5 d'une réponse LCU (plusieurs formes possibles).
 * @returns {null | {tier:string, division:string, leaguePoints:number|null, wins:number|null, losses:number|null}}
 */
export function parseRankedStats(raw) {
  if (!raw || typeof raw !== 'object') return null;

  function readQueue(value, queueHint = null, depth = 0) {
    if (!value || typeof value !== 'object' || depth > 6) return null;
    if (Array.isArray(value)) {
      for (const item of value) {
        const found = readQueue(item, queueHint, depth + 1);
        if (found) return found;
      }
      return null;
    }

    const queueType = value.queueType || queueHint;
    if (queueType === 'RANKED_SOLO_5x5' && value.tier) {
      const tier = String(value.tier).toUpperCase();
      if (tier !== 'UNRANKED' && tier !== 'NONE') {
        return {
          tier,
          division: value.division ? String(value.division).toUpperCase() : '',
          leaguePoints: Number.isFinite(Number(value.leaguePoints)) ? Number(value.leaguePoints) : null,
          wins: Number.isFinite(Number(value.wins)) ? Number(value.wins) : null,
          losses: Number.isFinite(Number(value.losses)) ? Number(value.losses) : null,
        };
      }
    }

    for (const [key, child] of Object.entries(value)) {
      const hint = key === 'RANKED_SOLO_5x5' ? key : queueHint;
      const found = readQueue(child, hint, depth + 1);
      if (found) return found;
    }
    return null;
  }

  return readQueue(raw);
}
