<!-- Managed by jconabree/foundry-standards. Edit there, then run tools/sync. Do not edit this copy. -->
# Foundry review reference

Verified facts used by `/foundry-review`. Each cites where it was learned or is used correctly. PRs are in the named `jconabree/<repo>` (`gh pr view N --repo jconabree/<repo>`).

## Hook firing scope

- `updateCombat` fires on every client. `combatStart`/`combatTurn`/`combatRound` fire only on the client that initiated the change. A handler that must react to turns advanced by players or another GM uses `updateCombat` (inspect `changed`) and gates the write itself. Source: foundry-wled#17 ("Turn lighting"); foundry-wled `src/scripts/module.ts:25-28`.

## GM-only writes

- Run privileged or external side effects on exactly one client: the active GM. `game.user.isActiveGM` (foundry-wled `src/scripts/writer.ts:6`) or `game.users.activeGM` (foundry-dnd-bridge `scripts/role.js:13`). Before this, every connected client sent duplicate device requests (foundry-wled#16, "One writer").
- `game.user.isGM` alone is not a permission check (rules: `security.md`).

## ApplicationV2 idioms

- Header-menu entries: `Hooks.on('getHeaderControlsApplicationV2', (app, controls) => …)`, push `{ action, label, icon, ownership: 'OWNER' }`; restrict with `app instanceof foundry.applications.sheets.ActorSheetV2`. Source: foundry-wled `src/scripts/module.ts:35`, `src/scripts/header-control.ts:21-45`; foundry-wled#17.
- Dialogs: `foundry.applications.api.DialogV2`; build the form with `foundry.applications.fields.createFormGroup` and `createNumberInput` (DOM elements, no HTML strings). Source: foundry-wled `src/scripts/led-config.ts:55-78`; foundry-wled#17.
- Adding a field to a core sheet: `foundry.applications.fields.createSelectInput` + `createFormGroup({ label, hint, input, localize: true })` appended to the sheet's own form so its submit saves it. Source: foundry-rotate-scene `scripts/scene-config.js:27-46`; foundry-rotate-scene#10.
- The currently viewed scene is `scene.isView` (v14 changed `_view`). Source: foundry-rotate-scene#10.
- Rich text: `foundry.applications.ux.TextEditor.implementation.enrichHTML(content, { relativeTo, secrets: doc.isOwner })`. Source: foundry-getting-lost `src/scripts/sheets/LostMapSheet.ts:114-116`.

## Ownership

- Use `doc.testUserPermission(user, 'OWNER')`, not a hand-rolled owner check: it honours default ownership (an actor whose default is Owner counts as player-owned). Source: foundry-wled `src/scripts/ownership.ts:31`; foundry-wled#17 ("Ownership").
- Show owner-only UI by checking `doc.isOwner` at hook time. Source: foundry-wled `src/scripts/header-control.ts`.

## dnd5e summons

- A summoned actor stores its summoner's item UUID in `flags.dnd5e.summon.origin`; the summoner is `fromUuidSync(origin)?.actor` (wrap in try/catch; the UUID can be stale). Verified live on dnd5e 5.x; 6.x not yet verified live. Source: foundry-wled `src/scripts/summons.ts:5-23`; foundry-wled#16 ("Summons"), foundry-wled#17.

## v13/v14 differences already hit

- Deprecated globals banned by lint (`RESTRICTED_GLOBALS` in `tooling/eslint.config.mjs`): `$`, `jQuery`, `Application`, `FormApplication`, `DocumentSheet`, `Dialog`, `renderTemplate`, `loadTemplates`, `getTemplate`, `TextEditor`, `mergeObject`, `duplicate`, `getProperty`, `setProperty`, `randomID`. Replacements are namespaced: `foundry.applications.api.*`, `foundry.applications.handlebars.*`, `foundry.applications.ux.TextEditor.implementation`, `foundry.utils.*`.
- Version branching sent v14 down the v12 code path and the Scene Config option never appeared; use one v13+ path with no version branches. Source: foundry-rotate-scene#10.
- Other v14 removals (Measured Templates, TinyMCE) are listed in `.claude/rules/foundry-api.md`.

## i18n, CSS, XSS

- Every UI string and dialog title goes through `game.i18n.localize`/`format` with a key namespaced by the module id; form helpers take `localize: true`. Source: foundry-wled `src/scripts/led-config.ts:43,82`; foundry-wled#17 ("Translation"); foundry-rotate-scene `scripts/scene-config.js:30-45`.
- CSS classes carry the module prefix (id or its initials), e.g. `fgl-`. Source: foundry-getting-lost `src/styles/module.css:2`; enforced by `tooling/stylelint.config.mjs`.
- XSS sinks (`innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`) are banned by lint (`RESTRICTED_SYNTAX` in `tooling/eslint.config.mjs`). HTML-string APIs (`DialogV2` `content`, `ChatMessage` `content`) still need review; see `.claude/rules/security.md`.
