---
name: release-prep
description: Prepare a Foundry module release - propose the next version, move the changelog, run the manifest/badge/zip checks and open a release PR; with the argument "publish", create the draft GitHub release after the PR is merged. Only the user starts this.
disable-model-invocation: true
---
<!-- Managed by jconabree/foundry-standards. Edit there, then run tools/sync. Do not edit this copy. -->
# /release-prep

Prepares a release PR, then (after the user merges it) a **draft** release. Never publish a release, never push tags, never merge a PR. Stop and report at the first failed precondition.

## Prepare (no argument)

1. **Preconditions.** Run `git fetch origin`, then confirm all of:
   - on `main` (`git branch --show-current`);
   - `git rev-parse HEAD` equals `git rev-parse origin/main`;
   - `git status --porcelain` prints nothing;
   - `CHANGELOG.md` has a non-empty `- Unreleased` entry (the line `- Unreleased` followed by indented bullets).
2. **Version.** Read the last tag: `git describe --tags --abbrev=0` (strip a leading `v`). Propose `X.Y.Z` from the Unreleased bullets: breaking change → major, new feature → minor, fixes only → patch. Ask the user to confirm or edit it.
3. **Branch and changelog.** `git switch -c release/vX.Y.Z`. In `CHANGELOG.md` keep the file's existing nested-bullet format: leave an empty `- Unreleased` line, and below it add a `- X.Y.Z` line (the style of the previous release entries; today that is no date and no `#` heading) holding the former Unreleased bullets, indented exactly as they were.
4. **Checks.** Run every check, report all failures together, and fix one only with the user's OK:
   - `module.json` is valid JSON and still contains `#{VERSION}#`, `#{URL}#`, `#{MANIFEST}#`, `#{DOWNLOAD}#` (no hard-coded version or URL);
   - the README shield badges `Foundry-vN` (top lines of `README.md`) match `compatibility.minimum` and `compatibility.verified` (currently v13 and v14);
   - a dnd5e relationship, if present, keeps its own `compatibility` (`minimum` 5.3.3, `verified` a 6.x), never 13/14;
   - every path in `module.json` `esmodules`, `scripts`, `styles`, `languages[].path`, `packs[].path` is covered by the `zip` step in `.github/workflows/main.yml`. Read that repo's own `zip` command to see what it includes (TypeScript repos build first and zip `dist/`; JS repos list their own folders, which differ per repo). `zip` only warns about missing paths, so this check matters. Some repos' workflows also have a "Verify Archive Contents" step, but not all do, so always check statically;
   - `npm run check` exits 0 (run on its own).
5. **PR.** Commit `Release vX.Y.Z` on the branch, `git push -u origin release/vX.Y.Z`, then `gh pr create` with the changelog section in the body. Give the user the PR URL and stop; the user merges.

## Publish (`/release-prep publish`)

Only after the user says the release PR is merged.

1. `git switch main && git pull --ff-only`; confirm `HEAD` equals `origin/main` and the top release entry in `CHANGELOG.md` is the version to ship (`X.Y.Z`).
2. Write that entry's bullets (its indented lines, without the `- X.Y.Z` line) to a temp file outside the repo.
3. `gh release create vX.Y.Z --draft --target main --title vX.Y.Z --notes-file <temp file>`.
4. Report the draft URL. The user publishes it in GitHub; publishing triggers the release workflow. Do not publish it yourself, and do not run `git tag` or `git push --tags`.
