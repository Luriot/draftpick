/**
 * Moteur de recommandation de draft.
 *
 * Entrée : data/meta.json (snapshot stats) + un état de draft normalisé.
 * Sortie : picks classés avec score décomposé, raisons lisibles, analyse des compos,
 *          et bans conseillés.
 *
 * Les picks exposent un impact en points de winrate (matchup / méta / compo),
 * volontairement transparent : chaque dixième affiché doit pouvoir s'expliquer.
 * Le score composite /100 reste disponible pour les usages internes (bans,
 * estimation de compo), pas comme promesse de winrate.
 */

import { ROLES, ROLE_LABELS } from './roles.mjs';
export { ROLE_LABELS } from './roles.mjs';

const TIER_BONUS = {
  'S+': 6, S: 4.5, 'S-': 3, 'A+': 1.5, A: 0, 'A-': -1.5,
  'B+': -3, B: -5, C: -8, D: -10,
};

const WEIGHTS = { meta: 0.3, match: 0.5, team: 0.2 };

// Impact affiché : variation estimée de winrate (points de %) par rapport à un
// pick neutre du rôle. Le matchup pèse le plus, la méta reste minoritaire.
const IMPACT = { matchup: 0.5, meta: 0.3, team: 0.2 };
const IMPACT_NO_MATCHUP = { meta: 0.65, team: 0.35 };
// Part de lane minimale pour considérer un champion comme joué dans son rôle
// (le mode « off-meta » abaisse ce seuil au filtre de rôleFit).
const META_MIN_PCT_LANE = 30;

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const round1 = (v) => Math.round(v * 10) / 10;
const pct = (v) => Math.round(v);

export function createEngine(data) {
  const byId = new Map(data.champions.map((c) => [c.id, c]));
  const laneMeta = data.lanes || {};
  const globalAvgWr = data.avgWr || 51.5;

  // ------------------------------------------------------------ helpers

  function champ(id) {
    return byId.get(Number(id)) || null;
  }

  /** Avantage de `cid` contre `enemyId` dans `lane` : { d, n } avec d > 0 = favorable. */
  function matchup(cid, lane, enemyId) {
    if (!lane) return null;
    const own = data.matchups?.[cid]?.[lane]?.[enemyId];
    if (own) return { d: own[0], n: own[1] };
    const inverse = data.matchups?.[enemyId]?.[lane]?.[cid];
    if (inverse) return { d: -inverse[0], n: inverse[1] };
    return null;
  }

  function laneStats(c, lane) {
    return c.lanes?.[lane] || null;
  }

  function roleOf(fighter) {
    const raw = fighter.role === 'utility' ? 'support' : fighter.role;
    if (ROLES.includes(raw)) return raw;
    const c = champ(fighter.championId);
    return c?.mainLane || 'middle';
  }

  function roleFit(c, role) {
    const lane = laneStats(c, role);
    return { ok: Boolean(lane && lane.games >= 500 && lane.pctLane >= 2.5), lane };
  }

  function metaScore(c, role, lane) {
    if (!lane) return { score: 40, lane: null };
    const avg = laneMeta[role]?.avgWr ?? globalAvgWr;
    const sample = clamp(lane.games / 20000, 0.15, 1);
    const wrDelta = (lane.wr - avg) * 7 * sample;
    const bonus = TIER_BONUS[lane.tierLabel] ?? 0;
    const presence = Math.min(7, lane.pr * 0.35 + lane.br * 0.25);
    return {
      score: clamp(50 + wrDelta + bonus + presence, 5, 95),
      lane,
    };
  }

  function teamProfile(fighters) {
    const known = fighters
      .filter((f) => f.championId)
      .map((f) => ({ fighter: f, c: champ(f.championId) }))
      .filter((x) => x.c);

    const damageScore = { magic: 0, physical: 0 };
    let dur = 0, cc = 0, dmg = 0, util = 0, mob = 0;
    for (const { c } of known) {
      const ps = c.playstyle || {};
      dur += ps.durability ?? 1;
      cc += ps.crowdControl ?? 1;
      dmg += ps.damage ?? 1;
      util += ps.utility ?? 1;
      mob += ps.mobility ?? 1;
      if (c.damageType === 'magic') damageScore.magic++;
      else if (c.damageType === 'physical') damageScore.physical++;
      else { damageScore.magic += 0.5; damageScore.physical += 0.5; }
    }
    const n = known.length;
    const totalDamage = damageScore.magic + damageScore.physical;
    const champions = known.map(({ c, fighter }) => ({
      id: c.id,
      name: c.name,
      role: fighter.role || c.mainLane,
      tags: c.tags,
      damageType: c.damageType,
    }));
    return {
      known: n,
      champions,
      damage: totalDamage
        ? {
            magic: pct((damageScore.magic / totalDamage) * 100),
            physical: pct((damageScore.physical / totalDamage) * 100),
          }
        : null,
      metrics: n
        ? {
            frontline: pct((dur / n / 3) * 100),
            engage: pct((cc / n / 3) * 100),
            damage: pct((dmg / n / 3) * 100),
            utility: pct((util / n / 3) * 100),
            mobility: pct((mob / n / 3) * 100),
          }
        : { frontline: 0, engage: 0, damage: 0, utility: 0, mobility: 0 },
      hasFrontline: known.some(({ c }) => (c.playstyle?.durability ?? 0) >= 2),
      hasEngage: known.some(({ c }) => (c.playstyle?.crowdControl ?? 0) >= 2 && (c.playstyle?.durability ?? 0) >= 1.5),
      hasHypercarry: known.some(({ c }) => c.attackType === 'ranged' && (c.playstyle?.damage ?? 0) >= 2.5 && (c.playstyle?.durability ?? 0) <= 1.2),
      assassins: known.filter(({ c }) => c.tags?.includes('Assassin') || c.classes?.includes('assassin')).length,
      tanks: known.filter(({ c }) => c.tags?.includes('Tank') || c.classes?.includes('tank')).length,
      ranged: known.filter(({ c }) => c.attackType === 'ranged').length,
    };
  }

  function teamNeeds(allyProfile, enemyProfile) {
    const needs = [];
    if (allyProfile.known >= 2) {
      if ((allyProfile.damage?.magic ?? 0) < 40) needs.push('magic');
      if (!allyProfile.hasFrontline) needs.push('frontline');
      if (!allyProfile.hasEngage) needs.push('engage');
      if (allyProfile.hasHypercarry) needs.push('peel');
    }
    if (enemyProfile.assassins >= 2) needs.push('antiAssassin');
    if (enemyProfile.tanks >= 2) needs.push('antiTank');
    return [...new Set(needs)];
  }

  function teamScore(c, role, allyProfile, enemyProfile, needs) {
    const ps = c.playstyle || {};
    const dur = ps.durability ?? 1;
    const cc = ps.crowdControl ?? 1;
    const util = ps.utility ?? 1;
    const dmg = ps.damage ?? 1;
    let score = 50;
    const notes = [];

    const magic = ['magic', 'mixed'].includes(c.damageType);
    const physical = ['physical', 'mixed'].includes(c.damageType);

    if (needs.includes('magic') && magic) {
      score += 13;
      notes.push({ tone: 'good', text: 'Comble le manque de dégâts magiques' });
    }
    if (needs.includes('frontline') && dur >= 2) {
      score += 12;
      notes.push({ tone: 'good', text: 'Apporte un vrai frontline' });
    }
    if (needs.includes('engage') && cc >= 2 && dur >= 1.5) {
      score += 10;
      notes.push({ tone: 'good', text: "Apporte l'engage qui manque" });
    } else if (needs.includes('engage') && cc >= 2.5) {
      score += 5;
    }
    if (needs.includes('peel') && (util >= 2 || (cc >= 1.5 && dur >= 2))) {
      score += 5;
    }
    if (needs.includes('antiAssassin') && (dur >= 1.5 || cc >= 2)) {
      score += 7;
      notes.push({ tone: 'good', text: 'Solide face aux assassins en face' });
    }
    if (enemyProfile.assassins >= 2 && cc >= 2) {
      score += 4;
    }
    if (allyProfile.hasHypercarry && role === 'support' && util >= 2) {
      score += 6;
      notes.push({ tone: 'good', text: 'Protège et amplifie ta carry' });
    }
    if (allyProfile.hasEngage && dmg >= 2.5 && ['magic', 'mixed'].includes(c.damageType)) {
      score += 5;
      notes.push({ tone: 'good', text: 'Parfait pour suivre l’engage allié' });
    }
    if (enemyProfile.ranged >= 3 && enemyProfile.damage && dur >= 1.5 && cc >= 1.5) {
      score += 3;
    }

    return { score: clamp(score, 0, 95), notes };
  }

  function pickReasons(c, lane, matchupLines, teamNotes) {
    const out = [];
    const best = matchupLines.filter((m) => m.d > 0.5).sort((a, b) => b.d - a.d)[0];
    const worst = matchupLines.filter((m) => m.d < -0.6).sort((a, b) => a.d - b.d)[0];
    if (best) {
      out.push({
        tone: 'good',
        text: `Bon matchup contre ${best.name} (${formatDelta(best.d)})`,
      });
    }
    for (const n of teamNotes) out.push(n);
    if (worst) {
      out.push({
        tone: 'bad',
        text: `Attention à ${worst.name} (${formatDelta(worst.d)})`,
      });
    }
    if (lane && lane.games < 5000) {
      out.push({ tone: 'info', text: 'Peu de données sur ce rôle' });
    }
    return dedupeReasons(out).slice(0, 5);
  }

  // ------------------------------------------------------------ picks

  function recommendPicks({ draft, pool = null, limit = 6, offMeta = false }) {
    const all = pool ? new Set(pool.map(Number)) : null;
    const used = new Set();
    for (const f of [...(draft.allies || []), ...(draft.enemies || [])]) {
      if (f.championId) used.add(Number(f.championId));
      // Le hover du joueur local reste évalué : c'est sa pré-sélection.
      if (f.pickIntent && !(f.isMe && !f.championId)) used.add(Number(f.pickIntent));
    }
    for (const id of [...(draft.bans?.allies || []), ...(draft.bans?.enemies || [])]) {
      const championId = Number(id);
      if (championId > 0) used.add(championId);
    }

    const allyProfile = teamProfile(draft.allies || []);
    const enemyProfile = teamProfile(draft.enemies || []);
    const needs = teamNeeds(allyProfile, enemyProfile);
    const myRole = draft.myRole || null;
    const enemyLaner = myRole
      ? (draft.enemies || []).find((e) => roleOf(e) === myRole && e.championId)
      : null;

    const candidates = [];
    for (const c of data.champions) {
      if (used.has(c.id)) continue;
      if (all && !all.has(c.id)) continue;

      const role = myRole || c.mainLane;
      const fit = roleFit(c, role);
      if (!fit.ok) continue;
      if (!offMeta && fit.lane.pctLane < META_MIN_PCT_LANE) continue;

      const lane = fit.lane;
      const meta = metaScore(c, role, lane);

      const matchupLines = [];
      if (enemyLaner) {
        const m = matchup(c.id, role, enemyLaner.championId);
        if (m) {
          const ec = champ(enemyLaner.championId);
          matchupLines.push({ id: ec.id, name: ec.name, d: m.d, n: m.n });
        }
      }
      const allEnemiesInRole = myRole ? (draft.enemies || []).filter((e) => e.championId && roleOf(e) === myRole) : [];
      for (const e of allEnemiesInRole) {
        if (e.championId === enemyLaner?.championId) continue;
        const m = matchup(c.id, role, e.championId);
        if (m) { const ec = champ(e.championId); matchupLines.push({ id: ec.id, name: ec.name, d: m.d, n: m.n }); }
      }

      let matchupDelta = 0;
      let matchScore = 50;
      if (matchupLines.length) {
        let weighted = 0;
        let confidenceSum = 0;
        for (const m of matchupLines) {
          const conf = clamp(Math.sqrt(m.n / 500), 0.25, 1);
          weighted += m.d * conf;
          confidenceSum += conf;
        }
        matchupDelta = confidenceSum ? weighted / confidenceSum : 0;
        matchScore = clamp(50 + matchupDelta * 5.2, 5, 95);
      }

      const teamRes = teamScore(c, role, allyProfile, enemyProfile, needs);
      const weights = { ...WEIGHTS };
      if (!matchupLines.length) {
        weights.match = 0;
        weights.meta += 0.22;
        weights.team += 0.12;
      }
      // renormalisation
      const sum = weights.meta + weights.match + weights.team;
      for (const k of Object.keys(weights)) weights[k] /= sum;

      const total =
        meta.score * weights.meta +
        matchScore * weights.match +
        teamRes.score * weights.team;

      const roleAvg = lane ? (laneMeta[role]?.avgWr ?? globalAvgWr) : 0;
      // Une lane avec 3 000 games ne doit pas dominer une lane avec 30 000.
      const metaConfidence = lane ? clamp(Math.sqrt(lane.games / 20000), 0.25, 1) : 0;
      const metaDelta = lane ? (lane.wr - roleAvg) * metaConfidence : 0;
      const teamDelta = (teamRes.score - 50) / 8;
      const impactWeights = matchupLines.length ? IMPACT : IMPACT_NO_MATCHUP;
      const rawMatchup = matchupDelta * (impactWeights.matchup || 0);
      const rawMeta = metaDelta * impactWeights.meta;
      const rawTeam = teamDelta * impactWeights.team;
      const rawImpact = rawMatchup + rawMeta + rawTeam;
      // Plafond doux : on garde la variation, sans afficher des impacts irréalistes.
      const impact = round1(2.5 * Math.tanh(rawImpact / 2.5));
      const scale = rawImpact ? impact / rawImpact : 0;
      const impactBreakdown = {
        matchup: round1(rawMatchup * scale),
        meta: round1(rawMeta * scale),
        team: round1(rawTeam * scale),
      };

      const laneForDisplay = lane ? { ...lane, role } : null;
      candidates.push({
        id: c.id,
        name: c.name,
        imageKey: c.imageKey,
        slug: c.slug,
        role,
        roleLabel: ROLE_LABELS[role] || role,
        mainLane: c.mainLane,
        tags: c.tags,
        classes: c.classes,
        damageType: c.damageType,
        attackType: c.attackType,
        score: round1(total),
        impact,
        impactBreakdown,
        components: {
          meta: round1(meta.score),
          matchup: round1(matchScore),
          team: round1(teamRes.score),
        },
        tierLabel: lane?.tierLabel || '',
        winRate: lane?.wr ?? null,
        pickRate: lane?.pr ?? null,
        banRate: lane?.br ?? null,
        games: lane?.games ?? 0,
        matchupLines: matchupLines.map((m) => ({ name: m.name, d: round1(m.d), n: m.n })),
        reasons: pickReasons(c, laneForDisplay, matchupLines, teamRes.notes),
        warnings: matchupLines.filter((m) => m.d <= -1.5).map((m) => `Faible contre ${m.name} (${formatDelta(m.d)})`),
      });
    }

    candidates.sort((a, b) => b.impact - a.impact || b.score - a.score || a.name.localeCompare(b.name));
    return candidates.slice(0, limit);
  }

  // ------------------------------------------------------------ bans

  function recommendBans({ draft, limit = 5, myPickIds = [] }) {
    const used = new Set();
    for (const f of [...(draft.allies || []), ...(draft.enemies || [])]) {
      if (f.championId) used.add(Number(f.championId));
      // Le hover du joueur local reste évalué : c'est sa pré-sélection.
      if (f.pickIntent && !(f.isMe && !f.championId)) used.add(Number(f.pickIntent));
    }
    for (const id of [...(draft.bans?.allies || []), ...(draft.bans?.enemies || [])]) {
      const championId = Number(id);
      if (championId > 0) used.add(championId);
    }

    // Un ban ne sert à rien si tous les rôles adverses sont déjà verrouillés.
    const usedEnemyRoles = new Set(
      (draft.enemies || [])
        .filter((enemy) => enemy.championId)
        .map((enemy) => roleOf(enemy))
        .filter((role) => ROLES.includes(role)),
    );
    const enemyOpenRoles = ROLES.filter((role) => !usedEnemyRoles.has(role));
    if (!enemyOpenRoles.length) return [];

    const me = (draft.allies || []).find((f) => f.isMe);
    const myTargetId = me ? Number(me.championId || me.pickIntent || 0) : 0;
    const myTarget = myTargetId ? champ(myTargetId) : null;
    const myTargetRole = me ? roleOf(me) : null;
    const canProtectMyPick = Boolean(myTarget && myTargetRole && enemyOpenRoles.includes(myTargetRole));
    // On ne bannit jamais son propre pick / pré-pick.
    if (myTargetId) used.add(myTargetId);

    const myPicked = (draft.allies || []).filter((a) => a.championId);

    const rows = [];
    for (const c of data.champions) {
      if (used.has(c.id)) continue;
      let bestMeta = 0;
      let bestRole = null;
      for (const role of enemyOpenRoles) {
        const lane = laneStats(c, role);
        // Rôle réellement joué : on évite de recommander un ban "off-role"
        // sur la base d'un échantillon de 2 %.
        if (!lane || lane.games < 1000 || lane.pctLane < 5) continue;
        const m = metaScore(c, role, lane);
        if (m.score > bestMeta) { bestMeta = m.score; bestRole = role; }
      }
      if (!bestMeta) continue;

      let counterThreat = 0;
      const counterNotes = [];
      for (const ally of myPicked) {
        const role = roleOf(ally);
        const m = matchup(c.id, role, ally.championId);
        if (m && m.d > 0.5 && m.n >= 200) {
          counterThreat += m.d * clamp(Math.sqrt(m.n / 400), 0.3, 1);
          const ac = champ(ally.championId);
          if (ac && counterNotes.length < 2) counterNotes.push(`Counter ${ac.name} (${formatDelta(m.d)})`);
        }
      }

      // Le cœur de la demande : les bans protègent le champion pré-sélectionné.
      let protectScore = 50;
      let protectNote = '';
      const protectLane = canProtectMyPick ? laneStats(c, myTargetRole) : null;
      const protectViable = Boolean(protectLane && protectLane.games >= 1000 && protectLane.pctLane >= 5);
      if (canProtectMyPick && protectViable) {
        const m = matchup(c.id, myTargetRole, myTargetId);
        // Un ban engage : on ne se base que sur un échantillon crédible.
        if (m && m.n >= 500) {
          const confidence = clamp(Math.sqrt(m.n / 400), 0.25, 1);
          protectScore = clamp(50 + m.d * confidence * 8, 0, 100);
          if (m.d >= 0.5) {
            protectNote = `Counter votre ${myTarget.name} (${formatDelta(m.d)})`;
          }
        }
      }

      const allyThreat = clamp(50 + counterThreat * 3.2, 0, 100);
      let score = canProtectMyPick
        ? clamp(protectScore * 0.72 + bestMeta * 0.18 + allyThreat * 0.10, 0, 100)
        : clamp(bestMeta * 0.68 + allyThreat * 0.32, 0, 100);

      // Ne pas recommander de bannir un top pick qu'on veut jouer.
      if (myPickIds.includes(c.id)) score = clamp(score - 12, 0, 100);

      const displayRole = protectNote && protectViable ? myTargetRole : bestRole;
      const lane = c.lanes[displayRole];
      rows.push({
        id: c.id,
        name: c.name,
        imageKey: c.imageKey,
        role: displayRole,
        roleLabel: ROLE_LABELS[displayRole] || displayRole,
        tierLabel: lane?.tierLabel || '',
        score: round1(score),
        reasons: [
          ...(protectNote ? [protectNote] : []),
          `${lane?.tierLabel || '—'} · ${formatPct(lane?.wr ?? 0)} % WR en ${ROLE_LABELS[displayRole] || ''}`,
          ...counterNotes,
        ],
        // `protects` ne porte une affirmation que si protectNote a une preuve
        // de counter ; l'UI s'en sert pour afficher « protège votre X ».
        protects: protectNote ? { id: myTargetId, name: myTarget.name } : null,
      });
    }

    rows.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
    return rows.slice(0, limit);
  }

  // ------------------------------------------------------------ analyse des compos

  function analyze({ draft }) {
    const allyProfile = teamProfile(draft.allies || []);
    const enemyProfile = teamProfile(draft.enemies || []);
    const needs = teamNeeds(allyProfile, enemyProfile);
    const needsLabels = needs.map((n) => ({
      magic: 'Dégâts magiques',
      frontline: 'Frontline',
      engage: 'Engage / CC',
      peel: 'Peel pour la carry',
      antiAssassin: 'Réponse aux assassins',
      antiTank: 'Dégâts anti-tank',
    }[n])).filter(Boolean);

    const threats = [];
    if (enemyProfile.assassins >= 2) threats.push('Menace assassins');
    if ((enemyProfile.damage?.magic ?? 0) >= 60) threats.push('Dégâts magiques');
    if ((enemyProfile.damage?.physical ?? 0) >= 60) threats.push('Dégâts physiques');
    if (enemyProfile.hasFrontline && enemyProfile.tanks >= 2) threats.push('Front lourd');
    if (enemyProfile.hasEngage) threats.push('Engage adverse');
    if (enemyProfile.ranged >= 3 && (enemyProfile.metrics.damage ?? 0) >= 60) threats.push('Poke / portée');

    return { allies: allyProfile, enemies: enemyProfile, needs: needsLabels, threats };
  }

  function estimateWin({ draft }) {
    const allies = draft.allies || [];
    const enemies = draft.enemies || [];
    const allyProfile = teamProfile(allies);
    const enemyProfile = teamProfile(enemies);

    function strength(fighters, profile) {
      let total = 0;
      let known = 0;
      for (const fighter of fighters) {
        if (!fighter.championId) continue;
        const c = champ(fighter.championId);
        if (!c) continue;
        const role = roleOf(fighter);
        const lane = laneStats(c, role);
        if (lane) {
          total += metaScore(c, role, lane).score;
          known++;
        }
      }
      const m = profile.metrics || {};
      const balance = ((m.frontline || 0) + (m.engage || 0) + (m.damage || 0) + (m.utility || 0) + (m.mobility || 0)) / 5;
      return {
        known,
        meta: known ? total / known : 50,
        balance,
      };
    }

    let laneEdge = 0;
    for (const role of ROLES) {
      const ally = allies.find((fighter) => fighter.championId && roleOf(fighter) === role);
      const enemy = enemies.find((fighter) => fighter.championId && roleOf(fighter) === role);
      if (!ally || !enemy) continue;
      const m = matchup(ally.championId, role, enemy.championId);
      if (!m) continue;
      const confidence = clamp(Math.sqrt(m.n / 500), 0.25, 1);
      laneEdge += m.d * confidence;
    }

    const blueStrength = strength(allies, allyProfile);
    const redStrength = strength(enemies, enemyProfile);
    const diff = (blueStrength.meta - redStrength.meta)
      + (blueStrength.balance - redStrength.balance) * 0.18
      + laneEdge * 4.5;
    const knownTotal = blueStrength.known + redStrength.known;
    const sample = clamp(knownTotal / 10, 0, 1);
    const confidence = 0.35 + 0.65 * sample;
    const raw = 50 + 24 * Math.tanh(diff / 12);
    const blue = clamp(Math.round(50 + (raw - 50) * confidence), 8, 92);
    return {
      blue,
      red: 100 - blue,
      reliable: knownTotal >= 8,
      method: 'heuristic',
    };
  }

  function analyzeDraft({ draft, pool = null, limit = 6, offMeta = false }) {
    const picks = recommendPicks({ draft, pool, limit, offMeta });
    const myPickIds = picks.slice(0, 3).map((pick) => pick.id);
    return {
      picks,
      bans: recommendBans({ draft, limit: 5, myPickIds }),
      analysis: analyze({ draft }),
      winEstimate: estimateWin({ draft }),
    };
  }

  return { analyzeDraft, recommendPicks, recommendBans, analyze, estimateWin, matchup, metaScore };
}

// ------------------------------------------------------------ format

function formatPct(v) { return String(Number(v).toFixed(1)).replace('.', ','); }
function formatDelta(v) { return `${v > 0 ? '+' : ''}${Number(v).toFixed(1).replace('.', ',')}`; }
function dedupeReasons(list) {
  const seen = new Set();
  return list.filter((r) => {
    if (seen.has(r.text)) return false;
    seen.add(r.text);
    return true;
  });
}
