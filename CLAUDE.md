# CLAUDE.md

WoW Forever Rogue Log Analyzer: an Angular app that reads a Warcraft Logs report from
`forever.warcraftlogs.com` and shows a Rogue what to fix in a boss fight. It started as a copy of
thewellnamed's Wrath Shadow Priest analyzer; since M2 the spell and buff tables are the Rogue's (from the
WoWSims Forever spell data) and the priest-only code is gone.

## Read first

- [docs/SCOPE.md](docs/SCOPE.md) is the source of truth for what to build: version 1, Later,
  out of scope, milestones and decisions.
- If a request isn't covered by `docs/SCOPE.md`, say so and suggest whether it belongs in
  version 1 or "Later" before building it. Update `docs/SCOPE.md` in the same PR when the owner
  agrees to a scope change.
- `docs/RULES.md` (from M3) lists the owner's extra checks that sit on top of the sim rotation.

## Workflow

- Never commit straight to `main`. Work on a branch and open a pull request.
- Every PR gets a preview at `https://sanguinerarogue.github.io/rogue_analyzer/pr-preview/pr-<number>/`
  (`.github/workflows/pr-preview.yml`). Check the preview before asking for a merge.
- Merging to `main` deploys the live site at `https://sanguinerarogue.github.io/rogue_analyzer/`
  (`.github/workflows/deploy.yml`, published to the `gh-pages` branch).
- Ask the owner before merging, deleting branches or changing repository settings.
- `yarn install`, `yarn build` and `yarn test` must pass before a PR is ready.
- Name the milestone (M0 to M7) a PR belongs to in its title or description.

## Commands

- `yarn install`: install dependencies (Yarn 1, Node 22)
- `yarn serve`: run locally at http://localhost:4200
- `yarn build`: production build to `dist/shadow/browser`. CI adds `--base-href /rogue_analyzer/`.
- `yarn test`: unit tests (Vitest)

## Architecture notes

- Routing uses hash URLs (`withHashLocation`) so deep links work on GitHub Pages and inside PR
  preview subfolders. Keep `<base href="/">` in `src/index.html`; CI sets the real base href.
- `src/app/logs/logs.service.ts` talks to the Warcraft Logs **v1** API at
  `https://forever.warcraftlogs.com/v1`. There is no proxy server; everything runs in the browser.
- Judging play: the WoWSims Forever rogue rotation file (`notes/wowsims/rogue-default.apl.json`,
  from M2) is the source of truth. Replace the file when WoWSims updates it; don't hand-copy its
  logic. A cast that can't be evaluated is "can't judge", never a mistake.

- Rogue spell data (M2): `src/app/logs/models/rogue-spell-data.generated.ts` is generated from WoWSims Forever by
  `tools/gen-rogue-spell-data.mjs` (never edit it by hand). `spell-data.ts` (casts) and `buff-data.ts` (auras) build
  on it and add only what the game files don't say. Unknown spells and auras are dropped from the cast analysis
  (`LogsService.encounterEvents`), but `getFightData` keeps everything.
- `LogsService.getFightData` (M1) reads everything for one Rogue in one fight, by player id and
  unfiltered by spell tables (`src/app/logs/models/fight-data.ts` has the helpers). The data check
  page at `#/check/<report>/<player>/<fight>` shows what was read; use it to verify fetch changes.

## Privacy and keys

- Use only the owner's own Warcraft Logs v1 key (client `rogue_analyzer`), never the original
  author's. A v1 key is always visible in the built site's code; that is accepted. Don't use it for
  anything outside this app, and don't add any other secrets to the repository.
- No accounts, no stored user data, no analytics. Everything runs in the user's browser.
- Don't commit players' names or report data beyond the test logs listed in `docs/SCOPE.md`.
- No personally identifying information in PR titles, PR bodies, PR or issue comments, commit
  messages or files: no real names, emails or "Requested by <name>" lines. Refer to "the owner".
  A hidden attribution HTML comment with the GitHub login is allowed.

## Testing against real logs

- Test report: `bK27aDF8g3dm1M6z`, Elder Tangleclaw (fight 14), Combat Rogue (source 13).
- Warcraft Logs hosts may be blocked from cloud containers. Test with a browser against the PR
  preview or a local `yarn serve` instead.
