import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { Bridge } from '../scripts/bridge.js';
import { configureDdb, unconfigureDdb } from '../scripts/actors.js';

const saved = {
    game: globalThis.game,
    ui: globalThis.ui,
    Hooks: globalThis.Hooks,
    foundry: globalThis.foundry,
};
let connections;
let warnings;
let errors;
let state;

class FakeConnection {
    constructor(options) {
        this.options = options;
        this.open_ = false;
        this.sent = [];
        connections.push(this);
    }
    open() {
        this.open_ = true;
    }
    close() {
        this.open_ = false;
    }
    send(frame) {
        this.sent.push(frame);
        return true;
    }
}

const live = () => connections.filter((c) => c.open_);

beforeEach(() => {
    connections = [];
    warnings = [];
    errors = [];
    const dm = { id: 'dm', name: 'DM', isGM: true, active: true };
    const sync = { id: 'sync', name: 'dnd-sync', isGM: true, active: false };
    state = { me: dm, users: [dm, sync], token: 'secret', bridgeUser: 'dnd-sync' };
    globalThis.game = {
        get user() {
            return state.me;
        },
        world: { id: 'w' },
        users: {
            get activeGM() {
                return (
                    state.users.find((u) => u.isGM && u.active && u.id === 'dm') ??
                    state.users.find((u) => u.isGM && u.active) ??
                    null
                );
            },
            getName: (name) => state.users.find((u) => u.name === name),
        },
        settings: {
            get: (_ns, key) =>
                ({
                    token: state.token,
                    bridgeUser: state.bridgeUser,
                    dndUrl: 'ws://dnd',
                    allowList: ['JournalEntry'],
                })[key],
        },
        i18n: { localize: (key) => key },
    };
    globalThis.ui = {
        notifications: {
            warn: (m) => {
                warnings.push(m);
            },
            error: (m) => {
                errors.push(m);
            },
        },
    };
    globalThis.Hooks = { on: () => 1, off: () => {} };
    globalThis.foundry = {
        utils: {
            randomID: () => 'r',
            parseUuid: (uuid) => ({ primaryType: uuid.split('.', 1)[0], embedded: [] }),
        },
    };
});

afterEach(() => {
    unconfigureDdb();
    Object.assign(globalThis, saved);
});

const makeBridge = () =>
    new Bridge({ createConnection: (options) => new FakeConnection(options), locks: null });

const settle = async (callback, resolve) => resolve(await callback());

test('the chosen GM opens one connection; a second updateRole does not open another', () => {
    const bridge = makeBridge();
    bridge.updateRole();
    bridge.updateRole();
    assert.equal(live().length, 1);
    assert.equal(connections[0].options.token, 'secret');
    assert.equal(connections[0].options.url, 'ws://dnd');
});

test('hand-over: when the bridge user comes online the DM client closes its socket', () => {
    const bridge = makeBridge();
    bridge.updateRole();
    assert.equal(live().length, 1);
    state.users[1].active = true;
    bridge.updateRole();
    assert.equal(live().length, 0);
});

test('a client that stops running the bridge forgets the D&D Beyond settings dnd sent it', () => {
    const bridge = makeBridge();
    bridge.updateRole();
    configureDdb({ cookie: 'secret-cobalt-value', proxyUrl: 'http://ddb-proxy:3000' });
    assert.equal(
        globalThis.game.settings.get('ddb-importer', 'cobalt-cookie'),
        'secret-cobalt-value',
    );
    state.users[1].active = true;
    bridge.updateRole();
    assert.equal(globalThis.game.settings.get('ddb-importer', 'cobalt-cookie'), undefined);
});

for (const [label, close] of [
    ['superseded by dnd (4410)', (c) => c.options.onSuperseded()],
    ['refused for good (fatal close code)', (c) => c.options.onFatal(4401)],
]) {
    test(`a client whose connection is ${label} forgets the D&D Beyond settings`, () => {
        const bridge = makeBridge();
        bridge.updateRole();
        configureDdb({ cookie: 'secret-cobalt-value', proxyUrl: 'http://ddb-proxy:3000' });
        close(connections[0]);
        assert.equal(globalThis.game.settings.get('ddb-importer', 'cobalt-cookie'), undefined);
    });
}

test('a client that is not the runner never connects', () => {
    state.users[1].active = true;
    makeBridge().updateRole();
    assert.equal(connections.length, 0);
});

test('restart closes the old connection before opening a new one', () => {
    const bridge = makeBridge();
    bridge.updateRole();
    const first = connections[0];
    let isOpenWhileOld = false;
    const originalOpen = FakeConnection.prototype.open;
    FakeConnection.prototype.open = function () {
        isOpenWhileOld = first.open_;
        originalOpen.call(this);
    };
    bridge.restart();
    FakeConnection.prototype.open = originalOpen;
    assert.equal(isOpenWhileOld, false);
    assert.equal(live().length, 1);
});

test('an op frame is answered through the connection', async () => {
    const bridge = makeBridge();
    bridge.updateRole();
    const connection = connections[0];
    connection.options.onFrame({ type: 'op', id: 'o1', op: 'get', args: { uuid: 'Actor.x' } });
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(connection.sent, [
        { type: 'result', id: 'o1', ok: false, error: 'type not allowed: Actor' },
    ]);
});

test('an outage warns GMs once until the next welcome', () => {
    const bridge = makeBridge();
    bridge.updateRole();
    const { onLost, onWelcome } = connections[0].options;
    onLost();
    onLost();
    assert.deepEqual(warnings, ['foundry-dnd-bridge.notConnected']);
    onWelcome({});
    onLost();
    assert.equal(warnings.length, 2);
});

test('a refusal shows the matching error and the token is in no notification', () => {
    const bridge = makeBridge();
    bridge.updateRole();
    connections[0].options.onFatal(4401);
    assert.deepEqual(errors, ['foundry-dnd-bridge.refused.4401']);
    assert.ok([...warnings, ...errors].every((m) => !m.includes('secret')));
});

test('superseded by dnd: no toast, and no reconnect until the role changes', () => {
    const bridge = makeBridge();
    bridge.updateRole();
    connections[0].options.onSuperseded();
    bridge.updateRole();
    assert.equal(connections.length, 1);
    assert.deepEqual([...warnings, ...errors], []);
    state.users[1].active = true;
    bridge.updateRole();
    state.users[1].active = false;
    bridge.updateRole();
    assert.equal(connections.length, 2);
});

test('with Web Locks, only the tab holding the world lock connects, and it releases on stop', async () => {
    let release;
    const requests = [];
    const locks = {
        request: (name, options, callback) => {
            requests.push(name);
            return new Promise((resolve) => {
                release = resolve;
                if (requests.length === 1) void settle(callback, resolve);
            });
        },
    };
    const bridge = new Bridge({
        createConnection: (options) => new FakeConnection(options),
        locks,
    });
    bridge.updateRole();
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(requests, ['foundry-dnd-bridge:w']);
    assert.equal(live().length, 1);
    state.users[1].active = true;
    bridge.updateRole();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(live().length, 0);
    assert.equal(typeof release, 'function');
});
