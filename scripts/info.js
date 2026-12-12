import { MODULE_ID } from './constants.js';

/**
 * Describes this world's Foundry, system and module for dnd's hello and `info` op.
 * @returns {{generation: number, build: string, system: string, systemVersion: string,
 *   module: string, userId: string, gmUserIds: string[]}} `gmUserIds` lists the users Foundry treats as GMs
 *   (Gamemaster and Assistant GM), so dnd can tell whose offline edits it may trust.
 */
export function info() {
    return {
        generation: game.release.generation,
        build: String(game.release.build),
        system: game.system.id,
        systemVersion: game.system.version,
        module: game.modules.get(MODULE_ID)?.version ?? '',
        userId: game.user.id,
        gmUserIds: [...game.users].filter((user) => user.isGM).map((user) => user.id),
    };
}
