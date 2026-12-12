import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bridgeRunnerId, shouldRunBridge } from '../scripts/role.js';

const user = (id, name, { active = true, isGM = true } = {}) => ({ id, name, active, isGM });
const dm = user('dm', 'DM');
const sync = user('sync', 'dnd-sync');
const player = user('p1', 'Player', { isGM: false });

const fakeGame = ({
    me,
    users,
    activeGM,
    bridgeUser = '',
    token = 'secret',
    dndUrl = 'wss://dnd.example.com/api/foundry/sync',
}) => ({
    user: me,
    users: { activeGM, getName: (name) => users.find((u) => u.name === name) },
    settings: {
        get: (_namespace, key) => ({ bridgeUser, token, dndUrl })[key],
    },
});

test('the bridge user runs it whenever it is online, even when another GM is activeGM', () => {
    const users = [dm, sync];
    assert.equal(bridgeRunnerId(fakeGame({ me: dm, users, activeGM: dm }), 'dnd-sync'), 'sync');
});

test('the active GM runs it when the bridge user is offline or not set', () => {
    const offline = user('sync', 'dnd-sync', { active: false });
    assert.equal(
        bridgeRunnerId(fakeGame({ me: dm, users: [dm, offline], activeGM: dm }), 'dnd-sync'),
        'dm',
    );
    assert.equal(bridgeRunnerId(fakeGame({ me: dm, users: [dm], activeGM: dm }), ''), 'dm');
});

test('a bridge user who is not a GM is ignored', () => {
    const users = [dm, player];
    assert.equal(bridgeRunnerId(fakeGame({ me: dm, users, activeGM: dm }), 'Player'), 'dm');
});

test('no GM online: nobody runs it', () => {
    assert.equal(
        bridgeRunnerId(fakeGame({ me: player, users: [player], activeGM: null }), ''),
        null,
    );
});

test('shouldRunBridge: only the chosen GM with a token', () => {
    const users = [dm, sync];
    assert.equal(
        shouldRunBridge(fakeGame({ me: sync, users, activeGM: dm, bridgeUser: 'dnd-sync' })),
        true,
    );
    assert.equal(
        shouldRunBridge(fakeGame({ me: dm, users, activeGM: dm, bridgeUser: 'dnd-sync' })),
        false,
    );
    assert.equal(shouldRunBridge(fakeGame({ me: dm, users: [dm], activeGM: dm })), true);
    assert.equal(
        shouldRunBridge(fakeGame({ me: dm, users: [dm], activeGM: dm, token: '' })),
        false,
    );
    assert.equal(shouldRunBridge(fakeGame({ me: player, users: [player], activeGM: null })), false);
});

test('shouldRunBridge: no dnd address set means no bridge', () => {
    assert.equal(
        shouldRunBridge(fakeGame({ me: dm, users: [dm], activeGM: dm, dndUrl: '' })),
        false,
    );
});
