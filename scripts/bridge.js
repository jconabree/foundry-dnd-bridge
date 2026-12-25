import logger from './logger.js';
import { unconfigureDdb } from './actors.js';
import { Connection } from './connection.js';
import { MODULE_ID, SETTINGS, worldId } from './constants.js';
import { handleOp } from './operations.js';
import { info } from './info.js';
import { Relay } from './relay.js';
import { shouldRunBridge } from './role.js';
import { getSetting } from './settings.js';

/**
 * Holds this client's connection to dnd while it is the client that should run the bridge.
 */
export class Bridge {
    #createConnection;
    #connection = null;
    #relay = null;
    #warnedOutage = false;
    #locks;
    #running = false;
    #abortLock = null;
    #releaseLock = null;

    /**
     * @param {object} [options]
     * @param {(options: object) => Connection} [options.createConnection]
     * @param {LockManager | null} [options.locks] Web Locks, so only one tab of a browser profile connects.
     */
    constructor({
        createConnection = (options) => new Connection(options),
        locks = globalThis.navigator?.locks ?? null,
    } = {}) {
        this.#createConnection = createConnection;
        this.#locks = locks;
    }

    #start() {
        this.#running = true;
        if (!this.#locks) {
            this.#open();
            return;
        }
        const abort = new AbortController();
        this.#abortLock = abort;
        void this.#requestLock(abort);
    }

    async #requestLock(abort) {
        try {
            await this.#locks.request(`${MODULE_ID}:${worldId()}`, { signal: abort.signal }, () => {
                if (abort.signal.aborted) return undefined;
                this.#open();
                return new Promise((resolve) => {
                    this.#releaseLock = resolve;
                });
            });
        } catch (error) {
            if (!abort.signal.aborted) logger.error('Could not take the dnd bridge lock', error);
        }
    }

    #open() {
        const allowList = getSetting(SETTINGS.ALLOW_LIST);
        this.#warnedOutage = false;
        this.#relay = new Relay({ send: (frame) => this.#connection?.send(frame) ?? false });
        this.#relay.start(allowList);
        this.#connection = this.#createConnection({
            url: getSetting(SETTINGS.DND_URL),
            token: getSetting(SETTINGS.TOKEN),
            world: worldId(),
            info,
            onFrame: (frame) => this.#onFrame(frame, allowList),
            onWelcome: () => {
                this.#warnedOutage = false;
                this.#relay?.welcome();
            },
            onLost: () => {
                this.#relay?.pause();
                if (this.#warnedOutage) return;
                this.#warnedOutage = true;
                ui.notifications.warn(game.i18n.localize(`${MODULE_ID}.notConnected`));
            },
            onSuperseded: () => {
                this.#relay?.stop();
                unconfigureDdb();
            },
            onFatal: (code) => {
                this.#relay?.stop();
                unconfigureDdb();
                ui.notifications.error(game.i18n.localize(`${MODULE_ID}.refused.${code}`));
            },
        });
        this.#connection.open();
    }

    #stop() {
        this.#running = false;
        this.#abortLock?.abort();
        this.#abortLock = null;
        this.#releaseLock?.();
        this.#releaseLock = null;
        this.#connection?.close();
        this.#connection = null;
        this.#relay?.stop();
        this.#relay = null;
        // dnd sends ddb.configure at every session start; a client no longer running the bridge
        // keeps nothing of it.
        unconfigureDdb();
    }

    #onFrame(frame, allowList) {
        if (frame.type !== 'op') return;
        void this.#answerOp(frame, allowList, this.#connection);
    }

    async #answerOp(frame, allowList, connection) {
        try {
            const result = await handleOp(frame, { allowList, info });
            if (result) connection?.send(result);
        } catch (error) {
            logger.error('Could not answer an op from dnd', error);
        }
    }

    /**
     * Opens or closes the connection to match whether this client should run the bridge.
     */
    updateRole() {
        const isRun = shouldRunBridge(game);
        if (isRun && !this.#running) this.#start();
        else if (!isRun && this.#running) this.#stop();
    }

    /**
     * Settings changed: drop the connection and reopen it with the new settings if still the runner.
     */
    restart() {
        this.#stop();
        this.updateRole();
    }
}
