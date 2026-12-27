# Agents working in this repository

Open Camping DB is neutral. Nothing specific to any app, company or person that uses it goes in this repository: not in code, tests, examples, docs, configuration, commit messages, issues or pull requests. Examples use `example-app` and `com.example.app`. The Neutral workflow fails when a file or commit message matches the organisation's list of terms.

This repository holds `@opencampingdb/ocdb-js`, the JavaScript SDK for a Connecting app (an app that reads Open Camping DB releases): `src/places` reads releases, and `src/feedback` sends feedback about places. Keep it generic: a capability one app needs belongs here only when any Connecting app could use it. It replaced `@opencampingdb/places` (places-js) and `@opencampingdb/feedback` (`packages/sdk` in feedback-engine). Change the code here, with one exception, under [Feedback](#feedback).

## Running the checks

```sh
npm ci
npm run typecheck   # everything, then the shared code again without Node's types
npm test            # vitest, or: npx vitest run test/places
npm run build       # writes dist
node scripts/check-dist.mjs   # what each entry point loads, and a TypeScript app's view of the types
```

The example app in `examples/expo` installs the built package (run `npm run build` first), then `npm ci`, `node scripts/bundle-release.mjs` (downloads the latest database to ship, about 22 MB), `npx tsc --noEmit` and `npx expo export --platform android --platform ios` in that folder. CI runs the same; the app itself is checked by hand on a simulator or emulator.

Test what a Connecting app sees, not private helpers. The places tests go through the public API against the fixture release in `test/places/fixtures/release`, served by a fake fetch (`test/places/helpers.ts`), and build the fixture's database and changesets with `node:sqlite` (`test/places/sqlite-helpers.ts`).

npm 10 cannot make `package-lock.json` here (it stops with `Cannot read properties of null`), though it installs from it. Change dependencies with npm 11 or later.

## Rules for the code

- No runtime dependencies. `src/places/index.ts`, `src/feedback/index.ts` and everything they import must run in Node, browsers and React Native: no Node built-ins, no Expo. Node code goes in `src/places/node.ts`, and Expo code in `src/places/expo.ts` and `src/places/expo-sqlite.ts`, each its own entry point.
- `src/places` and `src/feedback` do not import each other, so an app loads only the half it uses. They export some of the same names (`FetchLike`, `ATTRIBUTION`, `FactSource`), so there is no entry point at the root. `scripts/check-dist.mjs` checks both rules.
- The Expo peer dependencies are optional and take any version, as npm refuses to install over a mismatch even for an app that only sends feedback. The docs name the Expo SDK that `places/expo` and `places/expo-sqlite` need.
- `package.json` has no `engines`: Yarn 1 refuses to install over a mismatch, even in a phone app where only the build machine runs Node.
- The Swift and Kotlin packages (ocdb-swift, ocdb-kotlin) answer as this one does. A change to what a call answers goes in all three.

### Places

- Two backends sit behind the same `openPlaces` and `Places`: NDJSON (`places.ts`, for Node and browsers) and SQLite (`sqlite.ts`, for iOS and Android). The SQLite backend reaches the platform only through `SqliteHost`: `expo-sqlite-host.ts` on phones, `test/places/sqlite-helpers.ts` over `node:sqlite` in tests. A change to what `Places` answers goes in both, and `test/places/sqlite.test.ts` checks they answer alike. The app's own data is worked out in `own.ts` for both, so each read leaves out `replaced` and adds `places`.
- `test/places/fixtures/search.json`, `along.json`, `where.json` and `own.json` are the same files in the Swift and Kotlin repositories: change one and change the others.
- The database's tables, layouts and changeset rules are the data repository's (`pipeline/database.py`, `docs/connecting/sqlite-and-changesets.md`). Add a layout to `SUPPORTED_LAYOUT_VERSIONS` only once the queries read it, and keep the updater's choices (path, fallback to the whole database, `older_release`, remembered failures, files only from the release downloads of the manifest's database) in step with `createReleaseUpdater` in `src/feedback/release.ts`.
- Check every file against the manifest's `bytes` and `sha256` before using it. Never open a release whose `format_version` is newer than `SUPPORTED_FORMAT_VERSION`, and never let a failed update or an older release replace the last good copy.
- Ignore fields, facts and manifest entries the package does not know, and keep them on the records.
- `src/places/generated.ts` comes from the data repository's schema. Do not edit it: run `node scripts/generate-types.mjs <commit of opencampingdb/data>`.
- Check the current Expo docs before changing `src/places/expo-storage.ts`.

### Feedback

- The feedback intake, the apply run and the photo server in [feedback-engine](https://github.com/opencampingdb/feedback-engine) check submissions with a copy of this code, `packages/sdk/src` there, until they use this package. So a change to what a submission may hold (`validateSubmission` and the types) goes in both, and is live there before an app sends it.
- Apps on every earlier version stay in use. Never change what a stored queue holds in a way an update cannot read, nor its keys.

## Versions and publishing

Bump `version` in `package.json` on every change that reaches apps: patch for a fix, minor for a new call, option, field or type, and, before 1.0.0, minor for a breaking change too, saying in the PR what apps must change. A maintainer publishes by pushing the tag `v<version>` on main: `.github/workflows/publish.yml` checks the tag matches `package.json`, runs the checks, publishes to npm with trusted publishing and provenance, and makes a GitHub release with notes. No npm token is stored anywhere. Agents do not push tags.
