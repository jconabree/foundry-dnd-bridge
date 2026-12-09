/**
 * The document types a uuid passes through, outermost first, or null for a non-world uuid.
 * @param {string} uuid A document uuid.
 * @returns {string[] | null}
 */
export function documentTypesOf(uuid) {
    const parsed = foundry.utils.parseUuid(uuid);
    if (!parsed || parsed.collection === 'pack' || uuid.startsWith('Compendium.')) return null;
    const embeddedTypes = (parsed.embedded ?? []).filter((_, index) => index % 2 === 0);
    return [parsed.primaryType ?? parsed.documentType, ...embeddedTypes];
}

/**
 * The first type in `types` that is not on the allow-list, or null when all are allowed.
 * @param {string[]} types Document type names.
 * @param {string[]} allowList Allowed document type names.
 * @returns {string | null}
 */
export function firstDisallowed(types, allowList) {
    return types.find((type) => !allowList.includes(type)) ?? null;
}
