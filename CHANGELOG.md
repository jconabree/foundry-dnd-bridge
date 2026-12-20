# Changelog
- Unreleased
  - Adding the dnd bridge: one GM client connects the world to dnd over a WebSocket
    - dnd can read, create, update and delete journals, journal pages and folders, and upload images into the world's folder
    - Changes to those types are reported back to dnd, queued while disconnected, with whether a GM made them
    - dnd is told which users are GMs, so it only trusts GM edits made while it was away
    - Token and address are stored per browser; the bridge user setting chooses which GM runs the bridge
  - Adding character actor ops for dnd's D&D Beyond sheets, through ddb-importer (optional)
    - dnd can import a D&D Beyond character into an actor, re-import it in place, read the prepared actor with its items and activities, and write play state (HP, death saves, inspiration, exhaustion, spell slots, item uses, conditions)
    - ddb-importer's cookie and proxy are set in the bridge client's memory only, never saved to the world
