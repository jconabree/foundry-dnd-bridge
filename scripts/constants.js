export const MODULE_ID = 'foundry-dnd-bridge';
export const SETTINGS = Object.freeze({
    DND_URL: 'dndUrl',
    TOKEN: 'token',
    ALLOW_LIST: 'allowList',
    BRIDGE_USER: 'bridgeUser',
});
export const DEFAULT_DND_URL = 'wss://dnd.example.com/api/foundry/sync';
export const DEFAULT_ALLOW_LIST = Object.freeze(['JournalEntry', 'JournalEntryPage', 'Folder']);
export const CLOSE_CODES = Object.freeze({
    BAD_TOKEN: 4401,
    WRONG_WORLD: 4409,
    UNSUPPORTED_GENERATION: 4426,
});
/** dnd closed this socket because another client of the same world connected after it. */
export const SUPERSEDED_CODE = 4410;
