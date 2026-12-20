import { DEFAULT_ALLOW_LIST, DEFAULT_DND_URL, MODULE_ID, SETTINGS } from './constants.js';

const i18nKeys = (key) => ({
    name: `${MODULE_ID}.settings.${key}.name`,
    hint: `${MODULE_ID}.settings.${key}.hint`,
});

/**
 * Registers the module's settings. The token and dnd URL are client-scoped: world settings
 * reach every player's client, and the token grants access to the campaign.
 * @param {{ onChange: (key: string) => void }} options Called with the key of a changed setting.
 */
export function registerSettings({ onChange }) {
    const { ArrayField, StringField } = foundry.data.fields;
    const register = (key, scope, type, extra = {}) =>
        /** @type {any} */ (game.settings).register(MODULE_ID, key, {
            ...i18nKeys(key),
            scope,
            config: true,
            type,
            default: type.options.initial,
            onChange: () => onChange(key),
            ...extra,
        });

    register(
        SETTINGS.DND_URL,
        'client',
        new StringField({ initial: DEFAULT_DND_URL, nullable: false }),
    );
    register(SETTINGS.TOKEN, 'client', new StringField({ initial: '', nullable: false }));
    register(SETTINGS.BRIDGE_USER, 'world', new StringField({ initial: '', nullable: false }));
    register(
        SETTINGS.ALLOW_LIST,
        'world',
        new ArrayField(new StringField({ blank: false }), { initial: [...DEFAULT_ALLOW_LIST] }),
        { config: false },
    );
}

// `any`: fvtt-types only knows the `core` namespace for settings; module keys are registered above.
export function getSetting(key) {
    return /** @type {any} */ (game.settings).get(MODULE_ID, key);
}
