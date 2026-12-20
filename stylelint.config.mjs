// Managed by jconabree/foundry-standards. Edit there, then run tools/sync. Do not edit this copy.
import { readFileSync } from 'node:fs';

// Foundry core classes used as context/parent selectors, and core state classes.
const ALLOWED = [
    'application',
    'window-app',
    'window-content',
    'window-header',
    'sheet',
    'journal-entry-page',
    'journal-page-content',
    'chat-message',
    'message-content',
    'form-group',
    'form-fields',
    'hint',
    'dnd5e2',
    'themed',
    'theme-dark',
    'theme-light',
    'active',
    'disabled',
    'hidden',
    'visible',
    'expanded',
    'collapsed',
];

const escapeRegex = (text) => text.replaceAll(/[$()*+.?[\\\]^{|}]/gu, String.raw`\$&`);
const initialsOf = (id) =>
    id
        .split('-')
        .map((part) => part[0])
        .join('');

export function classPattern(id) {
    const prefixes = [...new Set([id, initialsOf(id)])].map((p) => escapeRegex(p)).join('|');
    return new RegExp(`^(?:(?:${prefixes})(?:-[a-z0-9]+)*|${ALLOWED.join('|')})$`, 'u');
}

function moduleId() {
    let id;
    try {
        id = JSON.parse(readFileSync(new URL('module.json', import.meta.url), 'utf8')).id;
    } catch {
        // Handled below with the same message.
    }
    if (typeof id !== 'string' || id === '') {
        throw new Error('stylelint.config.mjs: module.json not found or has no id');
    }
    return id;
}

const id = moduleId();

export default {
    extends: ['stylelint-config-standard'],
    rules: {
        'selector-class-pattern': [
            classPattern(id),
            {
                message: (name) =>
                    `Expected class "${name}" to start with "${id}-" or "${initialsOf(id)}-" (or be a Foundry core class)`,
            },
        ],
    },
};
