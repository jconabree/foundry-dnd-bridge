import { test, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import logger from '../scripts/logger.js';
import { Connection } from '../scripts/connection.js';

class FakeSocket {
    static instances = [];
    static OPEN = 1;
    #listeners = { open: [], message: [], close: [] };
    constructor(url) {
        this.url = url;
        this.sent = [];
        this.readyState = 0;
        this.closedWith = null;
        FakeSocket.instances.push(this);
    }
    #emit(type, event) {
        const listeners = this.#listeners[type];
        for (const listener of listeners) listener(event);
    }
    addEventListener(type, listener) {
        this.#listeners[type].push(listener);
    }
    send(text) {
        this.sent.push(JSON.parse(text));
    }
    close(code) {
        this.closedWith = code;
        this.readyState = 3;
    }
    serverOpen() {
        this.readyState = 1;
        this.#emit('open', {});
    }
    serverSend(frame) {
        this.#emit('message', {
            data: typeof frame === 'string' ? frame : JSON.stringify(frame),
        });
    }
    serverClose(code) {
        this.readyState = 3;
        this.#emit('close', { code });
    }
}

const INFO = {
    generation: 14,
    build: '367',
    system: 'dnd5e',
    systemVersion: '5.3.3',
    module: '1.0.0',
    userId: 'u1',
};
let logs;
const originals = { WebSocket: WebSocket, warn: logger.warn, error: logger.error };

function connect(overrides = {}) {
    const events = { frames: [], welcome: [], fatal: [], lost: 0 };
    const connection = new Connection({
        url: 'ws://dnd/api/foundry/sync',
        token: 'TOKEN-123',
        world: 'my-world',
        info: () => INFO,
        onFrame: (frame) => {
            events.frames.push(frame);
        },
        onWelcome: (since) => {
            events.welcome.push(since);
        },
        onFatal: (code) => {
            events.fatal.push(code);
        },
        onLost: () => events.lost++,
        ...overrides,
    });
    connection.open();
    return { connection, events, socket: FakeSocket.instances.at(-1) };
}

beforeEach(() => {
    FakeSocket.instances = [];
    globalThis.WebSocket = FakeSocket;
    logs = [];
    logger.warn = (...args) => {
        logs.push(args);
    };
    logger.error = (...args) => {
        logs.push(args);
    };
    mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
});

afterEach(() => {
    mock.timers.reset();
    globalThis.WebSocket = originals.WebSocket;
    logger.warn = originals.warn;
    logger.error = originals.error;
});

test('hello is the first frame and carries token, world and info', () => {
    const { socket } = connect();
    socket.serverOpen();
    assert.deepEqual(socket.sent[0], {
        type: 'hello',
        token: 'TOKEN-123',
        world: 'my-world',
        info: INFO,
    });
});

test('the token appears in no frame but hello and in no log line', () => {
    const { connection, socket } = connect();
    socket.serverOpen();
    socket.serverSend({ type: 'welcome', since: {} });
    socket.serverSend('not json');
    socket.serverSend({ type: 'ping' });
    connection.send({ type: 'event', id: 'e1' });
    mock.timers.tick(30_000);
    socket.serverClose(1006);
    for (const frame of socket.sent.slice(1))
        assert.ok(!JSON.stringify(frame).includes('TOKEN-123'));
    for (const line of logs) assert.ok(!line.map(String).join(' ').includes('TOKEN-123'));
});

test('welcome is passed on with its cursors; other frames go to onFrame', () => {
    const { events, socket } = connect();
    socket.serverOpen();
    socket.serverSend({ type: 'welcome', since: { JournalEntry: null } });
    socket.serverSend({ type: 'op', id: 'o1', op: 'info', args: {} });
    assert.deepEqual(events.welcome, [{ JournalEntry: null }]);
    assert.deepEqual(events.frames, [{ type: 'op', id: 'o1', op: 'info', args: {} }]);
});

test('ping is answered with pong, and the client pings every 30 s', () => {
    const { socket } = connect();
    socket.serverOpen();
    socket.serverSend({ type: 'ping' });
    assert.deepEqual(socket.sent.at(-1), { type: 'pong' });
    mock.timers.tick(30_000);
    assert.deepEqual(socket.sent.at(-1), { type: 'ping' });
});

test('a malformed frame is logged and the socket stays up', () => {
    const { events, socket } = connect();
    socket.serverOpen();
    socket.serverSend('{oops');
    socket.serverSend('[1,2]');
    socket.serverSend({ id: 'x' });
    assert.equal(socket.closedWith, null);
    assert.equal(events.frames.length, 0);
    assert.equal(logs.length, 3);
    assert.deepEqual(socket.sent.at(-1), {
        type: 'result',
        id: 'x',
        ok: false,
        error: 'unknown frame type',
    });
});

test('reconnects with backoff 1 s doubling to 60 s; welcome resets it', () => {
    const { events } = connect();
    const delays = [];
    for (let i = 0; i < 8; i++) {
        const socket = FakeSocket.instances.at(-1);
        socket.serverClose(1006);
        const before = FakeSocket.instances.length;
        let waited = 0;
        while (FakeSocket.instances.length === before) {
            mock.timers.tick(1000);
            waited += 1000;
        }
        delays.push(waited / 1000);
    }
    assert.deepEqual(delays, [1, 2, 4, 8, 16, 32, 60, 60]);
    assert.equal(events.lost, 8);
    const socket = FakeSocket.instances.at(-1);
    socket.serverOpen();
    socket.serverSend({ type: 'welcome', since: {} });
    socket.serverClose(1006);
    mock.timers.tick(1000);
    assert.equal(FakeSocket.instances.at(-1) !== socket, true);
});

for (const code of [4401, 4409, 4426]) {
    test(`close code ${code} stops retrying and reports it once`, () => {
        const { events, socket } = connect();
        socket.serverOpen();
        socket.serverClose(code);
        mock.timers.tick(120_000);
        assert.equal(FakeSocket.instances.length, 1);
        assert.deepEqual(events.fatal, [code]);
    });
}

test('close() stops reconnecting and pinging', () => {
    const { connection, socket } = connect();
    socket.serverOpen();
    connection.close();
    assert.equal(socket.closedWith, 1000);
    socket.serverClose(1000);
    mock.timers.tick(120_000);
    assert.equal(FakeSocket.instances.length, 1);
    assert.equal(socket.sent.filter((f) => f.type === 'ping').length, 0);
});

test('send returns false while not connected', () => {
    const { connection } = connect();
    assert.equal(connection.send({ type: 'event' }), false);
});

test('close code 4410 (superseded) stops retrying quietly and reports it', () => {
    const superseded = [];
    const { events, socket } = connect({
        onSuperseded: () => {
            superseded.push(true);
        },
    });
    socket.serverOpen();
    socket.serverClose(4410);
    mock.timers.tick(120_000);
    assert.equal(FakeSocket.instances.length, 1);
    assert.deepEqual(events.fatal, []);
    assert.equal(events.lost, 0);
    assert.equal(superseded.length, 1);
});

test('three unanswered pings close the socket and reconnect', () => {
    const { events, socket } = connect();
    socket.serverOpen();
    socket.serverSend({ type: 'welcome', since: {} });
    mock.timers.tick(90_000);
    assert.equal(socket.closedWith, null);
    mock.timers.tick(30_000);
    assert.equal(socket.closedWith, 4000);
    assert.equal(events.lost, 1);
    mock.timers.tick(1000);
    assert.equal(FakeSocket.instances.length, 2);
});

test('a pong keeps the socket open', () => {
    const { socket } = connect();
    socket.serverOpen();
    for (let i = 0; i < 6; i++) {
        mock.timers.tick(30_000);
        socket.serverSend({ type: 'pong' });
    }
    assert.equal(socket.closedWith, null);
});

test('a WebSocket constructor failure counts as lost', () => {
    globalThis.WebSocket = class {
        constructor() {
            throw new Error('bad url');
        }
    };
    const { events } = connect();
    assert.equal(events.lost, 1);
});
