import test from 'node:test';
import assert from 'node:assert/strict';
import {
  bracketForRank,
  fullRank,
  parseRankedStats,
  shortRank,
} from '../src/rank.mjs';

test('parse une réponse LCU en liste de files', () => {
  const rank = parseRankedStats({
    queues: [
      { queueType: 'RANKED_FLEX_SR', tier: 'SILVER', division: 'III' },
      { queueType: 'RANKED_SOLO_5x5', tier: 'GOLD', division: 'II', leaguePoints: 48, wins: 37, losses: 31 },
    ],
  });
  assert.deepEqual(rank, {
    tier: 'GOLD', division: 'II', leaguePoints: 48, wins: 37, losses: 31,
  });
});

test('parse une réponse LCU en queueMap', () => {
  const rank = parseRankedStats({
    queueMap: {
      RANKED_SOLO_5x5: { tier: 'PLATINUM', division: 'IV', leaguePoints: 12 },
    },
  });
  assert.equal(rank.tier, 'PLATINUM');
  assert.equal(rank.division, 'IV');
});

test('parse une réponse LCU plate', () => {
  const rank = parseRankedStats({
    queueType: 'RANKED_SOLO_5x5', tier: 'EMERALD', division: 'I', leaguePoints: 90,
  });
  assert.equal(rank.tier, 'EMERALD');
});

test('un compte non classé renvoie null', () => {
  assert.equal(parseRankedStats({
    queues: [{ queueType: 'RANKED_SOLO_5x5', tier: 'UNRANKED' }],
  }), null);
  assert.equal(parseRankedStats({ queues: [] }), null);
  assert.equal(parseRankedStats(null), null);
});

test('le rang choisit le bon palier et le bon libellé', () => {
  const rank = { tier: 'GOLD', division: 'II', leaguePoints: 48 };
  assert.equal(bracketForRank(rank), 'gold');
  assert.equal(shortRank(rank), 'Or II');
  assert.equal(fullRank(rank), 'Or II · 48 LP');
  assert.equal(bracketForRank(null), 'emerald_plus');
  assert.equal(shortRank(null), 'Non classé');
  assert.equal(bracketForRank({ tier: 'CHALLENGER', division: 'I' }), 'challenger');
});
