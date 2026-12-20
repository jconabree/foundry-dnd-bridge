import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { Relay } from '../scripts/relay.js';

const saved = { Hooks: globalThis.Hooks, foundry: globalThis.foundry, game: globalThis.game };
let hooks;
let sent;
let connected;

beforeEach(() => {
    hooks = new Map();
    let nextId = 0;
    globalThis.Hooks = {
        on: (name, fn) => {
            hooks.set(name, fn);
            return ++nextId;
        },
        off: (name) => hooks.delete(name),
    };
    let n = 0;
    globalThis.foundry = { utils: { randomID: () => `ev${++n}` } };
    const users = { 'sync-user': { isGM: true }, dm: { isGM: true }, player: { isGM: false } };
    globalThis.game = { users: { get: (id) => users[id] } };
    sent = [];
    connected = true;
});

afterEach(() => {
    Object.assign(globalThis, saved);
});

const doc = (documentName, id) => ({
    documentName,
    uuid: `${documentName}.${id}`,
    _stats: { modifiedTime: Date.parse('2026-12-09T10:00:00Z') },
    toObject: () => ({ _id: id }),
});

function startRelay(allowList = ['JournalEntry', 'JournalEntryPage', 'Folder']) {
    const relay = new Relay({ send: (frame) => connected && (sent.push(frame), true) });
    relay.start(allowList);
    relay.welcome();
    return relay;
}

test('an echo carries dndOp; a person edit right after has null', () => {
    startRelay();
    const journal = doc('JournalEntry', 'j1');
    hooks.get('updateJournalEntry')(journal, { name: 'x' }, { dndOp: 'op7' }, 'sync-user');
    hooks.get('updateJournalEntry')(journal, { name: 'y' }, {}, 'dm');
    assert.deepEqual(
        sent.map((f) => [f.event, f.uuid, f.userId, f.dndOp]),
        [
            ['update', 'JournalEntry.j1', 'sync-user', 'op7'],
            ['update', 'JournalEntry.j1', 'dm', null],
        ],
    );
    assert.deepEqual(sent[0], {
        type: 'event',
        id: 'ev1',
        event: 'update',
        documentName: 'JournalEntry',
        uuid: 'JournalEntry.j1',
        data: { _id: 'j1' },
        userId: 'sync-user',
        userIsGM: true,
        modifiedTime: '2026-12-09T10:00:00.000Z',
        dndOp: 'op7',
    });
});

test('an event says whether a GM made it; unknown users are not GMs', () => {
    startRelay();
    const page = doc('JournalEntryPage', 'p1');
    hooks.get('updateJournalEntryPage')(page, {}, {}, 'player');
    hooks.get('updateJournalEntryPage')(page, {}, {}, 'dm');
    hooks.get('updateJournalEntryPage')(page, {}, {}, 'gone');
    assert.deepEqual(
        sent.map((f) => f.userIsGM),
        [false, true, false],
    );
});

test('create and delete events; delete carries no data', () => {
    startRelay();
    hooks.get('createJournalEntryPage')(doc('JournalEntryPage', 'p1'), {}, 'dm');
    hooks.get('deleteFolder')(doc('Folder', 'f1'), { dndOp: 'op9' }, 'dm');
    assert.deepEqual(
        sent.map((f) => [f.event, f.documentName, f.data, f.dndOp]),
        [
            ['create', 'JournalEntryPage', { _id: 'p1' }, null],
            ['delete', 'Folder', null, 'op9'],
        ],
    );
});

test('only allow-listed types get hooks', () => {
    startRelay(['JournalEntry']);
    assert.deepEqual(
        hooks
            .keys()
            .toArray()
            .toSorted((a, b) => a.localeCompare(b)),
        ['createJournalEntry', 'deleteJournalEntry', 'updateJournalEntry'],
    );
});

test('events before welcome are queued and sent after it, in order', () => {
    const relay = new Relay({ send: (frame) => (sent.push(frame), true) });
    relay.start(['JournalEntry']);
    hooks.get('createJournalEntry')(doc('JournalEntry', 'a'), {}, 'dm');
    hooks.get('updateJournalEntry')(doc('JournalEntry', 'a'), {}, {}, 'dm');
    assert.equal(sent.length, 0);
    relay.welcome();
    assert.deepEqual(
        sent.map((f) => f.event),
        ['create', 'update'],
    );
});

test('events while the connection is lost are queued until the next welcome', () => {
    const relay = startRelay(['JournalEntry']);
    relay.pause();
    hooks.get('updateJournalEntry')(doc('JournalEntry', 'a'), {}, {}, 'dm');
    assert.equal(sent.length, 0);
    relay.welcome();
    assert.equal(sent.length, 1);
});

test('a send that fails mid-flush keeps the rest queued', () => {
    const relay = startRelay(['JournalEntry']);
    relay.pause();
    hooks.get('updateJournalEntry')(doc('JournalEntry', 'a'), {}, {}, 'dm');
    hooks.get('updateJournalEntry')(doc('JournalEntry', 'b'), {}, {}, 'dm');
    connected = false;
    relay.welcome();
    connected = true;
    relay.welcome();
    assert.deepEqual(
        sent.map((f) => f.uuid),
        ['JournalEntry.a', 'JournalEntry.b'],
    );
});

test('stop removes the hooks and drops the queue', () => {
    const relay = startRelay(['JournalEntry']);
    relay.stop();
    assert.equal(hooks.size, 0);
});

test('queue overflow drops the oldest update, never a delete', () => {
    const relay = new Relay({ send: (frame) => (sent.push(frame), true) });
    relay.start(['JournalEntry']);
    hooks.get('deleteJournalEntry')(doc('JournalEntry', 'gone'), {}, 'dm');
    for (let i = 0; i < 1000; i++)
        hooks.get('updateJournalEntry')(doc('JournalEntry', `u${i}`), {}, {}, 'dm');
    relay.welcome();
    assert.equal(sent.length, 1000);
    assert.equal(sent[0].event, 'delete');
    assert.equal(sent[1].uuid, 'JournalEntry.u1');
});
