import { MODULE_ID, SETTINGS } from './constants.js';

/**
 * The user that runs the bridge: the configured bridge user while it is online and a GM,
 * otherwise the active GM.
 * @param {object} game Foundry's `game`.
 * @param {string} bridgeUsername The `bridgeUser` setting (a user name, or empty).
 * @returns {string | null} The runner's user id, or null when no GM is online.
 */
export function bridgeRunnerId(game, bridgeUsername) {
    const bridgeUser = bridgeUsername ? game.users.getName(bridgeUsername) : null;
    return bridgeUser?.active && bridgeUser.isGM
        ? bridgeUser.id
        : (game.users.activeGM?.id ?? null);
}

/**
 * Whether this client should hold the connection to dnd.
 * @param {object} game Foundry's `game`.
 * @returns {boolean}
 */
export function shouldRunBridge(game) {
    const setting = (key) => game.settings.get(MODULE_ID, key);
    const canRun = Boolean(game.user?.isGM && setting(SETTINGS.TOKEN) && setting(SETTINGS.DND_URL));
    return canRun && bridgeRunnerId(game, setting(SETTINGS.BRIDGE_USER)) === game.user.id;
}
