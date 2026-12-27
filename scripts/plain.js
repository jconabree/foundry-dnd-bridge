const MAX_DEPTH = 12;
const SKIPPED_KEYS = new Set(['parent', 'constructor']);
const SKIP = Symbol('skip');

const isDocument = (value) => {
    const Document = foundry.abstract?.Document;
    return typeof Document === 'function' && value instanceof Document;
};

/** Accessors defined by the value's classes, below Foundry's base DataModel (its `schema`, `parent`, ...). */
function getterNames(value) {
    const stops = new Set([Object.prototype, foundry.abstract?.DataModel?.prototype]);
    const names = [];
    for (
        let proto = Object.getPrototypeOf(value);
        proto && !stops.has(proto);
        proto = Object.getPrototypeOf(proto)
    ) {
        const descriptors = Object.entries(Object.getOwnPropertyDescriptors(proto));
        for (const [name, descriptor] of descriptors) {
            if (descriptor.get) names.push(name);
        }
    }
    return names;
}

function readKey(value, key) {
    try {
        return value[key];
    } catch {
        return SKIP;
    }
}

function walkObject(value, depth, ancestors, omit) {
    const out = {};
    const keys = new Set([...Object.keys(value), ...getterNames(value)]);
    for (const key of keys) {
        if (key.startsWith('_') || SKIPPED_KEYS.has(key) || omit.has(key)) continue;
        const plain = walk(readKey(value, key), depth + 1, ancestors);
        if (plain !== SKIP) out[key] = plain;
    }
    return out;
}

function walkContainer(value, depth, ancestors, omit) {
    if (Array.isArray(value)) {
        return value.map((entry) => {
            const plain = walk(entry, depth + 1, ancestors);
            return plain === SKIP ? null : plain;
        });
    }
    if (value instanceof Set) {
        return [...value]
            .map((entry) => walk(entry, depth + 1, ancestors))
            .filter((v) => v !== SKIP);
    }
    if (value instanceof Map) {
        const out = {};
        // eslint-disable-next-line unicorn/prefer-direct-iteration -- Foundry's Collection (a Map) iterates its values, not entries
        for (const [key, entry] of value.entries()) {
            const plain = walk(entry, depth + 1, ancestors);
            if (plain !== SKIP) out[String(key)] = plain;
        }
        return out;
    }
    return value instanceof Date ? value.toISOString() : walkObject(value, depth, ancestors, omit);
}

function walk(value, depth, ancestors, omit = new Set()) {
    if (value === null) return null;
    if (typeof value === 'string' || typeof value === 'boolean') return value;
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (
        typeof value !== 'object' ||
        depth >= MAX_DEPTH ||
        ancestors.has(value) ||
        isDocument(value) ||
        typeof readKey(value, 'then') === 'function'
    )
        return SKIP;
    ancestors.add(value);
    try {
        return walkContainer(value, depth, ancestors, omit);
    } finally {
        ancestors.delete(value);
    }
}

/**
 * Plain, JSON-safe data from a prepared Foundry object: own enumerable keys plus the getters its
 * classes define (dnd5e's derived values), so derived numbers survive where `toObject()` drops them.
 * Skips functions, documents, `_`-prefixed keys and `parent`; Maps (Collections) become objects,
 * Sets arrays; cycles and anything deeper than the depth limit are left out.
 * @param {unknown} value The value to serialize.
 * @param {{omit?: string[]}} [options] Top-level keys to leave out.
 * @returns {unknown} The plain value, or null when nothing serializable is left.
 */
export function toPlain(value, { omit = [] } = {}) {
    const plain = walk(value, 0, new Set(), new Set(omit));
    return plain === SKIP ? null : plain;
}
