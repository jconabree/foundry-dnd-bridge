import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { handleOp } from '../scripts/operations.js';
import { unconfigureDdb } from '../scripts/actors.js';
import { toPlain } from '../scripts/plain.js';
import logger from '../scripts/logger.js';

const ALLOWED = ['JournalEntry', 'JournalEntryPage', 'Folder'];
const COOKIE = 'secret-cobalt-value';
const PROXY = 'http://ddb-proxy:3000';
const saved = {
    game: globalThis.game,
    foundry: globalThis.foundry,
    CONFIG: globalThis.CONFIG,
    // eslint-disable-next-line unicorn/no-unnecessary-global-this, n/no-unsupported-features/node-builtins -- saves whatever localStorage the runtime has (Node 24 has none, and a bare read throws) so afterEach can put it back after the fake
    localStorage: globalThis.localStorage,
};
let calls;
let actors;
let folders;
let ddbModule;
let importResult;
let notifierError;
let bridgeUserSetting;
let storage;

class Document {}
class DataModel {
    get schema() {
        throw new Error('the base schema must not be walked');
    }
}
class FakeCollection extends Map {
    *[Symbol.iterator]() {
        yield* this.values();
    }
    get contents() {
        return this.values().toArray();
    }
}

class AbilityData extends DataModel {
    constructor(value) {
        super();
        this.value = value;
    }
    get mod() {
        return Math.floor((this.value - 10) / 2);
    }
}

class FakeItem extends Document {
    constructor(id, fields) {
        super();
        Object.assign(this, { documentName: 'Item', id, ...fields });
    }
}

class FakeActor extends Document {
    constructor(
        id,
        {
            type = 'character',
            name = 'Hero',
            folder = null,
            characterId = 42,
            modifiedTime = 0,
        } = {},
    ) {
        super();
        this._stats = { modifiedTime };
        this.documentName = 'Actor';
        this.id = id;
        this.uuid = `Actor.${id}`;
        this.type = type;
        this.name = name;
        this.folder = folder;
        this.flags = characterId ? { ddbimporter: { dndbeyond: { characterId } } } : {};
        this.ownership = { default: 0 };
        this.statuses = new Set(['prone', 'dead']);
        this.system = {
            abilities: { str: new AbilityData(14) },
            attributes: { ac: { value: 15 }, hp: { value: 9, max: 20, temp: 0 } },
            spells: {
                spell1: { value: 4, max: 4 },
                spell2: { value: 2, max: 3 },
                pact: { max: 2 },
            },
            parent: this,
        };
        this.items = new FakeCollection();
        actors.set(id, this);
    }
    async update(data, options) {
        calls.push(['update', this.uuid, data, options]);
        return this;
    }
    async delete(options) {
        calls.push(['delete', this.uuid, options]);
        actors.delete(this.id);
        return this;
    }
    async updateEmbeddedDocuments(name, updates, options) {
        calls.push(['updateEmbedded', this.uuid, name, updates, options]);
        return [];
    }
    async toggleStatusEffect(id, options) {
        calls.push(['toggle', this.uuid, id, options]);
        return true;
    }
}

function addFolder(id, name, parent = null, type = 'Actor') {
    const folder = { documentName: 'Folder', id, name, type, folder: parent };
    folders.set(id, folder);
    return folder;
}

const parseUuid = (uuid) => {
    const parts = uuid.split('.');
    if (parts[0] === 'Compendium')
        return {
            collection: 'pack',
            primaryType: parts[3],
            documentType: parts.at(-2),
            embedded: [],
        };
    return { primaryType: parts[0], documentType: parts.at(-2), embedded: parts.slice(2) };
};

beforeEach(() => {
    calls = [];
    actors = new FakeCollection();
    folders = new FakeCollection();
    importResult = true;
    notifierError = null;
    bridgeUserSetting = 'dnd-sync';
    // ddb-importer's per-actor cookie lives in localStorage as `ddb-cobalt-cookie-<actor id>`.
    storage = new Map([['other-key', 'kept']]);
    // eslint-disable-next-line n/no-unsupported-features/node-builtins -- installs a fake browser localStorage; Node's own is never used
    globalThis.localStorage = {
        getItem: (key) => (storage.has(key) ? storage.get(key) : null),
        setItem: (key) => calls.push(['storage.set', key]),
        removeItem: (key) => calls.push(['storage.remove', key]),
    };
    const api = {
        importCharacterById: async (id, notifier, folderId) => {
            calls.push(['importById', id, folderId]);
            new FakeActor('fresh', {
                name: 'New Actor',
                folder: folderId,
                characterId: id,
            });
            if (notifierError) notifier(notifierError, { isError: true });
            return importResult;
        },
        importCharacter: async ({ actor, notifier }) => {
            calls.push(['import', actor.uuid, typeof notifier]);
            return importResult;
        },
    };
    ddbModule = { active: true, api };
    globalThis.foundry = {
        abstract: { Document, DataModel },
        utils: {
            parseUuid,
            fromUuid: async (uuid) => {
                const [type, id, ...rest] = uuid.split('.');
                return type === 'Actor' && rest.length === 0 ? (actors.get(id) ?? null) : null;
            },
        },
    };
    globalThis.CONFIG = {
        Folder: {
            documentClass: {
                create: async (data, options) => {
                    calls.push(['createFolder', data, options]);
                    const parent = data.folder ? folders.get(data.folder) : null;
                    return addFolder(`f${folders.size + 1}`, data.name, parent, data.type);
                },
            },
        },
        statusEffects: ['blinded', 'poisoned', 'prone', 'dead', 'exhaustion'].map((id) => ({ id })),
    };
    globalThis.game = {
        world: { id: 'w' },
        actors,
        folders,
        modules: new Map([['ddb-importer', ddbModule]]),
        user: { id: 'u-sync', isGM: true },
        users: {
            getName: (name) => ({ 'dnd-sync': { id: 'u-sync' }, DM: { id: 'u-dm' } })[name],
            get: (id) => (['u-sync', 'u-dm', 'u1', 'u2'].includes(id) ? { id } : undefined),
        },
        settings: {
            get: (namespace, key) =>
                namespace === 'foundry-dnd-bridge' && key === 'bridgeUser'
                    ? bridgeUserSetting
                    : `stored:${namespace}/${key}`,
            set: async (...args) => calls.push(['settings.set', ...args]),
        },
    };
});

afterEach(() => {
    unconfigureDdb();
    Object.assign(globalThis, saved);
});

const op = (name, args, id = 'op1') =>
    handleOp({ type: 'op', id, op: name, args }, { allowList: ALLOWED });
const configure = () => op('ddb.configure', { cookie: COOKIE, proxyUrl: PROXY }, 'cfg');
const importArgs = (extra = {}) => ({
    ddbCharacterId: 42,
    folderName: 'dnd/Characters',
    ownership: { default: 0, u1: 3 },
    ...extra,
});
const withoutConfigure = (list) => list.filter(([name]) => name !== 'settings.set');

// ---- toPlain -------------------------------------------------------------------------------

test('toPlain keeps getter-derived values and skips functions, documents and the base model', () => {
    const plain = toPlain({
        ability: new AbilityData(15),
        method: () => 1,
        owner: new Document(),
        missing: undefined,
        _private: 1,
        notANumber: NaN,
    });
    assert.deepEqual(plain, { ability: { value: 15, mod: 2 }, notANumber: null });
});

test('toPlain turns a Map or Collection into an object and a Set into an array', () => {
    const items = new FakeCollection([
        ['a', { n: 1 }],
        ['b', { n: 2 }],
    ]);
    assert.deepEqual(toPlain({ items, types: new Set(['fire', 'cold']) }), {
        items: { a: { n: 1 }, b: { n: 2 } },
        types: ['fire', 'cold'],
    });
});

test('toPlain stops at cycles and at the depth limit, and survives throwing getters', () => {
    const node = { name: 'root' };
    node.self = node;
    Object.defineProperty(node, 'broken', {
        enumerable: true,
        get() {
            throw new Error('boom');
        },
    });
    assert.deepEqual(toPlain(node), { name: 'root' });
    let deep = { leaf: true };
    for (let i = 0; i < 50; i += 1) deep = { next: deep };
    assert.doesNotThrow(() => JSON.stringify(toPlain(deep)));
});

// ---- ddb.configure -------------------------------------------------------------------------

test('configure overrides ddb-importer settings in memory, never saves or logs them', async () => {
    const logged = [];
    const spies = {};
    for (const level of ['warn', 'error']) {
        spies[level] = logger[level];
        logger[level] = (...args) => logged.push(args);
    }
    try {
        const configured = await configure();
        assert.deepEqual(configured.data, { ok: true });
        await configure();
    } finally {
        Object.assign(logger, spies);
    }
    assert.equal(JSON.stringify(logged).includes(COOKIE), false);
    const get = (key) => globalThis.game.settings.get('ddb-importer', key);
    assert.equal(get('cobalt-cookie'), COOKIE);
    assert.equal(get('cobalt-cookie-local'), false);
    assert.equal(get('custom-proxy'), true);
    assert.equal(get('api-endpoint'), PROXY);
    assert.equal(get('beta-key'), '');
    assert.equal(get('patreon-tier'), 'stored:ddb-importer/patreon-tier');
    assert.equal(
        globalThis.game.settings.get('core', 'cobalt-cookie'),
        'stored:core/cobalt-cookie',
    );
    assert.deepEqual(calls, []);
});

test('a second configure replaces the values', async () => {
    await configure();
    await op('ddb.configure', { cookie: 'other', proxyUrl: 'http://elsewhere:3000' });
    assert.equal(globalThis.game.settings.get('ddb-importer', 'cobalt-cookie'), 'other');
    assert.equal(
        globalThis.game.settings.get('ddb-importer', 'api-endpoint'),
        'http://elsewhere:3000',
    );
});

test('configure refuses a non-http proxy address without echoing the cookie', async () => {
    const result = await op('ddb.configure', { cookie: COOKIE, proxyUrl: 'javascript:alert(1)' });
    assert.equal(result.ok, false);
    assert.equal(result.error.includes(COOKIE), false);
    assert.equal(
        globalThis.game.settings.get('ddb-importer', 'cobalt-cookie'),
        'stored:ddb-importer/cobalt-cookie',
    );
});

// ---- ddb.configure: image relay ------------------------------------------------------------

const RELAY = 'http://ddb-cors:8080/';
const CORS_KEYS = ['cors-endpoint', 'cors-encode', 'cors-strip-protocol', 'cors-path-prefix'];
const corsSettings = () =>
    CORS_KEYS.map((key) => globalThis.game.settings.get('ddb-importer', key));
const STORED_CORS = CORS_KEYS.map((key) => `stored:ddb-importer/${key}`);
const configureRelay = (corsUrl) =>
    op('ddb.configure', { cookie: COOKIE, proxyUrl: PROXY, corsUrl }, 'cfg');

/** The URL ddb-importer 7.4.3 fetches an image from (`FileHelper.uploadRemoteImage`). */
function importerImageUrl(url) {
    const [endpoint, encode, strip, prefix] = corsSettings();
    const path = strip ? url.replace(/^https:\/\//, () => prefix) : `${prefix}${url}`;
    return endpoint + (encode ? encodeURIComponent(path) : path);
}

test('configure with corsUrl points ddb-importer image downloads at the relay, in memory', async () => {
    const configured = await configureRelay(RELAY);
    assert.deepEqual(configured.data, { ok: true });
    assert.deepEqual(corsSettings(), [RELAY, false, true, 'ddb/']);
    assert.equal(
        importerImageUrl('https://media.dndbeyond.com/a/b.png'),
        'http://ddb-cors:8080/ddb/media.dndbeyond.com/a/b.png',
    );
    assert.deepEqual(calls, []);
});

test('the relay address gets exactly one trailing slash', async () => {
    for (const given of ['http://ddb-cors:8080', 'http://ddb-cors:8080//']) {
        await configureRelay(given);
        assert.equal(corsSettings()[0], RELAY);
    }
    await configureRelay('https://relay.example/cors');
    assert.equal(corsSettings()[0], 'https://relay.example/cors/');
});

test('configure without corsUrl leaves ddb-importer its own image settings', async () => {
    await configure();
    assert.deepEqual(corsSettings(), STORED_CORS);
    await configureRelay(RELAY);
    await configure();
    assert.deepEqual(corsSettings(), STORED_CORS);
});

test('configure refuses a corsUrl that is not a plain http(s) address, changing nothing', async () => {
    const bad = [
        '',
        null,
        8080,
        'javascript:alert(1)',
        'ftp://ddb-cors/',
        'ddb-cors:8080',
        'http://',
        'http://ddb cors/',
        'http://ddb-cors:8080/?url=',
        'http://ddb-cors:8080/#x',
    ];
    for (const corsUrl of bad) {
        const result = await configureRelay(corsUrl);
        assert.equal(result.ok, false, String(corsUrl));
        assert.equal(result.error, 'bad argument: corsUrl');
        assert.deepEqual(corsSettings(), STORED_CORS);
        assert.equal(
            globalThis.game.settings.get('ddb-importer', 'cobalt-cookie'),
            'stored:ddb-importer/cobalt-cookie',
        );
    }
});

test('unconfigure restores all four image settings', async () => {
    await configureRelay(RELAY);
    await op('ddb.unconfigure', {});
    assert.deepEqual(corsSettings(), STORED_CORS);
});

test('only the bridge user can point image downloads at a relay', async () => {
    bridgeUserSetting = 'DM';
    const result = await configureRelay(RELAY);
    assert.equal(result.error, 'actor ops need the bridge user');
    assert.deepEqual(corsSettings(), STORED_CORS);
});

// ---- ddb.unconfigure -----------------------------------------------------------------------

test('unconfigure puts the settings back as they were, without a reload', async () => {
    const settingsGet = globalThis.game.settings.get;
    await configure();
    const result = await op('ddb.unconfigure', {});
    assert.deepEqual([result.ok, result.data], [true, { ok: true }]);
    assert.equal(globalThis.game.settings.get, settingsGet);
    assert.equal(
        globalThis.game.settings.get('ddb-importer', 'cobalt-cookie'),
        'stored:ddb-importer/cobalt-cookie',
    );
    const imported = await op('actor.import', importArgs());
    assert.equal(imported.error, 'ddb not configured');
    assert.deepEqual(calls, []);
});

test('unconfigure before any configure answers ok and changes nothing', async () => {
    const settingsGet = globalThis.game.settings.get;
    const unconfigured = await op('ddb.unconfigure', {});
    assert.equal(unconfigured.ok, true);
    assert.equal(globalThis.game.settings.get, settingsGet);
});

test('configure works again after unconfigure', async () => {
    await configure();
    await op('ddb.unconfigure', {});
    await op('ddb.configure', { cookie: 'fresh', proxyUrl: PROXY });
    assert.equal(globalThis.game.settings.get('ddb-importer', 'cobalt-cookie'), 'fresh');
    const imported = await op('actor.import', importArgs());
    assert.equal(imported.ok, true);
});

test('a wrapper added on top of ours keeps working, and ours only passes reads through', async () => {
    await configure();
    const ours = globalThis.game.settings.get;
    globalThis.game.settings.get = function get(namespace, key) {
        return key === 'theirs' ? 'their value' : ours.call(this, namespace, key);
    };
    const theirs = globalThis.game.settings.get;
    await op('ddb.unconfigure', {});
    assert.equal(globalThis.game.settings.get, theirs);
    assert.equal(globalThis.game.settings.get('x', 'theirs'), 'their value');
    assert.equal(
        globalThis.game.settings.get('ddb-importer', 'cobalt-cookie'),
        'stored:ddb-importer/cobalt-cookie',
    );
    const imported = await op('actor.import', importArgs());
    assert.equal(imported.error, 'ddb not configured');
    await configure();
    assert.equal(globalThis.game.settings.get('ddb-importer', 'cobalt-cookie'), COOKIE);
});

test('unconfigure needs the bridge user', async () => {
    await configure();
    globalThis.game.user = { id: 'u-dm', isGM: true };
    const result = await op('ddb.unconfigure', {});
    assert.deepEqual([result.ok, result.error], [false, 'actor ops need the bridge user']);
    assert.equal(globalThis.game.settings.get('ddb-importer', 'cobalt-cookie'), COOKIE);
});

// ---- actor.import --------------------------------------------------------------------------

test('import calls importCharacterById for a new actor and puts it in the folder', async () => {
    addFolder('fd', 'dnd');
    await configure();
    const result = await op('actor.import', importArgs());
    assert.equal(result.ok, true, result.error);
    assert.deepEqual(calls, [
        ['createFolder', { name: 'Characters', type: 'Actor', folder: 'fd' }, { dndOp: 'op1' }],
        ['importById', 42, 'f2'],
        [
            'update',
            'Actor.fresh',
            { ownership: { default: 0, u1: 3 } },
            { dndOp: 'op1', recursive: false },
        ],
    ]);
    assert.equal(result.data.uuid, 'Actor.fresh');
});

test('import creates the whole folder path when missing and ignores folders of other types', async () => {
    addFolder('fj', 'dnd', null, 'JournalEntry');
    await configure();
    await op('actor.import', importArgs());
    assert.deepEqual(
        calls.filter(([name]) => name === 'createFolder').map(([, data]) => data),
        [
            { name: 'dnd', type: 'Actor', folder: null },
            { name: 'Characters', type: 'Actor', folder: 'f2' },
        ],
    );
});

test('import reuses an existing actor uuid, whatever its folder or name', async () => {
    new FakeActor('a1', { name: 'Renamed', folder: 'elsewhere' });
    await configure();
    const result = await op('actor.import', importArgs({ actorUuid: 'Actor.a1' }));
    assert.equal(result.ok, true, result.error);
    assert.deepEqual(calls, [
        ['import', 'Actor.a1', 'function'],
        [
            'update',
            'Actor.a1',
            { ownership: { default: 0, u1: 3 } },
            { dndOp: 'op1', recursive: false },
        ],
    ]);
    assert.equal(result.data.uuid, 'Actor.a1');
});

test('import without a uuid reuses the actor already linked to the character', async () => {
    new FakeActor('other', { characterId: 7 });
    new FakeActor('npc', { type: 'npc' });
    new FakeActor('linked', { characterId: '42', folder: 'elsewhere' });
    await configure();
    const result = await op('actor.import', importArgs());
    assert.equal(result.ok, true, result.error);
    assert.equal(result.data.uuid, 'Actor.linked');
    assert.deepEqual(withoutConfigure(calls), [
        ['import', 'Actor.linked', 'function'],
        [
            'update',
            'Actor.linked',
            { ownership: { default: 0, u1: 3 } },
            { dndOp: 'op1', recursive: false },
        ],
    ]);
    assert.equal(actors.has('fresh'), false);
});

test('an unresolvable uuid reuses the actor already linked to the character', async () => {
    new FakeActor('linked');
    await configure();
    const result = await op('actor.import', importArgs({ actorUuid: 'Actor.gone' }));
    assert.equal(result.data.uuid, 'Actor.linked');
    assert.equal(
        calls.some(([name]) => name === 'importById'),
        false,
    );
});

test('several linked actors: the most recently modified is reused, logged without names', async () => {
    const logged = [];
    const saved = logger.debug;
    logger.debug = (...args) => logged.push(args.join(' '));
    try {
        new FakeActor('old', { name: 'Old Name', modifiedTime: 100 });
        new FakeActor('new', { name: 'New Name', modifiedTime: 300 });
        new FakeActor('mid', { name: 'Mid Name', modifiedTime: 200 });
        await configure();
        const result = await op('actor.import', importArgs());
        assert.equal(result.data.uuid, 'Actor.new');
    } finally {
        logger.debug = saved;
    }
    assert.equal(logged.length, 1);
    assert.match(logged[0], /3 actors/);
    assert.equal(/Name/.test(logged[0]), false);
});

test('import falls back to a new actor when the uuid no longer resolves', async () => {
    await configure();
    const result = await op('actor.import', importArgs({ actorUuid: 'Actor.gone' }));
    assert.equal(result.ok, true, result.error);
    assert.equal(result.data.uuid, 'Actor.fresh');
    assert.ok(calls.some(([name]) => name === 'importById'));
});

for (const [label, uuid, error] of [
    ['an npc', 'Actor.n1', 'not a character: Actor.n1'],
    [
        "another world's (compendium) uuid",
        'Compendium.x.y.Actor.a1',
        'only world actors are allowed',
    ],
    ['an embedded uuid', 'Actor.a1.Item.i1', 'only world actors are allowed'],
    ['a journal uuid', 'JournalEntry.j1', 'only world actors are allowed'],
]) {
    test(`import refuses ${label}`, async () => {
        new FakeActor('n1', { type: 'npc' });
        new FakeActor('a1');
        await configure();
        const result = await op('actor.import', importArgs({ actorUuid: uuid }));
        assert.deepEqual([result.ok, result.error], [false, error]);
        assert.deepEqual(calls, []);
    });
}

test('import refuses an actor linked to another D&D Beyond character', async () => {
    new FakeActor('a1', { characterId: 7 });
    await configure();
    const result = await op('actor.import', importArgs({ actorUuid: 'Actor.a1' }));
    assert.equal(result.ok, false);
    assert.match(result.error, /linked to D&D Beyond character 7/);
    assert.deepEqual(calls, []);
});

test('import without ddb-importer errors', async () => {
    await configure();
    ddbModule.active = false;
    const inactive = await op('actor.import', importArgs());
    assert.equal(inactive.error, 'ddb-importer not active');
    globalThis.game.modules.delete('ddb-importer');
    const missing = await op('actor.import', importArgs());
    assert.equal(missing.error, 'ddb-importer not active');
    assert.deepEqual(calls, []);
});

test('import refuses until configure ran in this client', async () => {
    const result = await op('actor.import', importArgs());
    assert.equal(result.error, 'ddb not configured');
    assert.deepEqual(calls, []);
});

test('import validates its args', async () => {
    await configure();
    for (const bad of [
        { ddbCharacterId: '42' },
        { ddbCharacterId: 0 },
        { folderName: 'dnd//Characters' },
        { ownership: { u1: 3 } },
        { ownership: { default: 9 } },
    ]) {
        const result = await op('actor.import', importArgs(bad));
        assert.equal(result.ok, false, JSON.stringify(bad));
    }
    assert.deepEqual(calls, []);
});

test('import takes ownership levels 0 to 3 only, -1 (inherit) included in the refusal', async () => {
    await configure();
    for (const ownership of [
        { default: -1 },
        { default: 0, u1: -1 },
        { default: 0, u1: 4 },
        { default: 0, u1: 1.5 },
        { default: '3' },
    ]) {
        const result = await op('actor.import', importArgs({ ownership }));
        assert.deepEqual(
            [result.ok, result.error],
            [false, 'bad argument: ownership'],
            JSON.stringify(ownership),
        );
    }
    assert.deepEqual(calls, []);
});

test('import drops ownership keys of users the world lacks and names them in the answer', async () => {
    await configure();
    const result = await op(
        'actor.import',
        importArgs({ ownership: { default: 0, u1: 3, ghost: 2, other: 1 } }),
    );
    assert.equal(result.ok, true, result.error);
    assert.deepEqual(calls.at(-1), [
        'update',
        'Actor.fresh',
        { ownership: { default: 0, u1: 3 } },
        { dndOp: 'op1', recursive: false },
    ]);
    assert.deepEqual(result.data.ignoredOwnership, ['ghost', 'other']);
});

test('an import whose ownership names only known users answers no ignoredOwnership', async () => {
    await configure();
    const result = await op('actor.import', importArgs());
    assert.equal('ignoredOwnership' in result.data, false);
});

test('import accepts every level from 0 to 3 for known users', async () => {
    await configure();
    const ownership = { default: 0, u1: 3, u2: 1, 'u-dm': 2 };
    const result = await op('actor.import', importArgs({ ownership }));
    assert.equal(result.ok, true, result.error);
    assert.deepEqual(calls.at(-1), [
        'update',
        'Actor.fresh',
        { ownership },
        { dndOp: 'op1', recursive: false },
    ]);
});

const NO_DATA =
    'ddb-importer import failed: no character data (check that the character is public on D&D Beyond and that the D&D Beyond login is valid)';

test('a failed import deletes the half-made actor and says what to check', async () => {
    // ddb-importer 7.4.3 reports a failed fetch (private character, expired cookie, proxy error)
    // only to its own log and returns false: the notifier stays silent.
    importResult = false;
    await configure();
    const result = await op('actor.import', importArgs());
    assert.deepEqual([result.ok, result.error], [false, NO_DATA]);
    assert.deepEqual(
        withoutConfigure(calls).filter(([name]) => name !== 'createFolder'),
        [
            ['importById', 42, 'f2'],
            ['delete', 'Actor.fresh', { dndOp: 'op1' }],
        ],
    );
    assert.equal(actors.has('fresh'), false);
});

test('a failed re-import says what to check', async () => {
    new FakeActor('a1');
    importResult = false;
    await configure();
    const result = await op('actor.import', importArgs({ actorUuid: 'Actor.a1' }));
    assert.deepEqual([result.ok, result.error], [false, NO_DATA]);
});

test('a processing error ddb-importer sends to the notifier is reported', async () => {
    importResult = false;
    notifierError = 'Failed to parse features';
    await configure();
    const result = await op('actor.import', importArgs());
    assert.equal(result.error, 'ddb-importer import failed: Failed to parse features');
});

test('import errors never carry the cookie', async () => {
    await configure();
    importResult = false;
    notifierError = `Error retrieving Character: cobalt ${COOKIE} rejected`;
    const echoed = await op('actor.import', importArgs());
    assert.equal(
        echoed.error,
        'ddb-importer import failed: Error retrieving Character: cobalt [cookie] rejected',
    );
    ddbModule.api.importCharacterById = async () => {
        throw new Error(`fetch failed for ${COOKIE}`);
    };
    const thrown = await op('actor.import', importArgs());
    assert.equal(thrown.error, 'ddb-importer import failed: fetch failed for [cookie]');
    new FakeActor('a1');
    ddbModule.api.importCharacter = async () => {
        throw new Error(`reimport failed for ${COOKIE}`);
    };
    const rethrown = await op('actor.import', importArgs({ actorUuid: 'Actor.a1' }));
    assert.equal(rethrown.error, 'ddb-importer import failed: reimport failed for [cookie]');
});

test("a re-import refuses while this browser keeps ddb-importer's own cookie for the actor", async () => {
    new FakeActor('a1');
    storage.set('ddb-cobalt-cookie-a1', 'a-cookie-of-its-own');
    await configure();
    const result = await op('actor.import', importArgs({ actorUuid: 'Actor.a1' }));
    assert.deepEqual(
        [result.ok, result.error],
        [
            false,
            "this browser keeps ddb-importer's own D&D Beyond cookie for Actor.a1 (localStorage ddb-cobalt-cookie-<actor id>); clear that actor's cookie in ddb-importer's Character Manager",
        ],
    );
    assert.equal(result.error.includes('a-cookie-of-its-own'), false);
    assert.deepEqual(withoutConfigure(calls), []);
});

test("another actor's stored cookie doesn't stop a re-import", async () => {
    new FakeActor('a1');
    storage.set('ddb-cobalt-cookie-zz', 'x');
    await configure();
    const imported = await op('actor.import', importArgs({ actorUuid: 'Actor.a1' }));
    assert.equal(imported.ok, true);
});

test('an import redacts a new cookie configured while it runs, and the one it started with', async () => {
    await configure();
    ddbModule.api.importCharacterById = async () => {
        await op('ddb.configure', { cookie: 'newer-cobalt-value', proxyUrl: PROXY }, 'cfg2');
        throw new Error(`failed for newer-cobalt-value and ${COOKIE}`);
    };
    const result = await op('actor.import', importArgs());
    assert.equal(result.error, 'ddb-importer import failed: failed for [cookie] and [cookie]');
});

test('an import still redacts the cookie when the settings are dropped while it runs', async () => {
    await configure();
    ddbModule.api.importCharacterById = async () => {
        unconfigureDdb(); // the bridge stopped in this client mid-import
        throw new Error(`fetch failed for ${COOKIE}`);
    };
    const result = await op('actor.import', importArgs());
    assert.equal(result.error, 'ddb-importer import failed: fetch failed for [cookie]');
});

// ---- one actor write at a time -------------------------------------------------------------

/** A promise and the function that settles it. */
function gate() {
    const { promise, resolve } = Promise.withResolvers();
    return { opened: promise, open: resolve };
}

/**
 * Makes the first `importCharacterById` create its actor, then wait for `release` before answering
 * `firstResult`; later calls behave as the default fake. Resolves `started` once the actor exists.
 */
function holdFirstImport(firstResult) {
    const started = gate();
    const release = gate();
    const fallback = ddbModule.api.importCharacterById;
    let isFirst = true;
    ddbModule.api.importCharacterById = async (id, notifier, folderId) => {
        if (!isFirst) return fallback(id, notifier, folderId);
        isFirst = false;
        calls.push(['importById', id, folderId]);
        new FakeActor('fresh', { name: 'New Actor', folder: folderId, characterId: id });
        started.open();
        await release.opened;
        return firstResult;
    };
    return { started: started.opened, release: release.open };
}

test('a retried import waits for the one still running, which keeps its actor', async () => {
    await configure();
    const held = holdFirstImport(true);
    const first = op('actor.import', importArgs(), 'op1');
    await held.started;
    const retry = op('actor.import', importArgs(), 'op2');
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(
        calls.some(([name]) => name === 'import'),
        false,
        'the retry must not start while the first import runs',
    );
    held.release();
    const [one, two] = await Promise.all([first, retry]);
    assert.deepEqual([one.ok, two.ok], [true, true], `${one.error} ${two.error}`);
    assert.deepEqual([one.data.uuid, two.data.uuid], ['Actor.fresh', 'Actor.fresh']);
    assert.equal(actors.has('fresh'), true);
    assert.deepEqual(
        withoutConfigure(calls)
            .filter(([name]) => name !== 'createFolder')
            .map((call) => [call[0], call.at(-1)?.dndOp]),
        [
            ['importById', undefined],
            ['update', 'op1'],
            ['import', undefined],
            ['update', 'op2'],
        ],
    );
});

test('a retry issued while a failing import runs never answers with the actor it deletes', async () => {
    await configure();
    const held = holdFirstImport(false);
    const first = op('actor.import', importArgs(), 'op1');
    await held.started;
    const retry = op('actor.import', importArgs(), 'op2');
    held.release();
    const [one, two] = await Promise.all([first, retry]);
    assert.equal(one.ok, false);
    assert.equal(two.ok, true, two.error);
    assert.equal(actors.has(two.data.uuid.slice('Actor.'.length)), true);
    assert.deepEqual(
        withoutConfigure(calls)
            .filter(([name]) => name !== 'createFolder')
            .map((call) => [call[0], call.at(-1)?.dndOp ?? null]),
        [
            ['importById', null],
            ['delete', 'op1'],
            ['importById', null],
            ['update', 'op2'],
        ],
    );
});

test('an op that throws does not block the next actor write', async () => {
    await configure();
    new FakeActor('a1', { characterId: 7 });
    ddbModule.api.importCharacterById = async () => {
        throw new Error('ddb-importer crashed');
    };
    const failed = await op('actor.import', importArgs(), 'op1');
    assert.equal(failed.ok, false);
    const patched = await op('actor.patch', { actorUuid: 'Actor.a1', state: { hp_current: 1 } });
    assert.deepEqual(patched.data, { ok: true });
    const refused = await op('actor.patch', { actorUuid: 'Actor.gone', state: {} });
    assert.equal(refused.ok, false);
    const again = await op('actor.patch', { actorUuid: 'Actor.a1', state: { hp_current: 2 } });
    assert.deepEqual(again.data, { ok: true });
});

test('a patch issued during an import waits for it', async () => {
    await configure();
    new FakeActor('a1', { characterId: 7 });
    const held = holdFirstImport(true);
    const importing = op('actor.import', importArgs(), 'op1');
    await held.started;
    const patching = op('actor.patch', { actorUuid: 'Actor.a1', state: { hp_current: 1 } }, 'op2');
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(
        calls.some(([name, uuid]) => name === 'update' && uuid === 'Actor.a1'),
        false,
    );
    held.release();
    await Promise.all([importing, patching]);
    assert.deepEqual(
        calls.filter(([name]) => name === 'update').map((call) => call.at(-1).dndOp),
        ['op1', 'op2'],
    );
});

// ---- bridge user only ----------------------------------------------------------------------

test('a GM client that is not the bridge user refuses configure, import and patch', async () => {
    sheetActor();
    globalThis.game.user = { id: 'u-dm', isGM: true };
    const refused = [
        await configure(),
        await op('actor.import', importArgs({ actorUuid: 'Actor.a1' })),
        await op('actor.patch', { actorUuid: 'Actor.a1', state: STATE }),
    ];
    for (const result of refused) {
        assert.deepEqual([result.ok, result.error], [false, 'actor ops need the bridge user']);
    }
    assert.equal(
        globalThis.game.settings.get('ddb-importer', 'cobalt-cookie'),
        'stored:ddb-importer/cobalt-cookie',
    );
    const readResult = await op('actor.read', { actorUuid: 'Actor.a1' });
    assert.equal(readResult.ok, true);
    assert.deepEqual(calls, []);
});

test('without a bridge user set, configure is refused', async () => {
    bridgeUserSetting = '';
    const configured = await configure();
    assert.equal(configured.error, 'actor ops need the bridge user');
});

test('the bridge user may configure, import and patch', async () => {
    sheetActor();
    const configured = await configure();
    assert.equal(configured.ok, true);
    const imported = await op('actor.import', importArgs({ actorUuid: 'Actor.a1' }));
    assert.equal(imported.ok, true);
    const patched = await op('actor.patch', { actorUuid: 'Actor.a1', state: STATE });
    assert.equal(patched.ok, true);
});

// ---- actor.read ----------------------------------------------------------------------------

function sheetActor() {
    const actor = new FakeActor('a1');
    const activities = new FakeCollection([
        [
            'act1',
            {
                documentName: 'Activity',
                id: 'act1',
                type: 'attack',
                name: 'Strike',
                activation: { type: 'action', value: 1 },
                attack: { ability: 'str', bonus: '', type: { value: 'melee' } },
                damage: {
                    parts: [
                        {
                            get formula() {
                                return '1d8 + 2';
                            },
                            types: new Set(['slashing']),
                        },
                    ],
                },
                uses: { spent: 0, max: '' },
                labels: { toHit: '+5', damage: '1d8 + 2' },
                item: null,
            },
        ],
        [
            'act2',
            {
                id: 'act2',
                type: 'save',
                name: 'Breath',
                activation: { type: 'action' },
                save: { ability: new Set(['dex']), dc: { value: 13, formula: '' } },
                damage: { parts: [] },
                labels: {},
            },
        ],
    ]);
    activities.get('act1').item = actor;
    actor.items.set(
        'i1',
        new FakeItem('i1', {
            name: 'Longsword',
            type: 'weapon',
            flags: { ddbimporter: { id: 900, dndbeyond: {} }, other: { secret: 1 } },
            labels: { attacks: [{ toHit: '+5' }] },
            system: { quantity: 1, uses: { spent: 0, max: 3 }, activities },
        }),
    );
    actor.items.set(
        'c1',
        new FakeItem('c1', {
            name: 'Wizard',
            type: 'class',
            flags: { ddbimporter: { id: 901 } },
            system: {
                levels: 5,
                spellcasting: { progression: 'full', ability: 'int', save: 14, attack: 6 },
            },
        }),
    );
    return actor;
}

test('read returns the prepared actor with items, labels, ddbimporter flags and activities', async () => {
    sheetActor();
    const result = await op('actor.read', { actorUuid: 'Actor.a1' });
    assert.equal(result.ok, true, result.error);
    const payload = result.data;
    assert.deepEqual(
        Object.keys(payload).toSorted((a, b) => a.localeCompare(b)),
        ['items', 'name', 'ownership', 'system', 'type', 'uuid'],
    );
    assert.deepEqual(payload.system.abilities.str, { value: 14, mod: 2 });
    assert.equal(payload.system.attributes.ac.value, 15);
    assert.equal('parent' in payload.system, false);
    const [sword, wizard] = payload.items;
    assert.deepEqual(
        Object.keys(sword).toSorted((a, b) => a.localeCompare(b)),
        ['activities', 'flags', 'id', 'labels', 'name', 'system', 'type'],
    );
    assert.deepEqual(sword.flags, { ddbimporter: { id: 900, dndbeyond: {} } });
    assert.deepEqual(sword.labels, { attacks: [{ toHit: '+5' }] });
    assert.equal('activities' in sword.system, false);
    assert.deepEqual(sword.activities, [
        {
            id: 'act1',
            type: 'attack',
            name: 'Strike',
            activation: { type: 'action', value: 1 },
            save: null,
            attack: { ability: 'str', bonus: '', toHit: '+5', type: { value: 'melee' } },
            damage: { parts: [{ formula: '1d8 + 2', types: ['slashing'] }] },
            healing: null,
            uses: { spent: 0, max: '' },
            labels: { toHit: '+5', damage: '1d8 + 2' },
        },
        {
            id: 'act2',
            type: 'save',
            name: 'Breath',
            activation: { type: 'action' },
            save: { ability: ['dex'], dc: { value: 13 } },
            attack: null,
            damage: { parts: [] },
            healing: null,
            uses: null,
            labels: {},
        },
    ]);
    assert.deepEqual(wizard.system.spellcasting, {
        progression: 'full',
        ability: 'int',
        save: 14,
        attack: 6,
    });
    assert.deepEqual(wizard.activities, []);
    assert.doesNotThrow(() => JSON.stringify(payload));
});

test('read refuses an npc and reports a missing actor', async () => {
    new FakeActor('n1', { type: 'npc' });
    const npc = await op('actor.read', { actorUuid: 'Actor.n1' });
    assert.equal(npc.error, 'not a character: Actor.n1');
    const missing = await op('actor.read', { actorUuid: 'Actor.zz' });
    assert.equal(missing.error, 'not found: Actor.zz');
});

// ---- actor.patch ---------------------------------------------------------------------------

const STATE = {
    hp_current: 12,
    hp_temp: 3,
    death_saves: { success: 1, failure: 2 },
    inspiration: true,
    exhaustion: 2,
    conditions: ['poisoned', 'exhaustion', 'not-a-condition'],
    slots_used: { 1: 1, 2: 5, pact: 1, 9: 1 },
    uses: { 900: 5, 12_345: 1 },
};

test('patch writes only state fields', async () => {
    sheetActor();
    const result = await op('actor.patch', {
        actorUuid: 'Actor.a1',
        state: { ...STATE, system: { abilities: { str: { value: 30 } } }, name: 'Hacked' },
    });
    assert.deepEqual(result.data, { ok: true });
    assert.deepEqual(calls, [
        [
            'update',
            'Actor.a1',
            {
                'system.attributes.hp.value': 12,
                'system.attributes.hp.temp': 3,
                'system.attributes.death.success': 1,
                'system.attributes.death.failure': 2,
                'system.attributes.inspiration': true,
                'system.attributes.exhaustion': 2,
                'system.spells.spell1.value': 3,
                'system.spells.spell2.value': 0,
                'system.spells.pact.value': 1,
            },
            { dndOp: 'op1' },
        ],
        [
            'updateEmbedded',
            'Actor.a1',
            'Item',
            [{ _id: 'i1', 'system.uses.spent': 3 }],
            { dndOp: 'op1' },
        ],
        ['toggle', 'Actor.a1', 'prone', { active: false }],
        ['toggle', 'Actor.a1', 'poisoned', { active: true }],
    ]);
});

test('patch leaves hp alone when the current hp is unknown', async () => {
    sheetActor();
    await op('actor.patch', {
        actorUuid: 'Actor.a1',
        state: { hp_current: null, conditions: ['prone'] },
    });
    assert.deepEqual(calls, []);
});

test('patch refuses a malformed state and writes nothing', async () => {
    sheetActor();
    for (const state of [
        { hp_temp: -1 },
        { exhaustion: 7 },
        { inspiration: 'yes' },
        { death_saves: { success: 4 } },
        { conditions: 'poisoned' },
        { slots_used: { 1: -1 } },
        { uses: { 900: 1.5 } },
    ]) {
        const result = await op('actor.patch', { actorUuid: 'Actor.a1', state });
        assert.equal(result.ok, false, JSON.stringify(state));
    }
    assert.deepEqual(calls, []);
});

/** An item linked to D&D Beyond component `ddbId`, with item uses and activities as given. */
function usesItem(actor, id, ddbId, { uses, activities = {} }) {
    const activityEntries = Object.entries(activities).map(([actId, actUses]) => [
        actId,
        { id: actId, type: 'utility', uses: actUses },
    ]);
    actor.items.set(
        id,
        new FakeItem(id, {
            name: `Item ${id}`,
            type: 'feat',
            flags: { ddbimporter: { id: ddbId } },
            system: {
                uses,
                activities: new FakeCollection(activityEntries),
            },
        }),
    );
}

const usesWrites = () =>
    calls.filter(([name]) => name === 'updateEmbedded').flatMap((call) => call[3]);

test("patch writes an item's uses through its one activity that has uses of its own", async () => {
    const actor = new FakeActor('a1');
    usesItem(actor, 'i1', 900, {
        uses: { spent: 0, max: '' },
        activities: {
            cast: { spent: 0, max: 2 },
            other: { spent: 0, max: '' },
            none: null,
        },
    });
    const result = await op('actor.patch', { actorUuid: 'Actor.a1', state: { uses: { 900: 5 } } });
    assert.equal(result.ok, true, result.error);
    assert.deepEqual(usesWrites(), [{ _id: 'i1', 'system.activities.cast.uses.spent': 2 }]);
});

test("item uses win over an activity's: one D&D Beyond counter is one Foundry counter", async () => {
    const actor = new FakeActor('a1');
    usesItem(actor, 'i1', 900, {
        uses: { spent: 0, max: 4 },
        activities: { cast: { spent: 0, max: 2 } },
    });
    await op('actor.patch', { actorUuid: 'Actor.a1', state: { uses: { 900: 3 } } });
    assert.deepEqual(usesWrites(), [{ _id: 'i1', 'system.uses.spent': 3 }]);
});

test('patch leaves an item alone when several of its activities have uses', async () => {
    const actor = new FakeActor('a1');
    usesItem(actor, 'i1', 900, {
        uses: { spent: 0, max: '' },
        activities: { first: { spent: 0, max: 1 }, second: { spent: 0, max: 1 } },
    });
    await op('actor.patch', { actorUuid: 'Actor.a1', state: { uses: { 900: 1 } } });
    assert.deepEqual(usesWrites(), []);
});

test('patch clamps to a maximum left as a number in a string', async () => {
    const actor = new FakeActor('a1');
    usesItem(actor, 'i1', 900, { uses: { spent: 0, max: ' 3 ' } });
    usesItem(actor, 'i2', 901, {
        uses: { spent: 0, max: '' },
        activities: { cast: { spent: 0, max: '2' } },
    });
    await op('actor.patch', { actorUuid: 'Actor.a1', state: { uses: { 900: 5, 901: 9 } } });
    assert.deepEqual(usesWrites(), [
        { _id: 'i1', 'system.uses.spent': 3 },
        { _id: 'i2', 'system.activities.cast.uses.spent': 2 },
    ]);
});

test('patch leaves uses alone when their maximum is a formula dnd5e could not work out', async () => {
    // dnd5e's prepared data replaces every formula it can evaluate with its total (a missing
    // reference becomes 0); one with dice stays a string and has no maximum to cap the count at.
    const actor = new FakeActor('a1');
    usesItem(actor, 'i1', 900, { uses: { spent: 0, max: '1d4 + @prof' } });
    usesItem(actor, 'i2', 901, {
        uses: { spent: 0, max: '' },
        activities: { cast: { spent: 0, max: '2d4 + 1' } },
    });
    usesItem(actor, 'i3', 902, {
        uses: { spent: 0, max: '1d4' },
        activities: { cast: { spent: 0, max: 2 } },
    });
    await op('actor.patch', {
        actorUuid: 'Actor.a1',
        state: { uses: { 900: 1, 901: 1, 902: 1 } },
    });
    assert.deepEqual(usesWrites(), []);
});

test('items sharing a D&D Beyond id take their own uses only, never an activity', async () => {
    const actor = new FakeActor('a1');
    usesItem(actor, 'i1', 900, { uses: { spent: 0, max: 4 } });
    usesItem(actor, 'i2', 900, {
        uses: { spent: 0, max: '' },
        activities: { cast: { spent: 0, max: 2 } },
    });
    await op('actor.patch', { actorUuid: 'Actor.a1', state: { uses: { 900: 3 } } });
    assert.deepEqual(usesWrites(), [{ _id: 'i1', 'system.uses.spent': 3 }]);
});

test('patch writes nothing for an item with no uses at all', async () => {
    const actor = new FakeActor('a1');
    usesItem(actor, 'i1', 900, { uses: { spent: 0, max: '' } });
    usesItem(actor, 'i2', 901, { uses: { spent: 0, max: null } });
    await op('actor.patch', { actorUuid: 'Actor.a1', state: { uses: { 900: 1, 901: 1 } } });
    assert.deepEqual(calls, []);
});

test('patch refuses an npc or a compendium uuid', async () => {
    new FakeActor('n1', { type: 'npc' });
    const npc = await op('actor.patch', { actorUuid: 'Actor.n1', state: {} });
    assert.equal(npc.ok, false);
    const compendium = await op('actor.patch', { actorUuid: 'Compendium.x.y.Actor.a1', state: {} });
    assert.equal(compendium.ok, false);
    assert.deepEqual(calls, []);
});

// ---- conditions with implied statuses and riders -------------------------------------------

/** dnd5e 5.3.3's status effects (`CONFIG.DND5E.conditionTypes`): implied statuses and riders. */
const DND5E_STATUS_EFFECTS = [
    { id: 'incapacitated' },
    { id: 'paralyzed', statuses: ['incapacitated'] },
    { id: 'petrified', statuses: ['incapacitated'] },
    { id: 'poisoned' },
    { id: 'prone' },
    { id: 'stunned', statuses: ['incapacitated'] },
    { id: 'unconscious', statuses: ['incapacitated'], riders: ['prone'] },
];

/**
 * An actor whose statuses come from its effects, toggled as Foundry 14 and dnd5e 5.3.3 do: each
 * status effect has a static id, so turning one off deletes only its own effect (and every status
 * it carries); turning one on creates it with its implied statuses, plus a separate effect per rider
 * that isn't there yet (`ActiveEffect5e#createRiderConditions`).
 */
class EffectActor extends FakeActor {
    constructor(ownEffects) {
        super('e1');
        this.effects = new Map();
        for (const status of ownEffects) this.#create(status);
    }
    get statuses() {
        const carried = this.effects
            .values()
            .flatMap((effect) => effect.statuses)
            .toArray();
        return new Set(carried);
    }
    set statuses(_ignored) {
        // FakeActor's constructor sets a fixed Set; here statuses are derived from effects
    }
    #create(status) {
        const entry = globalThis.CONFIG.statusEffects.find((effect) => effect.id === status);
        this.effects.set(status, { statuses: [status, ...(entry.statuses ?? [])] });
        const riders = entry.riders ?? [];
        for (const rider of riders) {
            if (!this.effects.has(rider)) this.#create(rider);
        }
    }
    async toggleStatusEffect(id, options) {
        calls.push(['toggle', this.uuid, id, options]);
        if (!options.active) this.effects.delete(id);
        else if (!this.effects.has(id)) this.#create(id);
        return options.active;
    }
}

const ownEffects = (actor) =>
    actor.effects
        .keys()
        .toArray()
        .toSorted((a, b) => a.localeCompare(b));
const toggles = () =>
    calls.filter(([name]) => name === 'toggle').map((call) => [call[2], call[3].active]);
const patchConditions = async (conditions) => {
    const result = await op('actor.patch', { actorUuid: 'Actor.e1', state: { conditions } });
    return result.data;
};

test('stunned to only incapacitated ends incapacitated, and saying it again changes nothing', async () => {
    globalThis.CONFIG.statusEffects = DND5E_STATUS_EFFECTS;
    const actor = new EffectActor(['stunned']);
    assert.deepEqual(await patchConditions(['incapacitated']), { ok: true });
    assert.deepEqual([...actor.statuses], ['incapacitated']);
    assert.deepEqual(toggles(), [
        ['stunned', false],
        ['incapacitated', true],
    ]);
    calls.length = 0;
    await patchConditions(['incapacitated']);
    assert.deepEqual(toggles(), []);
    assert.deepEqual(ownEffects(actor), ['incapacitated']);
});

test('unconscious keeps its prone rider, and saying it again changes nothing', async () => {
    globalThis.CONFIG.statusEffects = DND5E_STATUS_EFFECTS;
    const actor = new EffectActor([]);
    await patchConditions(['unconscious']);
    assert.deepEqual(toggles(), [['unconscious', true]]);
    assert.deepEqual(ownEffects(actor), ['prone', 'unconscious']);
    calls.length = 0;
    await patchConditions(['unconscious']);
    assert.deepEqual(toggles(), []);
    assert.deepEqual(ownEffects(actor), ['prone', 'unconscious']);
});

test('a status only implied by a wanted condition is never toggled off', async () => {
    globalThis.CONFIG.statusEffects = DND5E_STATUS_EFFECTS;
    const actor = new EffectActor(['paralyzed', 'poisoned']);
    await patchConditions(['paralyzed']);
    assert.deepEqual(toggles(), [['poisoned', false]]);
    assert.deepEqual(ownEffects(actor), ['paralyzed']);
});

test('no conditions clears an implying condition and what it implied', async () => {
    globalThis.CONFIG.statusEffects = DND5E_STATUS_EFFECTS;
    const actor = new EffectActor(['unconscious']);
    await patchConditions([]);
    assert.deepEqual(actor.statuses.size, 0);
    calls.length = 0;
    await patchConditions([]);
    assert.deepEqual(toggles(), []);
});

// ---- dnd5e's deprecated spell getters --------------------------------------------------------

test("read skips dnd5e's deprecated spell getters, and only on spells", async () => {
    const read = [];
    class SpellLikeData extends DataModel {
        constructor() {
            super();
            this.level = 1;
            this.method = 'spell';
        }
        get preparation() {
            read.push('preparation');
            return { mode: 'prepared' };
        }
        get sourceClass() {
            read.push('sourceClass');
            return 'wizard';
        }
        get school() {
            return 'evo';
        }
    }
    const actor = new FakeActor('a1');
    actor.items.set(
        's1',
        new FakeItem('s1', { name: 'Bolt', type: 'spell', system: new SpellLikeData() }),
    );
    actor.items.set(
        'f1',
        new FakeItem('f1', { name: 'Odd', type: 'feat', system: new SpellLikeData() }),
    );
    const result = await op('actor.read', { actorUuid: 'Actor.a1' });
    const [spell, feat] = result.data.items;
    assert.deepEqual(spell.system, { level: 1, method: 'spell', school: 'evo' });
    assert.deepEqual(read, ['preparation', 'sourceClass']);
    assert.deepEqual(feat.system.preparation, { mode: 'prepared' });
});
