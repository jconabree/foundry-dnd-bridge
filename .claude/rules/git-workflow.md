<!-- Managed by jconabree/foundry-standards. Edit there, then run tools/sync. Do not edit this copy. -->
# Git workflow rules

- One branch per change: `feat/<topic>`, `fix/<topic>`, `chore/<topic>`.
- Never commit to `main`. If on `main`, create a branch first.
- Commit messages: imperative mood, descriptive (`Add fetch timeout to WLED client`).
- Keep standards fix-ups (strict upgrade rule) and the functional change in separate commits; fix-up first.
- Ask the user before: `git push`, `git tag`, `gh release`, `gh pr create`, `npm publish`.
- Never force-push, rewrite published history, or bump versions unless explicitly asked.
- Synced files are managed in `jconabree/foundry-standards`; the list lives in its README. Edit there, then run `tools/sync`.
- Personal permission overrides go in `.claude/settings.local.json` (uncommitted), never in `.claude/settings.json`.
