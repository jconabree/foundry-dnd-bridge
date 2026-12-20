![](https://img.shields.io/badge/Foundry-v13-informational)
![](https://img.shields.io/badge/Foundry-v14-informational)

# FoundryVTT Module - dnd Bridge

Connects a world to the dnd campaign hub, which keeps its wiki and the world's journals in step: edits on either side reach the other, with the same privacy.

The module is generic. dnd asks it to read, create, update or delete documents of the allowed types, and the module reports changes to those types back. All the mapping between wiki pages and journals lives in dnd.

## Requirements
- Foundry v13 or v14. dnd syncs only with Foundry v14 worlds; on v13 it refuses the connection and the module says so.
- A dnd campaign with a Foundry sync token (campaign → Foundry tab, DM only).
- Optional: the dnd5e system and [ddb-importer](https://github.com/MrPrimate/ddb-importer) (verified 7.4.3), for dnd's D&D Beyond character sheets. Without them the actor ops answer with an error and nothing else changes.

## Settings
- **dnd sync address** (this browser only): dnd's sync WebSocket, e.g. `wss://dnd.example.com/api/foundry/sync`. Empty by default; the bridge stays off until it is set.
- **dnd sync token** (this browser only): the token from dnd's Foundry tab. It is stored in this browser's settings, never in the world, because world settings reach every player's client. Anyone using this browser profile can sync with dnd.
- **Bridge user** (world, GM): the name of the GM user that runs the bridge whenever it is online, e.g. `dnd-sync`. When it is offline or empty, the active GM runs it, as long as that browser has a token.
- **Allowed document types** (world, not shown in the form): `JournalEntry`, `JournalEntryPage`, `Folder`. dnd can touch nothing else.

Exactly one client runs the bridge at a time: the bridge user when online, else the active GM. Within one browser, only one tab of the world connects.

## The headless `dnd-sync` client
dnd runs a headless browser that logs in to the world as the user `dnd-sync`, so sync keeps working when no GM has Foundry open. Setup, once:
1. Create the user `dnd-sync` with the role Assistant GM.
2. Assistant GMs can't upload files by default. In Configure Permissions, grant **Upload New Files** to Assistant GMs; without it, images from the wiki don't reach Foundry and the module reports the missing `FILES_UPLOAD` permission.
3. Set **Bridge user** to `dnd-sync`.
4. dnd's headless client writes the token and address into its own browser's settings before the world loads; nothing to type in Foundry.

## How it talks to dnd
One WebSocket, JSON frames. The module sends `hello` with the token, then answers dnd's `op` frames (`get`, `list`, `create`, `update`, `delete`, `upload`, `info`) and sends an `event` for each create, update or delete of an allowed type. Changes the module makes for dnd carry dnd's op id, so dnd recognises its own echoes. dnd refuses a bad token (4401), a world not linked to the token's campaign (4409) and unsupported Foundry versions (4426); the module then stops retrying and shows why. Otherwise it reconnects with backoff from 1 to 60 seconds.

### Character actors (D&D Beyond)
Four more ops let dnd keep character actors in step with D&D Beyond through ddb-importer. They reach only world `Actor` documents of type `character`; the allow-list above is unchanged, and actor changes are not reported back as events. `ddb.configure`, `actor.import` and `actor.patch` run only in the bridge user's client (`actor ops need the bridge user` otherwise): when the bridge falls back to a person's GM browser, that browser's own ddb-importer keeps its own settings.
- `ddb.configure {cookie, proxyUrl}`: in this client only, ddb-importer's `cobalt-cookie`, `cobalt-cookie-local`, `custom-proxy`, `api-endpoint` and `beta-key` settings are answered from memory (the cookie, false, true, the proxy address, empty). Nothing is saved: those are world settings, and saving them would put the cookie in the world's data and point every client at dnd's proxy. A reload forgets them, so dnd sends this at every bridge session start. There is no way to remove them short of a reload. This override replaces `get` on that client's `game.settings` object (not Foundry's class): an exception to this module's no-patching rule, approved by the owner on 2026-12-20, because neither ddb-importer 7.4.3 (its import API takes no cookie or proxy and reads them through `game.settings.get`) nor Foundry 14 (no hook on setting reads) offers another way to supply them, and saving them would store the cookie in plain text in the world. The cookie is never logged and is taken out of import errors.
- `actor.import {ddbCharacterId, actorUuid?, folderName, ownership}`: re-imports the actor at `actorUuid` when it still exists (wherever it was moved or however renamed; it must be linked to the same D&D Beyond character), else re-imports the world character already linked to that D&D Beyond character (the most recently modified if several, so an import whose answer dnd missed isn't duplicated), else imports a new one into the folder path (e.g. `dnd/Characters`, created if missing; a failed import deletes the half-made actor). Then sets `ownership` exactly as given and answers the actor payload. Needs ddb-importer active and `ddb.configure` run in this client.
- `actor.read {actorUuid}`: the actor payload.
- `actor.patch {actorUuid, state}`: writes play state only: HP and temporary HP, death saves, inspiration, exhaustion, spell slots (`max − used` per level and pact), item uses (`system.uses.spent`, matched by `flags.ddbimporter.id`, capped at the item's maximum), and the D&D Beyond conditions as status effects (others, such as Dead, are left alone). Any other key is ignored.

The actor payload is `{uuid, name, type, system, ownership, items: [{id, name, type, system, labels, flags: {ddbimporter}, activities}]}`, read from the prepared actor so derived values (AC, skill totals, save values, spell DC, class spellcasting) are included. Each activity is `{id, type, name, activation, save: {ability, dc: {value}}, attack: {ability, bonus, toHit, type}, damage: {parts: [{formula, types}]}, healing, uses, labels}` (`save`, `attack`, `healing` null when the activity has none).

Uploads are confined to `worlds/<world>/dnd/` and to JPEG, PNG, WebP, GIF and AVIF images, and only world documents are reachable, never compendiums. If another client of the same world connects, dnd closes the older socket (4410) and that client stays quiet until its role changes; within one browser profile only one tab connects.
