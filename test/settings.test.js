import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { MODULE_ID, SETTINGS, DEFAULT_ALLOW_LIST, DEFAULT_DND_URL } from '../scripts/constants.js';
import { registerSettings, getSetting } from '../scripts/settings.js';

const originals = { game: globalThis.game, foundry: globalThis.foundry };
let registered;

class FakeField {
    constructor(...args) {
        this.args = args;
        this.options = args.at(-1) ?? {};
    }
}
class StringField extends FakeField {}
class ArrayField extends FakeField {}

beforeEach(() => {
    registered = new Map();
    globalThis.game = {
        settings: {
            register(namespace, key, config) {
                registered.set(key, { namespace, config });
            },
            get: (namespace, key) => `${namespace}/${key}`,
        },
    };
    globalThis.foundry = { data: { fields: { StringField, ArrayField } } };
});

afterEach(() => {
    globalThis.game = originals.game;
    globalThis.foundry = originals.foundry;
});

const scope = (key) => registered.get(key).config.scope;
const config = (key) => registered.get(key).config;

test('registers the four settings under the module namespace', () => {
    registerSettings({ onChange: () => {} });
    assert.deepEqual(
        registered
            .keys()
            .toArray()
            .toSorted((a, b) => a.localeCompare(b)),
        Object.values(SETTINGS).toSorted((a, b) => a.localeCompare(b)),
    );
    for (const { namespace, config } of registered.values()) {
        assert.equal(namespace, MODULE_ID);
        assert.match(config.name, new RegExp(String.raw`^${MODULE_ID}\.settings\.`));
        assert.match(config.hint, new RegExp(String.raw`^${MODULE_ID}\.settings\.`));
    }
});

test('the token and the dnd URL live in this browser only; the rest are world settings', () => {
    registerSettings({ onChange: () => {} });
    assert.equal(scope(SETTINGS.TOKEN), 'client');
    assert.equal(scope(SETTINGS.DND_URL), 'client');
    assert.equal(scope(SETTINGS.ALLOW_LIST), 'world');
    assert.equal(scope(SETTINGS.BRIDGE_USER), 'world');
});

test('defaults: dnd URL, empty token and bridge user, the journal allow-list', () => {
    registerSettings({ onChange: () => {} });
    assert.equal(config(SETTINGS.DND_URL).default, DEFAULT_DND_URL);
    assert.equal(config(SETTINGS.TOKEN).default, '');
    assert.equal(config(SETTINGS.BRIDGE_USER).default, '');
    assert.deepEqual(config(SETTINGS.ALLOW_LIST).default, [...DEFAULT_ALLOW_LIST]);
    assert.equal(config(SETTINGS.ALLOW_LIST).config, false);
});

test('changing any setting calls onChange', () => {
    const calls = [];
    registerSettings({
        onChange: (key) => {
            calls.push(key);
        },
    });
    for (const { config } of registered.values()) config.onChange();
    assert.deepEqual(
        calls.toSorted((a, b) => a.localeCompare(b)),
        Object.values(SETTINGS).toSorted((a, b) => a.localeCompare(b)),
    );
});

test('getSetting reads from the module namespace', () => {
    assert.equal(getSetting(SETTINGS.TOKEN), `${MODULE_ID}/token`);
});
