# foundry-dnd-bridge

Shared standards live in `.claude/rules/` (loaded automatically); this file covers only what is specific to this package.

## What this is
Foundry VTT module (id `foundry-dnd-bridge`). Connects one GM client per world to the dnd campaign hub over a WebSocket. dnd sends generic document operations (`get`, `list`, `create`, `update`, `delete`, `upload`, `info`) and the module answers them with Foundry's Document API; the module relays `create/update/delete<Type>` hooks back. It holds no journal-specific code: all mapping lives in dnd, so syncing another document type needs only an allow-list entry and dnd-side code. Plain ESM JavaScript: no build step; unit tests use `node --test`; `package.json` holds lint/format devDependencies only.

## Commands
No build step; edit files in place.
- `npm ci`: install lint/format tooling (devDependencies only).
- `npm run test`: unit tests (`node --test`, files in `test/`).
- `npm run check`: ESLint, Prettier check, JSON validation of `module.json` and `languages/en.json`, then tests; run before every commit.
- `npm run lint:fix` / `npm run format`: apply fixes.

## Layout
- `module.json`: manifest (tokens `#{VERSION}#` etc. filled by the release workflow).
- `scripts/constants.js`: module id, setting keys, default dnd URL and allow-list, close codes.
- `scripts/guard.js`: `guard()` wraps hook handlers so none throws into Foundry.
- `scripts/logger.js`: the only file that may use `console`.
- `languages/en.json`: all strings (`foundry-dnd-bridge.*`).
- `.github/workflows/main.yml`: release workflow (runs on published release only).

## Protocol
The wire protocol (frames, ops, close codes 4401/4409/4426) is defined in the dnd repo's plan, section "Bridge protocol". Change it only together with dnd.

## Verification checklist
Static (run and paste real output):
1. `npm run check` exits 0.
2. Every path in `module.json` (`esmodules`, `languages`) exists.
3. `grep -rn "console\.\|innerHTML" scripts/` shows only `scripts/logger.js`.
