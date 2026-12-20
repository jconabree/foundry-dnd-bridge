import logger from './logger.js';
import { guard } from './guard.js';

const MAX_QUEUED = 1000;

/**
 * Turns Foundry's create/update/delete hooks for allowed types into event frames for dnd.
 * Events wait in a queue until dnd's welcome, and again while the connection is lost.
 */
export class Relay {
    #send;
    #hooks = [];
    #queue = [];
    #ready = false;

    /**
     * @param {{ send: (frame: object) => boolean }} options `send` returns false when not sent.
     */
    constructor({ send }) {
        this.#send = send;
    }

    #on(name, handler) {
        this.#hooks.push([name, Hooks.on(name, guard(handler))]);
    }

    #relay(event, doc, options, userId) {
        this.#enqueue({
            type: 'event',
            id: foundry.utils.randomID(),
            event,
            documentName: doc.documentName,
            uuid: doc.uuid,
            data: event === 'delete' ? null : doc.toObject(),
            userId,
            userIsGM: game.users?.get(userId)?.isGM === true,
            modifiedTime: new Date(doc._stats?.modifiedTime ?? Date.now()).toISOString(),
            dndOp: options?.dndOp ?? null,
        });
        if (this.#ready) this.#flush();
    }

    #enqueue(frame) {
        this.#queue.push(frame);
        if (this.#queue.length <= MAX_QUEUED) return;
        const oldest = this.#queue.findIndex((queued) => queued.event !== 'delete');
        if (oldest === -1) return;
        this.#queue.splice(oldest, 1);
        logger.warn('Dropped the oldest queued change for dnd; it catches up on reconnect');
    }

    #flush() {
        while (this.#ready && this.#queue.length > 0) {
            if (!this.#send(this.#queue[0])) {
                this.#ready = false;
                return;
            }
            this.#queue.shift();
        }
    }

    /**
     * @param {string[]} allowList The document types to relay.
     */
    start(allowList) {
        this.stop();
        for (const documentName of allowList) {
            this.#on(`create${documentName}`, (doc, options, userId) =>
                this.#relay('create', doc, options, userId),
            );
            this.#on(`update${documentName}`, (doc, _changes, options, userId) =>
                this.#relay('update', doc, options, userId),
            );
            this.#on(`delete${documentName}`, (doc, options, userId) =>
                this.#relay('delete', doc, options, userId),
            );
        }
    }

    stop() {
        for (const [name, id] of this.#hooks) Hooks.off(name, id);
        this.#hooks = [];
        this.#queue = [];
        this.#ready = false;
    }

    /**
     * dnd accepted the connection: send what is queued, then relay directly.
     */
    welcome() {
        this.#ready = true;
        this.#flush();
    }

    /**
     * The connection was lost: queue until the next welcome.
     */
    pause() {
        this.#ready = false;
    }
}
