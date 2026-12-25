---
name: foundry-review
description: Review a change in a Foundry VTT module for Foundry-specific correctness (hooks, permissions, ApplicationV2, dnd5e data, v13/v14 API). Use on a branch diff or a PR number before merging. Not for style; lint covers that.
---
<!-- Managed by jconabree/foundry-standards. Edit there, then run tools/sync. Do not edit this copy. -->
# /foundry-review

Reviews Foundry-specific correctness of a change. Style, formatting and anything ESLint, Stylelint or Prettier already enforce are out of scope.

## Input

- No argument: the current branch against main. Run `git fetch origin`, then `git diff origin/main...HEAD`.
- A PR number `N`: `gh pr diff N`.

If the diff is empty, say so and stop.

Leave out of the review: lockfiles, `dist/`, and files synced from jconabree/foundry-standards. Synced files are those with a "Managed by jconabree/foundry-standards" comment near the top (after any frontmatter), plus `.claude/settings.json`, `.standards`, `.editorconfig`, `.prettierrc.json`, `.prettierignore`, `.github/workflows/ci.yml` and `.github/dependabot.yml`. They are reviewed at their source.

Large diffs (over about 1,000 lines): list the changed files first (`git diff --name-only origin/main...HEAD`, or `gh pr diff N --name-only`), save the diff to a temporary file outside the repo, and read it one file at a time.

## Before reviewing

1. Read the rules in `.claude/rules/` that apply to the diff: every file without `paths:` frontmatter, and those whose `paths:` match a changed file. They cover security (XSS sinks, sockets, `fetch` timeouts), Foundry API, templates/i18n/CSS, code quality, release/manifest. Do not restate them; apply them to the diff.
2. Read `reference.md` in this skill's folder. It holds verified Foundry/dnd5e facts, each with its source.
3. Read the changed files in full where the diff is not enough (hook registration, the function a changed line sits in).

## What to look for

Check the diff against the rules and `reference.md`, focusing on what lint cannot see:

- hooks: wrong event for the audience (every client vs the initiating client), wrong lifecycle phase, work done on every client that must run on one;
- writes: who performs them, GM-only operations without the active-GM guard, permission checks that rely on `isGM` alone;
- ApplicationV2 / DialogV2 / sheet idioms, header controls, render hooks that assume jQuery or the wrong element;
- data shape assumptions: dnd5e 5.3.3+ and 6.x, flags read from the wrong namespace, `game.*` read before it exists;
- v13/v14 differences and removed or deprecated APIs not covered by the lint bans;
- error paths: promises not awaited or caught, network failures that can throw into hooks;
- untrusted data reaching HTML strings, hard-coded UI text, missing i18n keys, unprefixed CSS.

For a change meant to keep behaviour the same (refactor, lint fixes), compare each hunk with the old code: evaluation order, truthiness, defaults, promise handling, removed guards. Report only real differences, with the input that triggers them.

Type-only casts and annotations (JSDoc `any`, `as never`) that work around fvtt-types are not findings unless they hide a runtime mistake or lack the reason comment the rules require.

Only report what you can point at in the diff. If you rely on an API fact that `reference.md` does not cover, say it is unverified and name the docs page to check (foundryvtt.com/api/v14/); never guess a signature, hook name or flag path.

## Output

One line per finding, most severe first:

`file:line — Critical|Important|Minor — problem — why`

- Critical: breaks in Foundry, loses or corrupts data, is exploitable, or breaks another client.
- Important: wrong on some versions, roles or clients; will cause a bug report.
- Minor: fragile or unclear but works today.

`file:line` is the line in the changed file. If there are no findings, output exactly `Nothing found.` Finish with one line listing what could not be verified without running Foundry.
