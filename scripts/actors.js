import logger from './logger.js';
import { OpError, isObject, isString, requireArgs } from './args.js';
import { documentTypesOf } from './allow-list.js';
import { DDB_CONDITIONS, DDB_IMPORTER_ID, SETTINGS } from './constants.js';
import { toPlain } from './plain.js';
import { getSetting } from './settings.js';

/**
 * Writes and ddb-importer's settings override run only in the bridge user's client (normally
 * the headless dnd-sync). When that user is offline the bridge falls back to a person's GM
 * browser, whose own ddb-importer must keep its own settings: its settings form would show the
 * overridden values and could save the cookie into the world.
 */
function requireBridgeUser() {
    const name = getSetting(SETTINGS.BRIDGE_USER);
    const bridgeUser = name ? game.users.getName(name) : null;
    if (!bridgeUser || bridgeUser.id !== game.user?.id) {
        throw new OpError('actor ops need the bridge user');
    }
}

// ---- ddb-importer settings, overridden in this client's memory only --------------------------

/** ddb-importer setting key → the value `configureDdb` answers it with; empty when not configured. */
const ddbOverrides = new Map();
/** Each patched object → `{name, original, wrapper, own}`: what to put back, and whether it was own. */
const patches = new WeakMap();

/** Replaces `target[name]` with `makeWrapper(original)` once; a later call finds it in place. */
function patch(target, name, makeWrapper) {
    if (patches.has(target)) return;
    const original = target[name];
    const wrapper = makeWrapper(original);
    patches.set(target, { name, original, wrapper, own: Object.hasOwn(target, name) });
    target[name] = wrapper;
}

/**
 * Takes a patch out when it is still the outermost one. A wrapper someone put on top of ours
 * stays, and ours stays under it, passing every read through while `ddbOverrides` is empty.
 */
function unpatch(target) {
    const entry = target && patches.get(target);
    if (!entry || target[entry.name] !== entry.wrapper) return;
    if (entry.own) target[entry.name] = entry.original;
    else delete target[entry.name];
    patches.delete(target);
}

/** ddb-importer's image download settings for a relay; it appends the path to the address as is. */
const corsOverrides = (corsUrl) => [
    ['cors-endpoint', corsUrl.replace(/\/*$/, '/')],
    ['cors-encode', false],
    ['cors-strip-protocol', true],
    ['cors-path-prefix', 'ddb/'],
];

/**
 * Answers ddb-importer's cookie and proxy settings from memory in this client, and, given a
 * `corsUrl`, its image relay settings. They are world settings: saving them would put the cookie
 * in plain text in the world's data and backups and point every client at dnd's private proxy and
 * relay. A later call replaces the values. Never logs them.
 *
 * ddb-importer 7.4.3 fetches an image as `cors-endpoint` + the image URL with its `https://`
 * replaced by `cors-path-prefix` (`FileHelper.uploadRemoteImage`; `cors-endpoint` is used because
 * `custom-proxy` is on, `DDBProxy.getCORSProxy`), so a relay gets `<corsUrl>ddb/<host>/<path>`.
 *
 * Exception to the no-monkey-patching rule, approved by the owner on 2026-12-20 (the four `cors-*`
 * settings on 2026-12-25): this replaces
 * `get` on this client's `game.settings` instance (not the ClientSettings prototype), because
 * neither ddb-importer 7.4.3 (its import API takes no cookie or proxy; it reads them through
 * `game.settings.get`) nor Foundry 14 (no hook on setting reads) offers a way to supply these
 * keys. It runs only in the bridge user's client (`requireBridgeUser`) and only once dnd sends
 * `ddb.configure`; `ddb.unconfigure`, the bridge stopping in this client or a reload removes it.
 *
 * ddb-importer reads a per-actor cookie kept in this browser's localStorage before these settings
 * (`ddb-cobalt-cookie-<actor id>`); that isn't overridden: a re-import refuses while one is kept
 * (`reimport`), so no prototype is patched.
 * @param {{cookie: string, proxyUrl: string, corsUrl?: string}} config The D&D Beyond cookie, the
 * proxy address and, optionally, the image relay address.
 */
export function configureDdb({ cookie, proxyUrl, corsUrl }) {
    const overrides = [
        ['cobalt-cookie', cookie],
        ['cobalt-cookie-local', false],
        ['custom-proxy', true],
        ['api-endpoint', proxyUrl],
        ['beta-key', ''],
        ...(corsUrl ? corsOverrides(corsUrl) : []),
    ];
    ddbOverrides.clear();
    for (const [key, value] of overrides) ddbOverrides.set(key, value);
    patch(
        game.settings,
        'get',
        (original) =>
            function get(namespace, key, ...rest) {
                return namespace === DDB_IMPORTER_ID && ddbOverrides.has(key)
                    ? ddbOverrides.get(key)
                    : // eslint-disable-next-line unicorn/no-this-outside-of-class -- the wrapper replaces a method on the game.settings instance and must pass the caller's receiver on to the original
                      original.call(this, namespace, key, ...rest);
            },
    );
}

/**
 * Forgets what `configureDdb` set in this client and takes its wrapper out, so ddb-importer reads
 * its own settings again without a reload.
 */
export function unconfigureDdb() {
    ddbOverrides.clear();
    unpatch(read(() => game.settings));
}

/** Text from ddb-importer with each of `cookies` taken out, in case an error message echoes one. */
const withoutCookies = (text, cookies) =>
    cookies.reduce((out, cookie) => (cookie ? out.split(cookie).join('[cookie]') : out), text);

const isDdbConfigured = () => ddbOverrides.size > 0 && patches.has(game.settings);

function ddbApi() {
    const module = game.modules.get(DDB_IMPORTER_ID);
    if (!module?.active) throw new OpError('ddb-importer not active');
    // `any`: fvtt-types doesn't know ddb-importer's `api`.
    const { api } = /** @type {any} */ (module);
    if (
        typeof api?.importCharacterById !== 'function' ||
        typeof api.importCharacter !== 'function'
    ) {
        throw new OpError('ddb-importer has no import API');
    }
    if (!isDdbConfigured()) throw new OpError('ddb not configured');
    return api;
}

// ---- payload -----------------------------------------------------------------------------------

function read(getter) {
    try {
        return getter();
    } catch {
        return undefined;
    }
}

const plainOf = (getter) => toPlain(read(getter));

function damagePart(part) {
    if (!isObject(part)) return null;
    const types = plainOf(() => part.types);
    return { formula: plainOf(() => part.formula), types: Array.isArray(types) ? types : [] };
}

function activityPayload(activity) {
    const save = read(() => activity.save);
    const attack = read(() => activity.attack);
    const parts = read(() => activity.damage?.parts);
    const healing = read(() => activity.healing);
    return {
        id: plainOf(() => activity.id),
        type: plainOf(() => activity.type),
        name: plainOf(() => activity.name),
        activation: plainOf(() => activity.activation),
        save: isObject(save)
            ? { ability: plainOf(() => save.ability), dc: { value: plainOf(() => save.dc?.value) } }
            : null,
        attack: isObject(attack)
            ? {
                  ability: plainOf(() => attack.ability),
                  bonus: plainOf(() => attack.bonus),
                  toHit: plainOf(() => activity.labels?.toHit),
                  type: plainOf(() => attack.type),
              }
            : null,
        damage: { parts: Array.from(parts ?? [], damagePart).filter(Boolean) },
        healing: damagePart(healing),
        uses: plainOf(() => activity.uses),
        labels: plainOf(() => activity.labels),
    };
}

/** The item's prepared activities (a dnd5e collection, or a plain object in older data). */
function activityList(item) {
    const activities = read(() => item.system?.activities);
    if (!isObject(activities)) return [];
    const list =
        typeof activities.values === 'function'
            ? activities.values().toArray()
            : Object.values(activities);
    return list.filter(isObject);
}

const activitiesOf = (item) => activityList(item).map(activityPayload);

/**
 * Getters dnd5e 5.3.3 deprecates on spell data (`SpellData#preparation` since 5.1, `#sourceClass`
 * since 5.3, both removed in 6.0): reading one logs a compatibility warning, and dnd doesn't use them.
 * `toPlain` walks every getter, so spells leave them out. Spells are told by the item's type, not the
 * data model's class, whose name a bundler may change.
 */
const DEPRECATED_SPELL_GETTERS = ['preparation', 'sourceClass'];

const systemOmit = (item) =>
    item.type === 'spell' ? ['activities', ...DEPRECATED_SPELL_GETTERS] : ['activities'];

function itemPayload(item) {
    return {
        id: item.id,
        name: item.name,
        type: item.type,
        system: toPlain(item.system, { omit: systemOmit(item) }) ?? {},
        labels: plainOf(() => item.labels) ?? {},
        flags: { ddbimporter: plainOf(() => item.flags?.ddbimporter) ?? {} },
        activities: activitiesOf(item),
    };
}

/**
 * The prepared actor as dnd's mapper reads it: derived `system` values, and per item its
 * `system`, `labels`, `flags.ddbimporter` and prepared activities.
 * @param {Actor} actor A prepared character actor.
 * @returns {object}
 */
export function actorPayload(actor) {
    return {
        uuid: actor.uuid,
        name: actor.name,
        type: actor.type,
        system: toPlain(actor.system) ?? {},
        ownership: toPlain(actor.ownership) ?? {},
        items: Array.from(actor.items.values(), itemPayload),
    };
}

// ---- resolving ---------------------------------------------------------------------------------

/** A world character actor by uuid, or null when the uuid no longer resolves. */
async function characterByUuid(uuid) {
    const types = documentTypesOf(uuid);
    if (types?.length !== 1 || types[0] !== 'Actor') {
        throw new OpError('only world actors are allowed');
    }
    // `any`: fvtt-types has no `character` Actor subtype.
    const actor = /** @type {any} */ (await foundry.utils.fromUuid(uuid));
    if (!actor) return null;
    if (actor.documentName !== 'Actor' || actor.type !== 'character') {
        throw new OpError(`not a character: ${uuid}`);
    }
    return actor;
}

async function requireCharacter(uuid) {
    const actor = await characterByUuid(uuid);
    if (!actor) throw new OpError(`not found: ${uuid}`);
    return actor;
}

// ---- import ------------------------------------------------------------------------------------

/** NONE, LIMITED, OBSERVER, OWNER. INHERIT (-1) means nothing on a world actor. */
const OWNERSHIP_LEVELS = new Set([0, 1, 2, 3]);
const isOwnership = (value) =>
    isObject(value) &&
    Object.hasOwn(value, 'default') &&
    Object.values(value).every((level) => OWNERSHIP_LEVELS.has(level));

const isFolderPath = (value) =>
    isString(value) && value.split('/').every((segment) => segment.trim().length > 0);
const isPositiveInteger = (value) => Number.isSafeInteger(value) && value > 0;

/**
 * The ownership without keys of users this world doesn't have (a stale mapping in dnd: they can't
 * be granted anything, and Foundry ids are random, so no later user inherits them), and those keys.
 * @returns {{ownership: object, ignored: string[]}}
 */
function knownOwnership(ownership) {
    const ignored = Object.keys(ownership).filter((id) => id !== 'default' && !game.users.get(id));
    const known = Object.fromEntries(
        Object.entries(ownership).filter(([id]) => !ignored.includes(id)),
    );
    return { ownership: known, ignored };
}

async function ensureFolderPath(path, opId) {
    // `any`: fvtt-types doesn't know the `dndOp` option.
    const folderClass = /** @type {any} */ (CONFIG.Folder.documentClass);
    let parentId = null;
    for (const segment of path.split('/')) {
        const name = segment.trim();
        const existing = game.folders
            .values()
            .find(
                (folder) =>
                    folder.type === 'Actor' &&
                    folder.name === name &&
                    (folder.folder?.id ?? null) === parentId,
            );
        const folder =
            existing ??
            (await folderClass.create({ name, type: 'Actor', folder: parentId }, { dndOp: opId }));
        if (!folder) throw new OpError(`could not create the folder ${name}`);
        parentId = folder.id;
    }
    return parentId;
}

const linkedCharacterId = (actor) => actor.flags?.ddbimporter?.dndbeyond?.characterId;

/**
 * @returns {IteratorObject<any>} `any`: fvtt-types has no `character` Actor subtype, ddb-importer's
 * flags or the `dndOp` option.
 */
const worldActors = () => game.actors.values();

/**
 * The world character already linked to this D&D Beyond character, so an import whose answer dnd
 * never received (a timeout) is re-imported in place instead of duplicated. With several, the most
 * recently modified.
 * @returns {Actor | null}
 */
function linkedActor(ddbCharacterId) {
    const linked = worldActors()
        .filter(
            (actor) =>
                actor.type === 'character' && Number(linkedCharacterId(actor)) === ddbCharacterId,
        )
        .toArray()
        .toSorted((a, b) => (b._stats?.modifiedTime ?? 0) - (a._stats?.modifiedTime ?? 0));
    if (linked.length > 1) {
        logger.debug(
            `${linked.length} actors are linked to D&D Beyond character ${ddbCharacterId}; re-importing the most recently modified, ${linked[0].uuid}`,
        );
    }
    return linked[0] ?? null;
}

const NO_DATA =
    'no character data (check that the character is public on D&D Beyond and that the D&D Beyond login is valid)';

/**
 * Runs one ddb-importer import call. ddb-importer 7.4.3 reports a failed fetch only to its log
 * and returns false, so a failure without a notice gets a hint instead. Never throws.
 * @returns {Promise<{imported: boolean, failure: string}>} `failure` is redacted.
 */
async function runImport(call) {
    // The cookie as the import starts: an unconfigure while it runs must not stop the redaction.
    const cookie = ddbOverrides.get('cobalt-cookie');
    const errors = [];
    const notifier = (title, { message = false, isError = false } = {}) => {
        if (isError) errors.push(String(message || title));
    };
    let isImported = false;
    try {
        isImported = Boolean(await call(notifier));
    } catch (error) {
        errors.push(error instanceof Error ? error.message : String(error));
    }
    // and the current one: a configure while it ran may have handed ddb-importer a new cookie
    const cookies = [cookie, ddbOverrides.get('cobalt-cookie')];
    return { imported: isImported, failure: withoutCookies(errors.at(-1) ?? NO_DATA, cookies) };
}

const importFailed = (failure) => new OpError(`ddb-importer import failed: ${failure}`);

/**
 * ddb-importer's Character Manager can keep a cookie for one actor in this browser's localStorage
 * (`ddb-cobalt-cookie-<actor id>`), which it reads before the settings dnd configured. dnd's headless
 * client starts each browser context empty, so this only happens in a person's own browser; refuse
 * rather than import with a cookie dnd doesn't know. Never reads the value into the error.
 */
function requireNoOwnCookie(actor) {
    const kept = read(() => globalThis.localStorage?.getItem(`ddb-cobalt-cookie-${actor.id}`));
    if (kept !== null && kept !== undefined) {
        throw new OpError(
            `this browser keeps ddb-importer's own D&D Beyond cookie for ${actor.uuid} (localStorage ddb-cobalt-cookie-<actor id>); clear that actor's cookie in ddb-importer's Character Manager`,
        );
    }
}

async function reimport(api, actor, ddbCharacterId) {
    const linked = linkedCharacterId(actor);
    if (Number(linked) !== ddbCharacterId) {
        throw new OpError(
            `${actor.uuid} is linked to D&D Beyond character ${linked ?? 'none'}, not ${ddbCharacterId}`,
        );
    }
    requireNoOwnCookie(actor);
    const { imported, failure } = await runImport((notifier) =>
        api.importCharacter({ actor, notifier }),
    );
    if (!imported) throw importFailed(failure);
    return actor;
}

async function importNew(api, ddbCharacterId, folderName, opId) {
    const folderId = await ensureFolderPath(folderName, opId);
    const before = new Set(game.actors.keys());
    const created = () =>
        worldActors()
            .filter(
                (actor) =>
                    !before.has(actor.id) && Number(linkedCharacterId(actor)) === ddbCharacterId,
            )
            .toArray();
    const { imported, failure } = await runImport((notifier) =>
        api.importCharacterById(ddbCharacterId, notifier, folderId),
    );
    const [actor] = created();
    if (imported && actor) return actor;
    for (const leftover of created()) await leftover.delete({ dndOp: opId });
    throw imported
        ? new OpError('ddb-importer finished without creating an actor')
        : importFailed(failure);
}

// ---- patch -------------------------------------------------------------------------------------

const SLOT_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'pact'];

function checked(value, name, check) {
    if (!check(value)) throw new OpError(`bad state: ${name}`);
    return value;
}

/** A whole number from 0 to `max`. */
const upTo = (max) => (value) => Number.isSafeInteger(value) && value >= 0 && value <= max;
const isCount = upTo(Number.MAX_SAFE_INTEGER);
const isCounts = (value) => isObject(value) && Object.values(value).every(isCount);

function slotUpdates(actor, slotsUsed, update) {
    for (const key of SLOT_KEYS) {
        if (slotsUsed[key] === undefined) continue;
        const path = key === 'pact' ? 'pact' : `spell${key}`;
        const max = read(() => actor.system.spells[path].max);
        if (!Number.isSafeInteger(max)) continue;
        update[`system.spells.${path}.value`] = Math.max(0, max - slotsUsed[key]);
    }
}

const isBoolean = (value) => typeof value === 'boolean';
const STATE_FIELDS = [
    { key: 'hp_current', path: 'system.attributes.hp.value', check: isCount },
    { key: 'hp_temp', path: 'system.attributes.hp.temp', check: isCount },
    { key: 'inspiration', path: 'system.attributes.inspiration', check: isBoolean },
    { key: 'exhaustion', path: 'system.attributes.exhaustion', check: upTo(6) },
];
const DEATH_SIDES = ['success', 'failure'];

/** The actor update for a dnd `schema.State`; any other key in the state is ignored. */
function stateUpdate(actor, state) {
    const update = {};
    for (const { key, path, check } of STATE_FIELDS) {
        const value = state[key];
        if (value !== undefined && value !== null) update[path] = checked(value, key, check);
    }
    if (state.death_saves !== undefined) {
        const death = checked(state.death_saves, 'death_saves', isObject);
        for (const side of DEATH_SIDES) {
            if (death[side] === undefined) continue;
            update[`system.attributes.death.${side}`] = checked(
                death[side],
                `death_saves.${side}`,
                upTo(3),
            );
        }
    }
    if (state.slots_used !== undefined) {
        slotUpdates(actor, checked(state.slots_used, 'slots_used', isCounts), update);
    }
    return update;
}

const NO_COUNTER = Symbol('no counter');
const UNKNOWN_MAX = Symbol('unknown maximum');
const NUMERIC = /^\s*\d+(?:\.\d+)?\s*$/;

/**
 * The maximum of a prepared `uses`: a whole number, NO_COUNTER (no uses, or an empty maximum), or
 * UNKNOWN_MAX. dnd5e's preparation replaces every maximum formula it can evaluate with its total,
 * so a string left over is a number in a string or a formula it couldn't work out (dice: its
 * evaluation is strict; a missing reference becomes 0); the bridge doesn't evaluate formulas itself.
 */
function maxOf(uses) {
    if (!isObject(uses)) return NO_COUNTER;
    const max = read(() => uses.max);
    if ([undefined, null, ''].includes(max)) return NO_COUNTER;
    if (typeof max === 'number')
        return Number.isFinite(max) ? Math.max(0, Math.floor(max)) : UNKNOWN_MAX;
    if (typeof max === 'string' && NUMERIC.test(max)) return Math.floor(Number(max));
    return UNKNOWN_MAX;
}

/**
 * Where a D&D Beyond counter lives on the item: its own uses, else its one activity with uses of
 * its own (ddb-importer puts some limited uses there, e.g. a charged item's spell). Null when the
 * item has none, when that counter's maximum is unknown, or when several activities have uses
 * (ddb-importer records no D&D Beyond id on activities, so which one is meant can't be told), or,
 * for an item without uses of its own, when other items carry the same D&D Beyond id (`shared`).
 * @returns {{path: string, max: number} | null}
 */
function usesTarget(item, { shared }) {
    const itemMax = maxOf(read(() => item.system?.uses));
    if (itemMax !== NO_COUNTER) {
        return itemMax === UNKNOWN_MAX ? null : { path: 'system.uses.spent', max: itemMax };
    }
    if (shared) return null; // several items carry this D&D Beyond id: an activity is too much of a guess
    const counters = activityList(item)
        .map((activity) => ({ id: read(() => activity.id), max: maxOf(read(() => activity.uses)) }))
        .filter(({ max }) => max !== NO_COUNTER);
    if (counters.length !== 1) return null;
    const [{ id, max }] = counters;
    // max is a number or UNKNOWN_MAX here: NO_COUNTER was filtered out
    return typeof max === 'number' && isString(id)
        ? { path: `system.activities.${id}.uses.spent`, max }
        : null;
}

function usesUpdates(actor, uses) {
    if (uses === undefined) return [];
    checked(uses, 'uses', isCounts);
    const linked = actor.items
        .values()
        .filter((item) => {
            const id = item.flags?.ddbimporter?.id;
            return id !== undefined && id !== null && Object.hasOwn(uses, String(id));
        })
        .toArray();
    const count = new Map();
    for (const item of linked) {
        const id = String(item.flags.ddbimporter.id);
        count.set(id, (count.get(id) ?? 0) + 1);
    }
    const updates = [];
    for (const item of linked) {
        const id = item.flags.ddbimporter.id;
        const target = usesTarget(item, { shared: count.get(String(id)) > 1 });
        if (target)
            updates.push({ _id: item.id, [target.path]: Math.min(uses[String(id)], target.max) });
    }
    return updates;
}

const isNames = (value) => Array.isArray(value) && value.every(isString);

/** The D&D Beyond conditions a state asks for, or null when it doesn't say. */
function wantedConditions(conditions) {
    return conditions === undefined ? null : new Set(checked(conditions, 'conditions', isNames));
}

const namesIn = (value) => (Array.isArray(value) ? value.filter(isString) : []);

/**
 * The statuses the given status effects bring along, transitively: dnd5e's implied `statuses` (its
 * stunned, paralyzed, petrified and unconscious effects also carry incapacitated) and `riders`
 * (unconscious creates a separate prone effect), read from `CONFIG.statusEffects` when present.
 */
function broughtBy(ids) {
    // `any`: fvtt-types doesn't know dnd5e's `riders` on a status effect.
    const entries = new Map(
        (CONFIG.statusEffects ?? []).map((effect) => [effect.id, /** @type {any} */ (effect)]),
    );
    const brought = new Set();
    const pending = [...ids];
    while (pending.length > 0) {
        const entry = entries.get(pending.pop());
        for (const id of [...namesIn(entry?.statuses), ...namesIn(entry?.riders)]) {
            if (brought.has(id)) continue;
            brought.add(id);
            pending.push(id);
        }
    }
    return brought;
}

/**
 * Makes the actor's D&D Beyond conditions the wanted ones, so that sending the same list again
 * toggles nothing. Removals go first, conditions that bring others along before the rest, and each
 * step reads `actor.statuses` afresh (Foundry re-prepares the actor as an effect is created or
 * deleted), so taking stunned off can't leave a wanted incapacitated behind with it. A status a wanted
 * condition brings along (incapacitated with stunned, prone with unconscious) is never taken off:
 * dnd5e would only bring it back, or the next identical patch would remove it.
 */
async function applyConditions(actor, wanted) {
    if (!wanted) return;
    const statusIds = new Set((CONFIG.statusEffects ?? []).map((effect) => effect.id));
    const known = DDB_CONDITIONS.filter((id) => statusIds.has(id));
    const kept = new Set([...wanted, ...broughtBy(wanted)]);
    const hasStatus = (id) => Boolean(actor.statuses?.has(id));
    const removals = known
        .filter((id) => !kept.has(id))
        .toSorted((a, b) => broughtBy([b]).size - broughtBy([a]).size);
    for (const id of removals) {
        if (hasStatus(id)) await actor.toggleStatusEffect(id, { active: false });
    }
    for (const id of known) {
        if (wanted.has(id) && !hasStatus(id)) await actor.toggleStatusEffect(id, { active: true });
    }
}

// ---- one actor write at a time ------------------------------------------------------------------

/** `tail` settles when the last queued actor write has; it never rejects. */
const actorWrites = { tail: Promise.resolve() };

/**
 * Runs `write` once every actor write queued before it has settled, so writes never overlap.
 * The bridge starts each op as its frame arrives, and dnd retries an import it timed out on while
 * that import may still be running: overlapping, the two would re-import the same actor (ddb-importer
 * deletes and recreates its items and, on failure, restores its start-of-import snapshot), create a
 * folder twice, or have the first one's cleanup delete the actor the retry answered with.
 * `actor.import` and `actor.patch` go through it. `actor.read` doesn't (it writes nothing), nor do
 * `ddb.configure` and `ddb.unconfigure`: they only swap the in-memory settings, which an import reads
 * as it goes and redacts by both cookies (see `runImport`), and unconfigure must not wait behind an
 * import when the bridge stops. A failed or rejected write doesn't hold up the next.
 * @template T
 * @param {() => Promise<T>} write The write.
 * @returns {Promise<T>} Its outcome.
 */
function queueActorWrite(write) {
    const previous = actorWrites.tail;
    const outcome = (async () => {
        await previous;
        return write();
    })();
    actorWrites.tail = (async () => {
        try {
            await outcome;
        } catch {
            // the caller gets the failure; the next write runs anyway
        }
    })();
    return outcome;
}

// ---- ops ---------------------------------------------------------------------------------------

const isHttpUrl = (value) => isString(value) && /^https?:\/\/[^\s/]+/.test(value);
/** An address a path can be appended to: http(s), with no query or fragment. */
const isHttpBase = (value) => isHttpUrl(value) && /^[^\s?#]+$/.test(value);

export const ACTOR_OPS = {
    async 'actor.import'(args, { opId }) {
        const { ddbCharacterId, actorUuid, folderName, ownership } = requireArgs(args, {
            ddbCharacterId: isPositiveInteger,
            'actorUuid?': isString,
            folderName: isFolderPath,
            ownership: isOwnership,
        });
        requireBridgeUser();
        return queueActorWrite(async () => {
            const api = ddbApi();
            const existing =
                (actorUuid ? await characterByUuid(actorUuid) : null) ??
                linkedActor(ddbCharacterId);
            const actor = existing
                ? await reimport(api, existing, ddbCharacterId)
                : await importNew(api, ddbCharacterId, folderName, opId);
            const known = knownOwnership(ownership);
            await actor.update({ ownership: known.ownership }, { dndOp: opId, recursive: false });
            const payload = actorPayload(game.actors.get(actor.id) ?? actor);
            return known.ignored.length > 0
                ? { ...payload, ignoredOwnership: known.ignored }
                : payload;
        });
    },

    async 'actor.read'(args) {
        const { actorUuid } = requireArgs(args, { actorUuid: isString });
        return actorPayload(await requireCharacter(actorUuid));
    },

    async 'actor.patch'(args, { opId }) {
        const { actorUuid, state } = requireArgs(args, { actorUuid: isString, state: isObject });
        requireBridgeUser();
        return queueActorWrite(async () => {
            const actor = await requireCharacter(actorUuid);
            const update = stateUpdate(actor, state);
            const items = usesUpdates(actor, state.uses);
            const conditions = wantedConditions(state.conditions);
            if (Object.keys(update).length > 0) await actor.update(update, { dndOp: opId });
            if (items.length > 0) {
                await actor.updateEmbeddedDocuments('Item', items, { dndOp: opId });
            }
            await applyConditions(actor, conditions);
            return { ok: true };
        });
    },

    'ddb.configure'(args) {
        const { cookie, proxyUrl, corsUrl } = requireArgs(args, {
            cookie: isString,
            proxyUrl: isHttpUrl,
            'corsUrl?': isHttpBase,
        });
        requireBridgeUser();
        configureDdb({ cookie, proxyUrl, corsUrl });
        return { ok: true };
    },

    'ddb.unconfigure'(args) {
        requireArgs(args, {});
        requireBridgeUser();
        unconfigureDdb();
        return { ok: true };
    },
};
