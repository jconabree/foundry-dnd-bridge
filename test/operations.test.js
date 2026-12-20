import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { handleOp } from '../scripts/operations.js';

const ALLOWED = ['JournalEntry', 'JournalEntryPage', 'Folder'];
const saved = { game: globalThis.game, foundry: globalThis.foundry, CONFIG: globalThis.CONFIG };
let calls;
let docs;

function fakeDoc(documentName, id, fields = {}, parent = null) {
    const doc = {
        documentName,
        id,
        parent,
        uuid: parent ? `${parent.uuid}.${documentName}.${id}` : `${documentName}.${id}`,
        _stats: { modifiedTime: fields.modifiedTime ?? 0 },
        folder: fields.folder ?? null,
        toObject: () => ({ _id: id, ...fields.data }),
        update: async (data, options) => {
            calls.push(['update', doc.uuid, data, options]);
            return doc;
        },
        delete: async (options) => {
            calls.push(['delete', doc.uuid, options]);
            return doc;
        },
        createEmbeddedDocuments: async (name, data, options) => {
            calls.push(['createEmbedded', doc.uuid, name, data, options]);
            return [fakeDoc(name, 'new', { data: data[0] }, doc)];
        },
    };
    docs.set(doc.uuid, doc);
    return doc;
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
    docs = new Map();
    const folderA = fakeDoc('Folder', 'fa');
    const journal = fakeDoc('JournalEntry', 'j1', {
        folder: folderA,
        modifiedTime: Date.parse('2026-12-01T00:00:00Z'),
        data: { name: 'Old' },
    });
    fakeDoc('JournalEntry', 'j2', {
        modifiedTime: Date.parse('2026-12-08T00:00:00Z'),
        data: { name: 'New' },
    });
    fakeDoc('JournalEntryPage', 'p1', { data: { name: 'Page' } }, journal);
    fakeDoc('Actor', 'a1', { data: { name: 'Hero' } });
    const worldDocs = (name) =>
        docs
            .values()
            .filter((d) => d.documentName === name && !d.parent)
            .toArray();
    globalThis.foundry = {
        utils: { fromUuid: async (uuid) => docs.get(uuid) ?? null, parseUuid },
        applications: {
            apps: {
                FilePicker: {
                    implementation: {
                        upload: async (source, path, file, body, options) => {
                            calls.push([
                                'upload',
                                source,
                                path,
                                file.name,
                                file.type,
                                file.size,
                                options,
                            ]);
                            return { status: 'success', path: `${path}/${file.name}` };
                        },
                        createDirectory: async (source, path) => {
                            calls.push(['mkdir', source, path]);
                        },
                    },
                },
            },
        },
    };
    globalThis.CONFIG = Object.fromEntries(
        ['JournalEntry', 'Folder', 'Actor'].map((name) => [
            name,
            {
                documentClass: {
                    create: async (data, options) => {
                        calls.push(['create', name, data, options]);
                        return fakeDoc(name, 'created', { data });
                    },
                },
            },
        ]),
    );
    globalThis.game = {
        world: { id: 'w' },
        user: { can: (permission) => permission === 'FILES_UPLOAD' },
        collections: {
            get: (name) => (Object.hasOwn(globalThis.CONFIG, name) ? worldDocs(name) : undefined),
        },
    };
});

afterEach(() => {
    Object.assign(globalThis, saved);
});

const op = (name, args, id = 'op1') =>
    handleOp({ type: 'op', id, op: name, args }, { allowList: ALLOWED });

test('get returns toObject, or null for a missing document', async () => {
    assert.deepEqual(await op('get', { uuid: 'JournalEntry.j1' }), {
        type: 'result',
        id: 'op1',
        ok: true,
        data: { _id: 'j1', name: 'Old' },
    });
    const missing = await op('get', { uuid: 'JournalEntry.zz' });
    assert.equal(missing.data, null);
});

for (const [name, args] of [
    ['get', { uuid: 'Actor.a1' }],
    ['update', { uuid: 'Actor.a1', data: { name: 'x' } }],
    ['delete', { uuid: 'Actor.a1' }],
    ['create', { documentName: 'Actor', data: { name: 'x' } }],
    ['list', { documentName: 'Actor' }],
]) {
    test(`${name} on a type off the allow-list is refused and touches nothing`, async () => {
        const result = await op(name, args);
        assert.deepEqual(result, {
            type: 'result',
            id: 'op1',
            ok: false,
            error: 'type not allowed: Actor',
        });
        assert.deepEqual(calls, []);
    });
}

test('an embedded page needs both its own type and its parent type allowed', async () => {
    const pageOnly = await handleOp(
        { type: 'op', id: 'o', op: 'get', args: { uuid: 'JournalEntry.j1.JournalEntryPage.p1' } },
        { allowList: ['JournalEntryPage'] },
    );
    assert.equal(pageOnly.error, 'type not allowed: JournalEntry');
    const embedded = await op('get', { uuid: 'JournalEntry.j1.JournalEntryPage.p1' });
    assert.equal(embedded.ok, true);
});

test('compendium documents are refused', async () => {
    const result = await op('get', { uuid: 'Compendium.pkg.pack.JournalEntry.x' });
    assert.deepEqual(result.error, 'only world documents are allowed');
});

test('list filters by folder and modifiedSince', async () => {
    const all = await op('list', { documentName: 'JournalEntry' });
    assert.deepEqual(
        all.data.map((d) => d._id),
        ['j1', 'j2'],
    );
    const inFolder = await op('list', { documentName: 'JournalEntry', folder: 'Folder.fa' });
    assert.deepEqual(
        inFolder.data.map((d) => d._id),
        ['j1'],
    );
    const recent = await op('list', {
        documentName: 'JournalEntry',
        modifiedSince: '2026-12-05T00:00:00Z',
    });
    assert.deepEqual(
        recent.data.map((d) => d._id),
        ['j2'],
    );
});

test('list of an embedded type is an error', async () => {
    const listed = await op('list', { documentName: 'JournalEntryPage' });
    assert.equal(listed.ok, false);
});

test('every write carries the op id as dndOp', async () => {
    await op('create', { documentName: 'JournalEntry', data: { name: 'N' } }, 'c1');
    await op(
        'create',
        { documentName: 'JournalEntryPage', data: { name: 'P' }, parent: 'JournalEntry.j1' },
        'c2',
    );
    await op('update', { uuid: 'JournalEntry.j1', data: { name: 'U' } }, 'u1');
    await op('delete', { uuid: 'JournalEntry.j2' }, 'd1');
    assert.deepEqual(
        calls.map((c) => [c[0], c.at(-1)]),
        [
            ['create', { dndOp: 'c1' }],
            ['createEmbedded', { dndOp: 'c2' }],
            ['update', { dndOp: 'u1' }],
            ['delete', { dndOp: 'd1' }],
        ],
    );
});

test('create with a parent returns the created page; delete returns the uuid', async () => {
    const created = await op('create', {
        documentName: 'JournalEntryPage',
        data: { name: 'P' },
        parent: 'JournalEntry.j1',
    });
    assert.deepEqual(created.data, { _id: 'new', name: 'P' });
    const deleted = await op('delete', { uuid: 'JournalEntry.j2' });
    assert.deepEqual(deleted.data, { uuid: 'JournalEntry.j2' });
});

test('update or delete of a missing document is an error', async () => {
    const updated = await op('update', { uuid: 'JournalEntry.zz', data: {} });
    assert.equal(updated.error, 'not found: JournalEntry.zz');
});

test('upload decodes base64 into a file under the given path', async () => {
    const base64 = Buffer.from('hello').toString('base64');
    const result = await op('upload', {
        path: 'worlds/w/dnd',
        name: 'a.png',
        mime: 'image/png',
        base64,
    });
    assert.deepEqual(result.data, { path: 'worlds/w/dnd/a.png' });
    const upload = calls.find((c) => c[0] === 'upload');
    assert.deepEqual(upload.slice(1), [
        'data',
        'worlds/w/dnd',
        'a.png',
        'image/png',
        5,
        { notify: false },
    ]);
});

test('upload without the permission names FILES_UPLOAD and uploads nothing', async () => {
    globalThis.game.user.can = () => false;
    const result = await op('upload', { path: 'p', name: 'a.png', mime: 'image/png', base64: '' });
    assert.match(result.error, /FILES_UPLOAD/);
    assert.equal(
        calls.some((c) => c[0] === 'upload'),
        false,
    );
});

test('upload refuses paths outside the world folder', async () => {
    const result = await op('upload', {
        path: '../modules/x',
        name: 'a.js',
        mime: 'text/javascript',
        base64: '',
    });
    assert.equal(result.ok, false);
    assert.deepEqual(calls, []);
});

for (const [name, args] of [
    ['get', null],
    ['get', { uuid: 5 }],
    ['update', { uuid: 'JournalEntry.j1', data: 'x' }],
    ['create', { documentName: 'JournalEntry', data: [] }],
    ['list', { documentName: 'JournalEntry', folder: 3 }],
    ['nope', {}],
]) {
    test(`bad args for ${name} answer an error result`, async () => {
        const result = await op(name, args);
        assert.equal(result.ok, false);
        assert.equal(typeof result.error, 'string');
        assert.deepEqual(calls, []);
    });
}

test('a failing Foundry call becomes an error result', async () => {
    docs.get('JournalEntry.j1').update = async () => {
        throw new Error('validation failed');
    };
    const result = await op('update', { uuid: 'JournalEntry.j1', data: { name: '' } });
    assert.deepEqual(result, { type: 'result', id: 'op1', ok: false, error: 'validation failed' });
});

test('info answers the hello info', async () => {
    const result = await handleOp(
        { type: 'op', id: 'i', op: 'info', args: {} },
        { allowList: ALLOWED, info: () => ({ a: 1 }) },
    );
    assert.deepEqual(result.data, { a: 1 });
});
