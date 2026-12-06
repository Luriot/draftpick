/**
 * Simulation complète d'une champ select (mode démo).
 *
 * Le serveur est sans état : `buildDemoSession(t)` reconstruit la session LCU
 * à partir du temps écoulé `t` (ms). Le client envoie son temps écoulé, ce qui
 * permet de rejouer la démo sans stocker d'état côté serveur.
 *
 * Déroulé (durées accélérées mais séquence réelle) :
 *   préparation → bans simultanés (10) → picks (B1 R1 R2 B2 B3 R3 R4 B4 B5 R5)
 *   → finalisation.
 * Le joueur local est le mid de l'équipe bleue (cellId 2), pick n°9.
 */

export const DEMO_SUMMONER = {
  gameName: 'Invité',
  tagLine: 'DEMO',
  level: 405,
  profileIconId: 7180,
};

export const DEMO_RANK = {
  queueType: 'RANKED_SOLO_5x5',
  tier: 'GOLD',
  division: 'II',
  leaguePoints: 48,
  wins: 37,
  losses: 31,
};

export const DEMO_MASTERY = {
  134: { points: 1_240_000, level: 121 }, // Syndra
  45: { points: 480_000, level: 84 },    // Veigar
  711: { points: 210_000, level: 45 },   // Vex
  112: { points: 900_000, level: 100 },  // Viktor
  103: { points: 300_000, level: 70 },   // Ahri
  245: { points: 60_000, level: 22 },    // Ekko
  61: { points: 150_000, level: 31 },    // Orianna
  101: { points: 100_000, level: 28 },   // Xerath
  13: { points: 70_000, level: 19 },     // Ryze
  69: { points: 50_000, level: 17 },     // Cassiopeia
  238: { points: 800_000, level: 93 },   // Zed (banni)
};

const PLANNING_MS = 5_000;
const BAN_START = PLANNING_MS;
const BAN_END = 12_000;
const PICK_START = BAN_END;
const BAN_PHASE_TIMER = 30_000;
const PICK_TIMER = 30_000;
const FINALIZATION_MS = 8_000;

const ROLES = {
  top: 'top',
  jungle: 'jungle',
  middle: 'middle',
  bottom: 'bottom',
  utility: 'utility',
};

const PLAYERS = [
  // équipe bleue
  { cellId: 0, team: 1, role: 'top', summonerId: 1001 },
  { cellId: 1, team: 1, role: 'jungle', summonerId: 1002 },
  { cellId: 2, team: 1, role: 'middle', summonerId: 1003 },
  { cellId: 3, team: 1, role: 'bottom', summonerId: 1004 },
  { cellId: 4, team: 1, role: 'utility', summonerId: 1005 },
  // équipe rouge
  { cellId: 5, team: 2, role: 'top', summonerId: 2001 },
  { cellId: 6, team: 2, role: 'jungle', summonerId: 2002 },
  { cellId: 7, team: 2, role: 'middle', summonerId: 2003 },
  { cellId: 8, team: 2, role: 'bottom', summonerId: 2004 },
  { cellId: 9, team: 2, role: 'utility', summonerId: 2005 },
];

/** Un ban par joueur, en simultané. */
const BANS = [
  { cellId: 0, championId: 157, at: 5_900 }, // Yasuo
  { cellId: 1, championId: 238, at: 6_400 }, // Zed
  { cellId: 2, championId: 8, at: 6_900 },   // Vladimir (le joueur local, counter de Vex)
  { cellId: 3, championId: 233, at: 7_400 }, // Briar
  { cellId: 4, championId: 901, at: 7_900 }, // Smolder
  { cellId: 5, championId: 24, at: 8_400 },  // Jax
  { cellId: 6, championId: 910, at: 8_900 }, // Hwei
  { cellId: 7, championId: 897, at: 9_400 }, // K'Sante
  { cellId: 8, championId: 893, at: 9_900 }, // Aurora
  { cellId: 9, championId: 799, at: 10_400 },// Ambessa
];

const DEFAULT_TURN_MS = 4_700;   // 4,2 s de hover + 0,5 s de battement
const MY_TURN_MS = 10_500;       // le joueur local a plus de temps pour lire
const DEFAULT_LOCK_MS = 4_200;
const MY_LOCK_MS = 10_000;

/**
 * Ordre standard solo/duo : B1 R1 R2 B2 B3 R3 R4 B4 B5 R5.
 * Le joueur local (cellId 2) est B5, pick n°9 : il voit la draft adverse avant de choisir.
 */
const PICKS = [
  { cellId: 0, role: 'top', championId: 875 },     // B1 Sett
  { cellId: 5, role: 'top', championId: 266 },     // R1 Aatrox
  { cellId: 6, role: 'jungle', championId: 64 },   // R2 Lee Sin
  { cellId: 1, role: 'jungle', championId: 254 },  // B2 Vi
  { cellId: 4, role: 'utility', championId: 497 }, // B3 Rakan
  { cellId: 7, role: 'middle', championId: 103 },  // R3 Ahri
  { cellId: 8, role: 'bottom', championId: 202 },  // R4 Jhin
  { cellId: 3, role: 'bottom', championId: 222 },  // B4 Jinx
  { cellId: 2, role: 'middle', championId: 711 },  // B5 Vex (joueur local)
  { cellId: 9, role: 'utility', championId: 412 }, // R5 Thresh
];

let cursor = PICK_START;
const PICK_TURNS = PICKS.map((pick) => {
  const mine = pick.cellId === 2;
  const duration = mine ? MY_TURN_MS : DEFAULT_TURN_MS;
  const lockMs = mine ? MY_LOCK_MS : DEFAULT_LOCK_MS;
  const turn = {
    ...pick,
    start: cursor,
    lockAt: cursor + lockMs,
    end: cursor + duration,
  };
  cursor += duration;
  return turn;
});

const PICKS_END = cursor;
export const DEMO_DURATION = PICKS_END + FINALIZATION_MS;
export const DEMO_MY_PICK = PICK_TURNS.find((turn) => turn.cellId === 2);
export const DEMO_BANS = BANS;
export const DEMO_PICKS = PICK_TURNS;

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

/**
 * Construit la session LCU + les métadonnées de progression pour `elapsedMs`.
 * @returns {{ session: object, info: { elapsedMs: number, durationMs: number, completed: boolean } }}
 */
export function buildDemoSession(elapsedMs) {
  const t = clamp(Number(elapsedMs) || 0, 0, DEMO_DURATION);
  const completed = t >= DEMO_DURATION;
  const phase = phaseAt(t);

  const banCompleted = new Map();
  for (const ban of BANS) {
    if (t >= ban.at || phase === 'PICK_PHASE' || phase === 'FINALIZATION') {
      banCompleted.set(ban.cellId, ban.championId);
    }
  }

  const locked = new Map();
  const hovering = new Map();
  for (const turn of PICK_TURNS) {
    if (t >= turn.lockAt || phase === 'FINALIZATION') locked.set(turn.cellId, turn.championId);
    else if (t >= turn.start) hovering.set(turn.cellId, turn.championId);
  }

  const myPreselect = locked.has(2) ? 0 : 711;
  const myTeam = PLAYERS.filter((p) => p.team === 1).map((p) => ({
    cellId: p.cellId,
    assignedPosition: ROLES[p.role],
    championId: locked.get(p.cellId) || 0,
    // Le joueur local pré-sélectionne Vex dès la préparation.
    championPickIntent: p.cellId === 2 ? (hovering.get(2) || myPreselect) : (hovering.get(p.cellId) || 0),
    summonerId: p.summonerId,
  }));
  const theirTeam = PLAYERS.filter((p) => p.team === 2).map((p) => ({
    cellId: p.cellId,
    assignedPosition: ROLES[p.role],
    championId: locked.get(p.cellId) || 0,
    // Les hovers adverses ne sont pas révélés par le client avant le lock.
    championPickIntent: 0,
    summonerId: p.summonerId,
  }));

  const banActions = BANS.map((ban) => {
    const done = banCompleted.has(ban.cellId);
    return {
      actorCellId: ban.cellId,
      championId: done ? ban.championId : 0,
      type: 'ban',
      completed: done,
      isInProgress: !done && phase === 'BAN_PHASE',
    };
  });

  const pickActions = PICK_TURNS.map((turn) => ({
    actorCellId: turn.cellId,
    championId: locked.has(turn.cellId) && t >= turn.lockAt ? turn.championId : 0,
    type: 'pick',
    completed: locked.has(turn.cellId) && t >= turn.lockAt,
    isInProgress: phase === 'PICK_PHASE' && t >= turn.start && t < turn.lockAt,
  }));

  const actions = [banActions, ...pickActions.map((action) => [action])];
  const timer = timerAt(t, phase);

  return {
    session: {
      localPlayerCellId: 2,
      myTeam,
      theirTeam,
      bans: {
        myTeamBans: BANS.filter((ban) => ban.cellId < 5 && banCompleted.has(ban.cellId)).map((ban) => ban.championId),
        theirTeamBans: BANS.filter((ban) => ban.cellId >= 5 && banCompleted.has(ban.cellId)).map((ban) => ban.championId),
        numBans: 10,
      },
      actions,
      timer: {
        phase,
        adjustedTimeLeftInPhase: timer.remaining,
        totalTimeInPhase: timer.total,
        internalNowInEpochMs: Date.now(),
      },
    },
    info: {
      elapsedMs: Math.round(t),
      durationMs: DEMO_DURATION,
      completed,
    },
  };
}

function phaseAt(t) {
  if (t < BAN_START) return 'PLANNING';
  if (t < PICK_START) return 'BAN_PHASE';
  if (t < PICKS_END) return 'PICK_PHASE';
  return 'FINALIZATION';
}

function timerAt(t, phase) {
  if (phase === 'PLANNING') {
    return { remaining: Math.max(0, BAN_START - t), total: PLANNING_MS };
  }
  if (phase === 'BAN_PHASE') {
    return { remaining: Math.max(0, BAN_PHASE_TIMER - (t - BAN_START)), total: BAN_PHASE_TIMER };
  }
  if (phase === 'PICK_PHASE') {
    const turn = PICK_TURNS.find((item) => t >= item.start && t < item.end) || PICK_TURNS[PICK_TURNS.length - 1];
    return { remaining: Math.max(0, PICK_TIMER - (t - turn.start)), total: PICK_TIMER };
  }
  return { remaining: Math.max(0, DEMO_DURATION - t), total: FINALIZATION_MS };
}

