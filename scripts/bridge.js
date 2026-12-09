import logger from './logger.js';
import { Connection } from './connection.js';
import { MODULE_ID, SETTINGS } from './constants.js';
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

    /** @param {{ createConnection?: (options: object) => Connection }} [options] */
    constructor({ createConnection = (options) => new Connection(options) } = {}) {
        this.#createConnection = createConnection;
    }

    /** Opens or closes the connection to match whether this client should run the bridge. */
    updateRole() {
        const run = shouldRunBridge(game);
        if (run && !this.#connection) this.#start();
        else if (!run && this.#connection) this.#stop();
    }

    /** Settings changed: drop the connection and reopen it with the new settings if still the runner. */
    restart() {
        this.#stop();
        this.updateRole();
    }

    #start() {
        const allowList = getSetting(SETTINGS.ALLOW_LIST);
        this.#warnedOutage = false;
        this.#relay = new Relay({ send: (frame) => this.#connection?.send(frame) ?? false });
        this.#relay.start(allowList);
        this.#connection = this.#createConnection({
            url: getSetting(SETTINGS.DND_URL),
            token: getSetting(SETTINGS.TOKEN),
            world: game.world.id,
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
            onFatal: (code) => {
                this.#relay?.stop();
                ui.notifications.error(game.i18n.localize(`${MODULE_ID}.refused.${code}`));
            },
        });
        this.#connection.open();
    }

    #stop() {
        this.#connection?.close();
        this.#connection = null;
        this.#relay?.stop();
        this.#relay = null;
    }

    #onFrame(frame, allowList) {
        if (frame.type !== 'op') return;
        const connection = this.#connection;
        handleOp(frame, { allowList, info })
            .then((result) => connection?.send(result))
            .catch((error) => logger.error('Could not answer an op from dnd', error));
    }
}
