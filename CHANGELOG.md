# Changelog
- Unreleased
  - Adopting the shared foundry-standards tooling: stricter ESLint, Stylelint, and type checking (no behavior change)
  - Adding the dnd bridge: one GM client connects the world to dnd over a WebSocket
    - dnd can read, create, update and delete journals, journal pages and folders, and upload images into the world's folder
    - Changes to those types are reported back to dnd, queued while disconnected, with whether a GM made them
    - dnd is told which users are GMs, so it only trusts GM edits made while it was away
    - Token and address are stored per browser; the bridge user setting chooses which GM runs the bridge
