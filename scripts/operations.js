import logger from './logger.js';
import { worldId } from './constants.js';
import { documentTypesOf, firstDisallowed } from './allow-list.js';

class OpError extends Error {}

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isString = (value) => typeof value === 'string' && value.length > 0;

function requireArgs(args, shape) {
    if (!isObject(args)) throw new OpError('args must be an object');
    for (const [key, check] of Object.entries(shape)) {
        const isOptional = key.endsWith('?');
        const name = isOptional ? key.slice(0, -1) : key;
        if (isOptional && args[name] === undefined) continue;
        if (!check(args[name])) throw new OpError(`bad argument: ${name}`);
    }
    return args;
}

function requireAllowed(types, allowList) {
    const denied = firstDisallowed(types, allowList);
    if (denied) throw new OpError(`type not allowed: ${denied}`);
}

/**
 * @returns {Promise<any>} `any`: the ops are generic over document types, which fvtt-types cannot express.
 */
async function resolveAllowed(uuid, allowList) {
    const types = documentTypesOf(uuid);
    if (!types) throw new OpError('only world documents are allowed');
    requireAllowed(types, allowList);
    return foundry.utils.fromUuid(uuid);
}

async function resolveExisting(uuid, allowList) {
    const doc = await resolveAllowed(uuid, allowList);
    if (!doc) throw new OpError(`not found: ${uuid}`);
    return doc;
}

/**
 * @returns {any} `any`: a collection of whichever world document type was asked for.
 */
function worldCollection(documentName, allowList) {
    requireAllowed([documentName], allowList);
    const collection = game.collections.get(documentName);
    if (!collection) throw new OpError(`not a world document type: ${documentName}`);
    return collection;
}

function decodeBase64(base64) {
    return Uint8Array.from(atob(base64), (char) => char.codePointAt(0));
}

const IMAGE_TYPES = Object.freeze({
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
    gif: 'image/gif',
    avif: 'image/avif',
});
const SAFE_NAME = /^[A-Z0-9][\w.-]*$/i;
const SAFE_SEGMENT = /^[\w-]+$/;

function requireUploadTarget(path, name, mime) {
    const root = `worlds/${worldId()}/dnd`;
    let below = null;
    if (path === root) below = [];
    else if (path.startsWith(`${root}/`)) below = path.slice(root.length + 1).split('/');
    if (!below || below.some((segment) => !SAFE_SEGMENT.test(segment))) {
        throw new OpError(`uploads must stay under ${root}/`);
    }
    const extension = name.split('.').at(-1).toLowerCase();
    if (!SAFE_NAME.test(name) || IMAGE_TYPES[extension] !== mime) {
        throw new OpError(`only JPEG, PNG, WebP, GIF or AVIF images with a matching name: ${name}`);
    }
}

function requireCreated(doc) {
    if (!doc) throw new OpError('creation was cancelled');
    return doc;
}

async function ensureDirectory(filePicker, path) {
    try {
        await filePicker.createDirectory('data', path);
    } catch {
        // Already exists; the upload below reports any real problem.
    }
}

const OPS = {
    async get(args, { allowList }) {
        const { uuid } = requireArgs(args, { uuid: isString });
        const doc = await resolveAllowed(uuid, allowList);
        return doc ? doc.toObject() : null;
    },

    list(args, { allowList }) {
        const { documentName, folder, modifiedSince } = requireArgs(args, {
            documentName: isString,
            'folder?': isString,
            'modifiedSince?': (value) => isString(value) && !Number.isNaN(Date.parse(value)),
        });
        const since = modifiedSince ? Date.parse(modifiedSince) : null;
        return [...worldCollection(documentName, allowList)]
            .filter((doc) => !folder || doc.folder?.uuid === folder)
            .filter((doc) => since === null || (doc._stats?.modifiedTime ?? 0) >= since)
            .map((doc) => doc.toObject());
    },

    async create(args, { allowList, opId }) {
        const { documentName, data, parent } = requireArgs(args, {
            documentName: isString,
            data: isObject,
            'parent?': isString,
        });
        requireAllowed([documentName], allowList);
        const options = { dndOp: opId };
        if (parent) {
            const parentDoc = await resolveExisting(parent, allowList);
            const [created] = await parentDoc.createEmbeddedDocuments(
                documentName,
                [data],
                options,
            );
            return requireCreated(created).toObject();
        }
        const documentClass = CONFIG[documentName]?.documentClass;
        if (!documentClass) throw new OpError(`unknown document type: ${documentName}`);
        const created = await documentClass.create(data, options);
        return requireCreated(created).toObject();
    },

    async update(args, { allowList, opId }) {
        const { uuid, data } = requireArgs(args, { uuid: isString, data: isObject });
        const doc = await resolveExisting(uuid, allowList);
        const updated = await doc.update(data, { dndOp: opId });
        return (updated ?? doc).toObject();
    },

    async delete(args, { allowList, opId }) {
        const { uuid } = requireArgs(args, { uuid: isString });
        const doc = await resolveExisting(uuid, allowList);
        await doc.delete({ dndOp: opId });
        return { uuid };
    },

    async upload(args) {
        const { path, name, mime, base64 } = requireArgs(args, {
            path: isString,
            name: isString,
            mime: isString,
            base64: (value) => typeof value === 'string',
        });
        if (!game.user.can('FILES_UPLOAD')) {
            throw new OpError('this user lacks the FILES_UPLOAD permission ("Upload New Files")');
        }
        requireUploadTarget(path, name, mime);
        const filePicker = foundry.applications.apps.FilePicker.implementation;
        await ensureDirectory(filePicker, path);
        const file = new File([decodeBase64(base64)], name, { type: mime });
        const result = /** @type {any} */ (
            await filePicker.upload('data', path, file, {}, { notify: false })
        );
        if (!result?.path) throw new OpError(`upload failed: ${path}/${name}`);
        return { path: result.path };
    },

    info(_args, { info }) {
        return info();
    },
};

/**
 * Answers one `op` frame from dnd. Never throws: every failure becomes an error result.
 * @param {{id: string, op: string, args: unknown}} frame The op frame (untrusted).
 * @param {{allowList: string[], info?: () => object}} context The allow-list and hello info.
 * An op without a string id is dropped unanswered: its writes could not be told apart from a person's.
 * @returns {Promise<object | null>} The result frame, or null for an op without an id.
 */
export async function handleOp(frame, { allowList, info }) {
    const { id } = frame;
    if (!isString(id)) {
        logger.warn('Ignored an op from dnd without an id');
        return null;
    }
    try {
        const run = Object.hasOwn(OPS, frame.op) ? OPS[frame.op] : null;
        if (!run) throw new OpError(`unknown op: ${frame.op}`);
        const data = await run(frame.args, { allowList, info, opId: id });
        return { type: 'result', id, ok: true, data };
    } catch (error) {
        return {
            type: 'result',
            id,
            ok: false,
            error: error instanceof Error ? error.message : String(error),
        };
    }
}
