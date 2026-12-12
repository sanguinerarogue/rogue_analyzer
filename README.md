# WoW Forever Rogue Log Analyzer

A Warcraft Logs analyzer for Rogues on WoW Forever. Scope and milestones: [docs/SCOPE.md](docs/SCOPE.md).
It began as a copy of thewellnamed's Wrath Shadow Priest analyzer; since M2 its spell and buff tables are the Rogue's,
read from the WoWSims Forever spell data.

To build and run locally, you'll either need [Angular CLI](https://github.com/angular/angular-cli) (built with v14.2.2)
or [Yarn](https://yarnpkg.com/). If you're familiar with ng-cli commands, you can use those.

### Yarn Commands

> `yarn install` - download and install node dependencies
> 
> `yarn serve`   - run locally at http://localhost:4200
> 
> `yarn build`   - build distributable (dist/shadow)

### Live Site

https://sanguinerarogue.github.io/rogue_analyzer/

Each pull request is previewed at `https://sanguinerarogue.github.io/rogue_analyzer/pr-preview/pr-<number>/`.

### Rogue spell data

`src/app/logs/models/rogue-spell-data.generated.ts` holds every Rogue spell rank (energy, cooldown, GCD, duration, combo
points) from the WoWSims Forever sim. Regenerate it after a WoWSims update:

```
git clone --depth 1 --filter=blob:none --sparse https://github.com/wowsims/forever wf
git -C wf sparse-checkout set sim/rogue sim/core/spelldata
node tools/gen-rogue-spell-data.mjs wf
```

The sim's default Rogue rotation is in `notes/wowsims/rogue-default.apl.json` (see `notes/wowsims/README.md`).

### Glossary

See [GLOSSARY.md](GLOSSARY.md).
