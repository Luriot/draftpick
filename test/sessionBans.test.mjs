import assert from 'node:assert/strict';
import test from 'node:test';
import { collectBans } from '../src/sessionBans.mjs';

test('collectBans combine bans et actions terminées, ignore les bans en cours', () => {
  const session = { bans: { myTeamBans: [150, 0, -1], theirTeamBans: ['99'] } };
  const actions = [
    { type: 'ban', championId: 10, isAllyAction: true, isInProgress: false },
    { type: 'ban', championId: 11, isAllyAction: false, isInProgress: false },
    { type: 'ban', championId: 12, isAllyAction: true, isInProgress: true },
    { type: 'pick', championId: 13, isAllyAction: true, isInProgress: false },
    { type: 'ban', championId: 14, actorCellId: 6, isInProgress: false },
    { type: 'ban', championId: 15, actorCellId: 2, isInProgress: false },
  ];
  assert.deepEqual(collectBans(session, actions), {
    allies: [150, 10, 15],
    enemies: [99, 11, 14],
  });
});

test('collectBans accepte les entrées objet et déduplique', () => {
  const session = {
    bans: {
      myTeamBans: [{ championId: 150 }, { id: 7 }, 150],
      theirTeamBans: [{ champion: 8 }],
    },
  };
  assert.deepEqual(collectBans(session, []), { allies: [150, 7], enemies: [8] });
});
