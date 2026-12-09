# Changelog
- Unreleased
  - Adding the dnd bridge: one GM client connects the world to dnd over a WebSocket
    - dnd can read, create, update and delete journals, journal pages and folders, and upload images into the world's folder
    - Changes to those types are reported back to dnd, queued while disconnected
    - Token and address are stored per browser; the bridge user setting chooses which GM runs the bridge
