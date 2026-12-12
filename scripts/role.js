import { MODULE_ID, SETTINGS } from './constants.js';

/**
 * The user that runs the bridge: the configured bridge user while it is online and a GM,
 * otherwise the active GM.
 * @param {object} game Foundry's `game`.
 * @param {string} bridgeUserName The `bridgeUser` setting (a user name, or empty).
 * @returns {string | null} The runner's user id, or null when no GM is online.
 */
export function bridgeRunnerId(game, bridgeUserName) {
    const bridgeUser = bridgeUserName ? game.users.getName(bridgeUserName) : null;
    if (bridgeUser?.active && bridgeUser.isGM) return bridgeUser.id;
    return game.users.activeGM?.id ?? null;
}

/**
 * Whether this client should hold the connection to dnd.
 * @param {object} game Foundry's `game`.
 * @returns {boolean}
 */
export function shouldRunBridge(game) {
    const setting = (key) => game.settings.get(MODULE_ID, key);
    if (!game.user?.isGM || !setting(SETTINGS.TOKEN) || !setting(SETTINGS.DND_URL)) return false;
    return bridgeRunnerId(game, setting(SETTINGS.BRIDGE_USER)) === game.user.id;
}
