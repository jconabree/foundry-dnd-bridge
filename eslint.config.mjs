// Managed by jconabree/foundry-standards. Edit there, then run tools/sync. Do not edit this copy.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import js from '@eslint/js';
import globals from 'globals';
import eslintComments from '@eslint-community/eslint-plugin-eslint-comments';
import n from 'eslint-plugin-n';
import regexp from 'eslint-plugin-regexp';
import unicorn from 'eslint-plugin-unicorn';

// Every JS/MJS/CJS file in the repo is linted (ignores below exclude dist/ and node_modules/).
// scripts/**/*.js is browser + Foundry code; every other JS file is Node tooling.
const JS_FILES = ['scripts/**/*.js'];
const TS_FILES = ['src/**/*.ts'];
const NODE_ESM_FILES = ['**/*.mjs', '**/*.js'];
const NODE_CJS_FILES = ['**/*.cjs'];
const NODE_FILES = [...NODE_ESM_FILES, ...NODE_CJS_FILES];

const configDir = fileURLToPath(new URL('.', import.meta.url));

// Mode, chosen once at load time:
//   ts       tsconfig.json exists and src/ holds a .ts file: strict type-checked rules on src/**/*.ts.
//   typed-js tsconfig.json has "checkJs": true (comments ignored): type-checked rules on scripts/**/*.js.
//   js       otherwise.
// typescript-eslint is imported lazily so JS-only repos do not need it installed. The specifier is
// a variable so n/no-missing-import does not flag it in repos that omit the package.
const TYPESCRIPT_ESLINT = 'typescript-eslint';
const tsconfigPath = new URL('tsconfig.json', import.meta.url);
const hasTsconfig = existsSync(tsconfigPath);

const hasTsSources = (dir) => {
    return (
        existsSync(dir) &&
        readdirSync(dir, { recursive: true }).some((entry) => String(entry).endsWith('.ts'))
    );
};

const stripJsonComments = (text) =>
    text.replaceAll(/\/\*[\s\S]*?\*\//g, '').replaceAll(/^\s*\/\/.*$/gm, '');

const mode = (() => {
    if (!hasTsconfig) return 'js';
    if (hasTsSources(new URL('src', import.meta.url))) return 'ts';
    const text = stripJsonComments(readFileSync(tsconfigPath, 'utf8'));
    return /"checkJs"\s*:\s*true/.test(text) ? 'typed-js' : 'js';
})();

const FOUNDRY_GLOBALS = Object.fromEntries(
    [
        'game',
        'canvas',
        'ui',
        'CONFIG',
        'CONST',
        'Hooks',
        'foundry',
        'Handlebars',
        'fromUuid',
        'fromUuidSync',
    ].map((name) => [name, 'readonly']),
);

const restrictGlobal = (name, message) => ({ name, message });

const JQUERY_MESSAGE =
    'jQuery is banned by project rule (.claude/rules/foundry-api.md "No jQuery"). Use DOM APIs (querySelector, addEventListener).';

const RESTRICTED_GLOBALS = [
    restrictGlobal('$', JQUERY_MESSAGE),
    restrictGlobal('jQuery', JQUERY_MESSAGE),
    restrictGlobal(
        'Application',
        'Deprecated ApplicationV1 global. Use foundry.applications.api.ApplicationV2.',
    ),
    restrictGlobal(
        'FormApplication',
        'Deprecated ApplicationV1 global. Use foundry.applications.api.ApplicationV2 (HandlebarsApplicationMixin).',
    ),
    restrictGlobal(
        'DocumentSheet',
        'Deprecated ApplicationV1 global. Use foundry.applications.api.DocumentSheetV2.',
    ),
    restrictGlobal(
        'Dialog',
        'Deprecated ApplicationV1 global. Use foundry.applications.api.DialogV2.',
    ),
    restrictGlobal(
        'renderTemplate',
        'Deprecated global. Use foundry.applications.handlebars.renderTemplate.',
    ),
    restrictGlobal(
        'loadTemplates',
        'Deprecated global. Use foundry.applications.handlebars.loadTemplates.',
    ),
    restrictGlobal(
        'getTemplate',
        'Deprecated global. Use foundry.applications.handlebars.getTemplate.',
    ),
    restrictGlobal(
        'TextEditor',
        'Deprecated global. Use foundry.applications.ux.TextEditor.implementation.',
    ),
    restrictGlobal('mergeObject', 'Deprecated global. Use foundry.utils.mergeObject.'),
    restrictGlobal('duplicate', 'Deprecated global. Use foundry.utils.duplicate.'),
    restrictGlobal('getProperty', 'Deprecated global. Use foundry.utils.getProperty.'),
    restrictGlobal('setProperty', 'Deprecated global. Use foundry.utils.setProperty.'),
    restrictGlobal('randomID', 'Deprecated global. Use foundry.utils.randomID.'),
];

const HTML_SINK_HINT =
    'Use textContent, replaceChildren() (to clear), DOM construction (createElement), or a Handlebars {{ }} template.';

const RESTRICTED_SYNTAX = [
    {
        selector:
            "AssignmentExpression[left.type='MemberExpression'][left.property.name=/^(innerHTML|outerHTML)$/]",
        message: `Assigning innerHTML/outerHTML is banned (XSS). ${HTML_SINK_HINT}`,
    },
    {
        selector: "CallExpression[callee.property.name='insertAdjacentHTML']",
        message: `insertAdjacentHTML is banned (XSS). ${HTML_SINK_HINT}`,
    },
    {
        selector:
            "CallExpression[callee.object.name='document'][callee.property.name=/^(write|writeln)$/]",
        message: `document.write is banned (XSS). ${HTML_SINK_HINT}`,
    },
    {
        selector: "MemberExpression[object.name='foundry'][property.name='appv1']",
        message:
            'foundry.appv1 is the deprecated ApplicationV1 API. Use foundry.applications.api.* (ApplicationV2).',
    },
];

const sharedRules = {
    'no-console': 'error',
    'no-var': 'error',
    'prefer-const': 'error',
    eqeqeq: ['error', 'always', { null: 'ignore' }],
    'no-eval': 'error',
    'no-implied-eval': 'error',
    'no-new-func': 'error',
    'no-restricted-globals': ['error', ...RESTRICTED_GLOBALS],
    'no-restricted-syntax': ['error', ...RESTRICTED_SYNTAX],
    '@eslint-community/eslint-comments/require-description': 'error',
    '@eslint-community/eslint-comments/no-unlimited-disable': 'error',
};

const UNICORN_OFF = {
    // Kebab-case is not enforced; Foundry module files follow the Foundry/ES class naming.
    'unicorn/filename-case': 'off',
    // Foundry's API uses short names (doc, ctx, el, evt); renaming them hurts readability.
    'unicorn/prevent-abbreviations': 'off',
    // name-replacements is the successor of prevent-abbreviations in unicorn 81; same reason.
    'unicorn/name-replacements': 'off',
    // Foundry's API returns and accepts null (e.g. game.user, document fields).
    'unicorn/no-null': 'off',
    // reduce is acceptable for small accumulations.
    'unicorn/no-array-reduce': 'off',
    // Passing named callbacks (map(Number), filter(Boolean)) is clear enough.
    'unicorn/no-array-callback-reference': 'off',
    // Foundry code uses window/globalThis deliberately; window is clearer for browser-only code.
    'unicorn/prefer-global-this': 'off',
    // The repos use conventional ` * ` JSDoc blocks; the autofix rewrote every doc comment.
    'unicorn/no-asterisk-prefix-in-documentation-comments': 'off',
    // Selectors are built from module constants; the autofix inserts the browser-only CSS global into Node-tested code.
    'unicorn/require-css-escape': 'off',
    // The autofix expands one-line JSDoc into blocks without the conventional ` * ` prefix.
    'unicorn/single-line-block-comment-style': 'off',
    // Classes list their public methods first; the rule wants private methods before them.
    'unicorn/consistent-class-member-order': 'off',
    // Foundry marks overridable methods with an underscore (_onRender, _prepareContext); #private breaks overriding.
    'unicorn/prefer-private-class-fields': 'off',
};

const ALL_CODE_FILES = ['**/*.js', '**/*.mjs', '**/*.cjs', ...TS_FILES];

const config = [
    { ignores: ['dist/', 'node_modules/'] },
    { linterOptions: { reportUnusedDisableDirectives: 'error' } },
    {
        ...js.configs.recommended,
        files: ['**/*.js', '**/*.mjs', '**/*.cjs'],
    },
    { ...regexp.configs['flat/recommended'], files: ALL_CODE_FILES },
    { ...unicorn.configs.recommended, files: ALL_CODE_FILES },
    { files: ALL_CODE_FILES, rules: UNICORN_OFF },
    {
        ...n.configs['flat/recommended-module'],
        files: NODE_ESM_FILES,
        ignores: JS_FILES,
    },
    { ...n.configs['flat/recommended-script'], files: NODE_CJS_FILES },
    // Tests import build output (../dist/...) that does not exist at lint time; `node --test` fails on a missing import anyway.
    { files: ['test/**'], rules: { 'n/no-missing-import': 'off' } },
    {
        files: ['test/**'],
        rules: {
            // Tests reset fixtures in beforeEach by reassigning top-level lets.
            'unicorn/no-top-level-assignment-in-function': 'off',
            // Tests mock Foundry globals such as globalThis.game.
            'unicorn/no-global-object-property-assignment': 'off',
            // Fakes record calls with `(x) => calls.push(x)`.
            'unicorn/no-return-array-push': 'off',
            // Prototype wrappers in tests need the caller's `this`.
            'unicorn/no-this-outside-of-class': 'off',
        },
    },
    {
        files: JS_FILES,
        languageOptions: {
            ecmaVersion: 'latest',
            sourceType: 'module',
            globals: { ...globals.browser, ...FOUNDRY_GLOBALS },
        },
        rules: { 'no-unused-vars': 'error' },
    },
    {
        files: NODE_ESM_FILES,
        ignores: JS_FILES,
        languageOptions: {
            ecmaVersion: 'latest',
            sourceType: 'module',
            globals: { ...globals.node },
        },
        rules: { 'no-unused-vars': 'error' },
    },
    {
        files: NODE_CJS_FILES,
        languageOptions: {
            ecmaVersion: 'latest',
            sourceType: 'commonjs',
            globals: { ...globals.node },
        },
        rules: { 'no-unused-vars': 'error' },
    },
];

if (mode === 'ts') {
    const { default: tseslint } = await import(TYPESCRIPT_ESLINT);
    config.push(
        { ...js.configs.recommended, files: TS_FILES },
        ...[...tseslint.configs.strictTypeChecked, ...tseslint.configs.stylisticTypeChecked].map(
            (entry) => ({ ...entry, files: TS_FILES }),
        ),
        {
            files: TS_FILES,
            languageOptions: {
                // fvtt-types declares these ambiently, which scope analysis cannot see.
                globals: FOUNDRY_GLOBALS,
                parserOptions: { projectService: true, tsconfigRootDir: configDir },
            },
            rules: {
                'no-unused-vars': 'off',
                '@typescript-eslint/no-unused-vars': 'error',
                // fvtt-types is often narrower than runtime (e.g. names typed non-null); following the rule deletes real guards.
                '@typescript-eslint/no-unnecessary-condition': 'off',
                // Misfires on fvtt-types document types such as game.user.
                '@typescript-eslint/no-unsafe-class-instance-assignment': 'off',
            },
        },
    );
} else if (mode === 'typed-js') {
    const { default: tseslint } = await import(TYPESCRIPT_ESLINT);
    config.push(
        ...tseslint.configs.recommendedTypeChecked.map((entry) => ({
            ...entry,
            files: JS_FILES,
        })),
        {
            files: JS_FILES,
            languageOptions: {
                parserOptions: { projectService: true, tsconfigRootDir: configDir },
            },
            rules: {
                // Foundry globals and APIs are untyped in plain JS; unsafe-* rules would flag all of it.
                '@typescript-eslint/no-unsafe-assignment': 'off',
                '@typescript-eslint/no-unsafe-member-access': 'off',
                '@typescript-eslint/no-unsafe-call': 'off',
                '@typescript-eslint/no-unsafe-return': 'off',
                '@typescript-eslint/no-unsafe-argument': 'off',
            },
        },
    );
}

config.push({
    files: [...NODE_FILES, ...(mode === 'ts' ? TS_FILES : [])],
    plugins: { '@eslint-community/eslint-comments': eslintComments },
    rules: sharedRules,
});

export default config;
