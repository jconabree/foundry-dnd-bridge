# foundry-dnd-bridge

Shared standards live in `.claude/rules/` (loaded automatically); this file covers only what is specific to this package.

Those files and the lint/CI configs are copies managed by the jconabree/foundry-standards repo: edit them there, then run tools/sync. Check this repo against it with `node ../foundry-standards/tools/check.mjs .` (CI runs the same check as `standards`).

## What this is
Foundry VTT module (id `foundry-dnd-bridge`). Connects one GM client per world to the dnd campaign hub over a WebSocket. dnd sends generic document operations (`get`, `list`, `create`, `update`, `delete`, `upload`, `info`), plus character actor ops that drive ddb-importer (`scripts/actors.js`), and the module answers them with Foundry's Document API; the module relays `create/update/delete<Type>` hooks back. It holds no journal-specific code: all mapping lives in dnd, so syncing another document type needs only an allow-list entry and dnd-side code. Plain ESM JavaScript: no build step; unit tests use `node --test`; `package.json` holds lint/format/typecheck devDependencies only.

## Commands
No build step; edit files in place.
- `npm ci`: install lint/format tooling (devDependencies only).
- `npm run test`: unit tests (`node --test`, files in `test/`).
- `npm run lint:css`: Stylelint on `styles/**/*.css` (the module has no CSS; passes on empty input).
- `npm run typecheck`: `tsc --noEmit` over `scripts/` (JS checked via JSDoc with fvtt-types; `tsconfig.json`).
- `npm run check`: ESLint, Stylelint, Prettier check, JSON validation of `module.json` and `languages/en.json`, typecheck, then tests; run before every commit.
- `npm run lint:fix` / `npm run format`: apply fixes.

## Layout
- `module.json`: manifest (tokens `#{VERSION}#` etc. filled by the release workflow).
- `scripts/module.js`: entry (`esmodules`). Registers settings on `init`; on `ready` and `userConnected` asks the bridge whether this client should run it; any setting change restarts it.
- `scripts/constants.js`: module id, setting keys, default dnd URL and allow-list, close codes.
- `scripts/settings.js`: `registerSettings()` (`dndUrl` and `token` client scope, `bridgeUser` and `allowList` world scope) and `getSetting()`.
- `scripts/role.js`: `bridgeRunnerId()` / `shouldRunBridge()`: the bridge user while online and a GM, else `game.users.activeGM`; needs a token and a dnd address.
- `scripts/bridge.js`: `Bridge` opens or closes the connection per role (behind a Web Lock per world, so one tab per browser profile) and wires ops and the relay.
- `scripts/connection.js`: `Connection`: hello, ping every 30 s, backoff 1-60 s, stops on 4401/4409/4426 (with an error) and 4410 (superseded, quietly); drops a socket that answers none of three pings. Never logs frames (hello holds the token).
- `scripts/operations.js`: `handleOp()` answers dnd's ops; validates args, the allow-list (`scripts/allow-list.js`), world-only uuids and uploads (images only, under `worlds/<world>/dnd/`); ops without a string id are dropped; writes pass `{dndOp: <op id>}`.
- `scripts/args.js`: `OpError` and `requireArgs()`, shared by the op handlers.
- `scripts/actors.js`: the character actor ops (`actor.import`, `actor.read`, `actor.patch`, `ddb.configure`, `ddb.unconfigure`), outside the allow-list: world `character` actors only. `configureDdb()` answers ddb-importer's cookie/proxy (and, given `corsUrl`, its four `cors-*` image relay) settings from memory by wrapping this client's `game.settings.get` (owner-approved patch exception; never saved; see README); `unconfigureDdb()` takes it out (also when the bridge stops or its connection is superseded or refused). A re-import refuses while localStorage holds ddb-importer's per-actor cookie (no prototype patch). Writes, configure and unconfigure run only in the bridge user's client.
- `scripts/plain.js`: `toPlain()`, JSON-safe data from prepared Foundry objects (own keys plus subclass getters, cycle and depth guards).
- `scripts/relay.js`: `Relay` turns `create/update/delete<Type>` hooks of allowed types into event frames, queued until `welcome`.
- `scripts/info.js`: the hello `info`.
- `scripts/guard.js`: `guard()` wraps hook handlers so none throws into Foundry.
- `scripts/logger.js`: the only file that may use `console`.
- `languages/en.json`: all strings (`foundry-dnd-bridge.*`).
- `.github/workflows/main.yml`: release workflow (runs on published release only).

## Gotchas
- Each client decides alone whether it runs the bridge, so during an active-GM hand-over (or with the same GM in two browsers) two clients can connect; dnd keeps one session per world and closes the older socket with 4410, which stops that client until its role changes.
- Client-scoped settings live in the browser's `localStorage` as `foundry-dnd-bridge.<key>` (JSON-encoded); dnd's headless client writes them there before the world loads.

## Protocol
The wire protocol (frames, ops, close codes 4401/4409/4426) is defined in dnd's Foundry sync plan, section "Bridge protocol". Change it only together with dnd.

## Verification checklist
Static (run and paste real output):
1. `npm run check` exits 0.
2. Every path in `module.json` (`esmodules`, `languages`) exists.
3. `grep -rn "console\.\|innerHTML" scripts/` shows only `scripts/logger.js`.
