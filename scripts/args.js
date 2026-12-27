/** An op failure whose message goes back to dnd as the result's `error`. */
export class OpError extends Error {}

export const isObject = (value) =>
    value !== null && typeof value === 'object' && !Array.isArray(value);
/**
 * @param {unknown} value
 * @returns {value is string}
 */
export const isString = (value) => typeof value === 'string' && value.length > 0;

/**
 * Checks an op's args against a shape of predicates; a key ending in `?` may be absent.
 * @param {unknown} args The op's args (untrusted).
 * @param {Record<string, (value: unknown) => boolean>} shape Predicates by argument name.
 * @returns {object} The args, unchanged.
 */
export function requireArgs(args, shape) {
    if (!isObject(args)) throw new OpError('args must be an object');
    for (const [key, check] of Object.entries(shape)) {
        const isOptional = key.endsWith('?');
        const name = isOptional ? key.slice(0, -1) : key;
        if (isOptional && args[name] === undefined) continue;
        if (!check(args[name])) throw new OpError(`bad argument: ${name}`);
    }
    return args;
}
