import { MODULE_ID } from './constants.js';

/**
 * Describes this world's Foundry, system and module for dnd's hello and `info` op.
 * @returns {{generation: number, build: string, system: string, systemVersion: string,
 *   module: string, userId: string}}
 */
export function info() {
    return {
        generation: game.release.generation,
        build: String(game.release.build),
        system: game.system.id,
        systemVersion: game.system.version,
        module: game.modules.get(MODULE_ID)?.version ?? '',
        userId: game.user.id,
    };
}
