![](https://img.shields.io/badge/Foundry-v13-informational)
![](https://img.shields.io/badge/Foundry-v14-informational)

# FoundryVTT Module - dnd Bridge

Connects a world to the dnd campaign hub, which keeps its wiki and the world's journals in step: edits on either side reach the other, with the same privacy.

The module is generic. dnd asks it to read, create, update or delete documents of the allowed types, and the module reports changes to those types back. All the mapping between wiki pages and journals lives in dnd.

## Requirements
- Foundry v13 or v14. dnd syncs only with Foundry v14 worlds; on v13 it refuses the connection and the module says so.
- A dnd campaign with a Foundry sync token (campaign → Foundry tab, DM only).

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

Uploads are confined to `worlds/<world>/dnd/` and to JPEG, PNG, WebP, GIF and AVIF images, and only world documents are reachable, never compendiums. If another client of the same world connects, dnd closes the older socket (4410) and that client stays quiet until its role changes; within one browser profile only one tab connects.
