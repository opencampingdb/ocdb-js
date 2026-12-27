# Moving from the two packages

`@opencampingdb/ocdb-js` replaces two packages:

| Before | Now |
| --- | --- |
| `@opencampingdb/places` | `@opencampingdb/ocdb-js/places` |
| `@opencampingdb/places/node` | `@opencampingdb/ocdb-js/places/node` |
| `@opencampingdb/places/expo` | `@opencampingdb/ocdb-js/places/expo` |
| `@opencampingdb/places/expo-sqlite` | `@opencampingdb/ocdb-js/places/expo-sqlite` |
| `@opencampingdb/feedback` | `@opencampingdb/ocdb-js/feedback` |

Only the names of the imports change. 0.2.0 holds the code of `@opencampingdb/places` 0.4.3 and `@opencampingdb/feedback` 0.48.3, the last version of each, with the same calls, options and answers. Later versions add to that, and change one default: from 0.3.0, `near`, `search` and `along` leave out places whose `status` is `closed`. An app that shows those passes [`includeClosed: true`](places.md#places).

The last versions of the two packages also correct `ATTRIBUTION`. It is now the full line the data's licences ask for:

```
© OpenStreetMap contributors, Open Camping DB. Addresses: G-NAF and suburb boundaries © Geoscape Australia
```

Check that it fits where your app shows it. If your app has the shorter line written out, replace it, unless it is a phone app's [short line](places.md#attribution) that opens a credits screen.

The two packages stay on npm and keep working, so nothing breaks if you move later. New work goes into `@opencampingdb/ocdb-js`.

## Move an app

1. Swap the packages. Leave out the one you do not have.

   ```sh
   npm uninstall @opencampingdb/places @opencampingdb/feedback
   npm install @opencampingdb/ocdb-js
   ```

2. Change the imports, in your code and anywhere else that names the packages, such as `jest.mock(...)` calls or bundler settings. In a git repository, run this from the top folder: it changes every tracked source file. It does no harm to run it twice (perl then says it was given no files).

   ```sh
   git grep -lzE '@opencampingdb/(places|feedback)' -- '*.ts' '*.tsx' '*.js' '*.jsx' '*.mjs' '*.cjs' '*.mts' '*.cts' \
     | xargs -0 perl -pi -e 's#\@opencampingdb/(places|feedback)\b#\@opencampingdb/ocdb-js/$1#g'
   ```

3. Typecheck and run your tests, then open the app over an install of the version your users have now, and check that it still shows places and sends what was queued.

In Expo and React Native this is a change to JavaScript only, unless you are also moving Expo itself.

## What carries over

- **The stored release.** The files and the database are kept in the same place under the same names, so an app that moves does not download the data again.
- **Queued feedback.** The queue and the device id stay under the same keys (`ocdb.feedback` and `ocdb.photos`, or your own `storagePrefix`), so reports and photos waiting to be sent are sent after the update.
- **Your app key, consent and attestation.** Nothing the service sees changes.

Move an app in one go. Two feedback clients over the same storage, one from each package, overwrite each other's queue, as two clients from one package do.

## What the new package needs

- **A tool that reads `exports` in `package.json`.** Metro does by default from React Native 0.79 (Expo SDK 53). Before that, set `unstable_enablePackageExports` to `true` in Metro's `resolver` settings. In TypeScript, set `moduleResolution` to `bundler`, `node16` or `nodenext`: `node` (also called `node10`) does not read them. `@opencampingdb/feedback` worked without this, so an older app may meet it for the first time.
- **Node 22 or later**, for apps that run on Node. `@opencampingdb/places` was also tested on Node 20, which is no longer maintained. A phone app or a website does not run Node, so nothing changes for it.
- **Expo SDK 58** for `places/expo` and `places/expo-sqlite`, as before. The package no longer makes npm check this, so that an app on an earlier Expo SDK can install it to send feedback.

## If you copied the source

An app that keeps a copy of the feedback source, from `packages/sdk/src` in [feedback-engine](https://github.com/opencampingdb/feedback-engine), can install this package instead. To keep copying, take `src/feedback` from this repository at a release tag. A check that compares your copy with `packages/sdk/src` needs the new repository and folder too.

The package has no imports for single files. If your code imports one file of its copy, such as `contributor-proof.ts` on a server, import the same names from `@opencampingdb/ocdb-js/feedback`. A bundler leaves out what you do not use:

```ts
import { signContributorProof, verifyContributorProof } from "@opencampingdb/ocdb-js/feedback";
```

## If you are on an earlier version

Moving also brings everything since the version you have:

- From `@opencampingdb/places` 0.3.0: searching by name (`search`), places along a route (`along`), and fixes that keep the last good copy when storing an update fails.
- From `@opencampingdb/feedback`: read [What changed by version](https://github.com/opencampingdb/feedback-engine/blob/main/docs/integration.md#what-changed-by-version) from the version you have to 0.48.3.

The types of `places` also know two things already in the data: the `entrances` of a place, and the fact source `gnaf`.
