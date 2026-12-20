export const MODULE_ID = 'foundry-dnd-bridge';
export const SETTINGS = Object.freeze({
    DND_URL: 'dndUrl',
    TOKEN: 'token',
    ALLOW_LIST: 'allowList',
    BRIDGE_USER: 'bridgeUser',
});
export const DEFAULT_DND_URL = '';
export const DEFAULT_ALLOW_LIST = Object.freeze(['JournalEntry', 'JournalEntryPage', 'Folder']);
export const CLOSE_CODES = Object.freeze({
    BAD_TOKEN: 4401,
    WRONG_WORLD: 4409,
    UNSUPPORTED_GENERATION: 4426,
});
/**
 * dnd closed this socket because another client of the same world connected after it.
 */
export const SUPERSEDED_CODE = 4410;

/**
 * The current world's id. fvtt-types resolves `game.world.id` to `never`, so it is read through `String`.
 * @returns {string} The world id.
 */
export const worldId = () => String(game.world.id);

export const DDB_IMPORTER_ID = 'ddb-importer';
/** dnd5e status ids for the conditions D&D Beyond tracks; `actor.patch` sets these and no others. */
export const DDB_CONDITIONS = Object.freeze([
    'blinded',
    'charmed',
    'deafened',
    'frightened',
    'grappled',
    'incapacitated',
    'invisible',
    'paralyzed',
    'petrified',
    'poisoned',
    'prone',
    'restrained',
    'stunned',
    'unconscious',
]);
