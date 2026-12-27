# Reading places

`@opencampingdb/ocdb-js/places` reads [Open Camping DB](https://github.com/opencampingdb/data) releases in Node, browsers and React Native. It downloads the latest release, checks it against the manifest's SHA-256, keeps a copy, updates it only when a new release is out, and answers the common questions a Connecting app (an app that reads Open Camping DB releases) asks: what is near this point, what is this place, what do I call it, and what attribution do I show.

## Which backend to use

A release comes two ways, and the package reads either through the same `openPlaces` and `Places` calls:

| Platform | Backend | Why |
| --- | --- | --- |
| iOS and Android (Expo) | SQLite: `sqlite: expoSqliteDatabase(...)` from `@opencampingdb/ocdb-js/places/expo-sqlite` | Opens the release's database (`ocdb.sqlite.gz`) at once, with no unpacking or parsing, and answers each call with SQL. Updates apply the release's changesets, usually a few kilobytes. See [SQLite on iOS and Android](#sqlite-on-ios-and-android). |
| Node | NDJSON, with `nodeFileStorage` | Reads `places.ndjson.gz` into memory: quick in Node, and nothing to install. |
| Browsers | NDJSON, with your own storage | The same, through your own server (see [In a browser](#in-a-browser)). |

The NDJSON backend also works in React Native, but there it unpacks and parses the whole release in JavaScript on every launch, which takes many seconds under Hermes. Use the SQLite backend on phones.

## Install

```sh
npm install @opencampingdb/ocdb-js
```

Node 22 or later, a current browser, or React Native (see [Which backend to use](#which-backend-to-use)).

## Quickstart

```ts
import { openPlaces } from "@opencampingdb/ocdb-js/places";
import { nodeFileStorage } from "@opencampingdb/ocdb-js/places/node";

const places = await openPlaces({ storage: nodeFileStorage("./ocdb") });
for (const { place, distanceKm } of places.near(-33.87, 151.21, { radiusKm: 30, groups: ["overnight"], limit: 5 })) {
  console.log(places.displayName(place).text, `${distanceKm.toFixed(1)} km`);
}
console.log(places.attribution);
await places.update(); // later, for example once a day
```

## Releases come from GitHub: cache and bundle

Releases are published on GitHub only, at `https://github.com/opencampingdb/data/releases`. If GitHub is down or the phone is offline, a Connecting app that relies on downloading at launch shows nothing. So:

- Pass a `storage`, so the release is kept between runs and an update failure never empties the app.
- Ship a copy of a release inside your app and pass it as `bundled`, so the first launch works with no network.
- Check for updates at most once an hour; once a day is plenty. `openPlaces` keeps to the hour by itself (a day when the disk is full), and `update()` checks whenever you call it.
- With a stored or bundled copy, `openPlaces` opens it at once and checks for a newer release afterwards, so a slow or missing network never holds up the app. It waits for the network only when there is no copy at all.

## Attribution

Every screen that shows Open Camping DB data, including a map, a list or a place page, must show this line where people can see it without looking for it, for example in the map corner or at the foot of a place page:

```
© OpenStreetMap contributors, Open Camping DB. Addresses: G-NAF and suburb boundaries © Geoscape Australia
```

`places.attribution` gives the open release's line (the `ATTRIBUTION` constant is the one current when this package was made), and `ATTRIBUTION_LINKS` the two pages it should link to. The data is under the ODbL 1.0. See [Attribution](https://github.com/opencampingdb/data/blob/main/docs/connecting/attribution.md) for where to show it and [Licences](https://github.com/opencampingdb/data/blob/main/docs/connecting/licence.md) for what the licence asks of an app.

Where space is tight, such as a map corner or a bar fixed below a list, a phone app may show `© OpenStreetMap contributors, Open Camping DB` instead, if tapping it opens a credits screen in the app with the full line and what [A short line in phone apps](https://github.com/opencampingdb/data/blob/main/docs/connecting/attribution.md#a-short-line-in-phone-apps) lists. A place page, a website and anything that can't be tapped show the full line.

## API

### `openPlaces(options?): Promise<Places>`

Opens the newest copy it has, the one in `storage` or the `bundled` one, whichever is newer (the stored one when either's time cannot be read), and answers at once. It then checks GitHub for a newer release without making you wait, swaps the new release in when it has been checked and stored, and calls `onUpdate`. With no copy at all it downloads the latest release and waits for it, and throws `OpenError` (with a `reason`) if it cannot.

| Option | Default | |
| --- | --- | --- |
| `storage` | `memoryStorage()` | Where the release is kept between runs. See [Storage](#storage). |
| `bundled` | none | A release shipped with the app: `{ manifest, places, merged }`, the bytes of `manifest.json`, `places.ndjson.gz` and `merged.ndjson.gz`, or a function that loads them. |
| `update` | `true` | Whether opening also checks for a newer release when there is already a copy. The check runs after `openPlaces` answers, at most once an hour (`CHECK_INTERVAL_MS`), or a day after one that found the disk full or could not store its release. With `false`, nothing is fetched unless there is no copy at all, and you call `update()` when you choose. |
| `downloadWhenMissing` | `true` | Whether opening downloads the latest release when there is no copy at all. With `false` it throws an `OpenError` whose `reason` is `no_copy` instead. With `update` `false` too, it makes no request. |
| `onUpdate` | none | Called with the `UpdateResult` each time a check finishes, the one opening starts included. When `status` is `updated`, the same `Places` now answers from the new release: show it again. |
| `holdUpdates` | `false` | Whether a newer release waits for `swapIn()` instead of being swapped in as soon as it is stored. See [When a new release swaps in](#when-a-new-release-swaps-in). |
| `own` | none | The app's own places and edits, laid over the release from the start. See [Your own places and edits](#your-own-places-and-edits). |
| `fetch` | `globalThis.fetch` | Must follow redirects. |
| `gunzip` | `DecompressionStream` | Pass one where the runtime has none, as in React Native. |
| `sha256` | `crypto.subtle`, else plain JavaScript | A SHA-256 digest that takes the bytes and gives the 32 digest bytes. Pass a native one in React Native: see below. |
| `manifestUrl` | the latest release's manifest | Must be https: anything else throws a `TypeError`. |
| `rewriteUrl` | none | Changes each data file's url before it is fetched, for example to go through your own server. The manifest's own url for the file is checked first. |
| `sqlite` | none | Read the release's SQLite database through this host instead of its NDJSON files: see [SQLite on iOS and Android](#sqlite-on-ios-and-android). `storage`, `bundled`, `gunzip` and `sha256` are not used with it. |

Every file is checked against the manifest's `bytes` and `sha256` before it is used, from a download, from storage and from the bundled copy. A data file or changeset is fetched only from the release downloads the manifest's places file or database is in: its url must be https, on the same host, under that url's path less its last two parts (on GitHub, `https://github.com/<owner>/<repo>/releases/download/`), with no `..` or `%2e`. A manifest whose other data file is elsewhere fails with `manifest`, and a changeset elsewhere is ignored. This check stops a single stray entry in a manifest. Trust in the manifest as a whole rests on its own https url. A release whose `format_version` is newer than the package reads (`SUPPORTED_FORMAT_VERSION`, 13) is refused and the last good copy stays open. Fields, facts, kinds and manifest entries the package does not know are kept as they came and otherwise ignored.

### `Places`

| | |
| --- | --- |
| `update({ signal, knownDataVersion }?)` | Fetches the manifest and, only when it names a newer release than the open one, downloads, checks, stores and opens it. With the SQLite backend, when a read has found the open database damaged, it downloads that release again too. Never throws. Answers `{ status, dataVersion, waitingVersion?, reason?, stored?, message? }`, where `status` is `up_to_date`, `updated`, `ready` (only with `holdUpdates`), `older_release`, `format_unsupported` or `failed`, and `reason` is `network`, `manifest`, `checksum`, `gunzip`, `parse` or `storage` (with the SQLite backend, a file the update wrote could not be read back or copied). `network` covers a request that failed and a server that answered other than 2xx, such as 404: for a request made with `fetch`, `message` names the HTTP status (`<url>: HTTP 404`). In every case but `updated` the open release stays as it was. `older_release` means the manifest names a release made before the open one (a stale or re-pointed manifest, or an app whose bundled copy is newer than the latest release): nothing is downloaded, so the app never moves back. A release's time is the commit time its `data_version` starts with (`<yyyymmdd>T<hhmmss>Z-<short sha>`), else its `generated` time. A time that cannot be read, or that is more than a day ahead of the device's clock, is never taken as older or newer: it never refuses an update, and never passes over a stored copy for a bundled one. `stored: false` means the new release is open but could not be stored, for example on a full disk: the next check that finds it still the latest tries to store it again, without another download. Calls made while one runs share it, including its `signal`; the check `openPlaces` starts has none, so a call made while it runs cannot stop it. `knownDataVersion` is the newest release the app has heard of, such as `release.data_version` on the feedback half's recent list: when that is the newest one the package has, open or waiting, it makes no request. |
| `swapIn()`, `waitingVersion` | Swaps in the release that waits, and which one that is, or `null`. See [When a new release swaps in](#when-a-new-release-swaps-in). |
| `setOwn({ places, edits, links })` | Lays the app's own places and edits over the release, in place of those laid before. See [Your own places and edits](#your-own-places-and-edits). |
| `released(id)` | The place as the release has it, without the app's own data, or `undefined`. |
| `lastUpdate` | The result of the last finished check, including the download `openPlaces` waited for and the check it started, or `null` before one finishes. |
| `get(id)` | The place with this id. A merged id leads to the place it was merged into. `undefined` when the id was removed. |
| `resolveId(id)` | The id a stored id points at now (itself, or the place it was merged into), or `undefined`. Use it to move a saved favourite or note. |
| `near(lat, lon, { radiusKm, kinds, groups, where, limit, includeClosed }?)` | Places within `radiusKm` (default 25) of a point, nearest first, as `{ place, distanceKm }`, at most `limit` (default 50). |
| `search(text, { near, bounds, kinds, groups, where, limit, includeClosed }?)` | Places by name, best match first, as `{ place, distanceKm? }`, at most `limit` (default 20). See [Searching by name](#searching-by-name). |
| `countSearch(text, options?)` | `{ total, hidden }`: how many places a search with these options matches, and how many more in `bounds` match the text but are left out by `kinds`, `groups` or `where`. |
| `along(route, { withinKm, fromKm, kinds, groups, where, limit, includeClosed }?)` | Places near a route, in the order the route passes them, as `{ place, distanceKm, alongKm }`, at most `limit` (default 100). See [Places along a route](#places-along-a-route). |
| `list({ bounds, kinds, groups, where, includeClosed }?)` | Every place the options let through, in brief, for a map or a list. See [Maps and counts](#maps-and-counts). |
| `count({ bounds, kinds, groups, where, facts, includeClosed }?)` | How many places the options let through, by kind and by fact, and how many more only do not say. See [Maps and counts](#maps-and-counts). |
| `async` | `get`, `released`, `near`, `along`, `search`, `countSearch`, `list` and `count`, answered through promises. See [Reads through promises](#reads-through-promises). |
| `displayName(place)` | `{ text, from }`: the place's name (`from: "name"`), else its Label (`"label"`), else its kind's label (`"kind"`). |
| `all()` | Every place, closed ones too. |
| `size` | How many places there are, closed ones too. |
| `dataVersion`, `info` | The open release: its `data_version`, format, release tag, when it was made and where the copy came from (`download`, `storage` or `bundled`). |
| `attribution` | The attribution line. |

`near`, `search`, `countSearch`, `along`, `list` and `count` leave out places whose `status` is `closed`. Pass `includeClosed: true` to have them too, for example to let someone report that one has opened again. `get(id)` always answers them, so a saved favourite that has closed still opens: check its `status`. Places that are `reported_closed` or `temporarily_closed` are never left out: show a warning with them. Before 0.3.0 `near`, `search` and `along` answered closed places as well.

About half of all places have no name. A place to stay without one may have a Label, a description such as "Campground by Black Bobs Creek". Show a Label as a description, never as the place's name, and never send it back in a report as a name.

`displayName`, `kindLabel` and `KINDS` are also exported on their own. The `Place` and `Facts` types are generated from the release schema. Every fact is optional: a missing fact means not known, never no. Treat the places a read gives as read only, as later reads may give the same objects: to change one, use an edit.

### Searching by name

```ts
for (const { place, distanceKm } of places.search("lake epp", { near: { lat: -36.76, lon: 144.28 } })) {
  console.log(places.displayName(place).text, distanceKm);
}
```

- Every word must start a word of the place's name, Label, kind, suburb, nearest town or state, in any order: `dump point broome` works. Capitals, accents and punctuation do not matter, "Mt" finds "Mount" and "BIG4" finds "Big 4".
- The whole name comes first, then names that start with the text, names with every word, Labels, and the rest. Within each, the nearest to `near` comes first; without it they are sorted by name.
- The first search of each release reads the words of every place into memory, some 40 MB, which holds up the JavaScript thread for up to a second in Node and longer on a phone. So make it when a short wait does no harm, for example by calling `places.search("a", { limit: 1 })` as the search screen opens. Later searches take tens of milliseconds in Node.

### Places along a route

```ts
const stops = places.along(route, { withinKm: 5, groups: ["overnight"], limit: 20 });
const ahead = places.along(route, { withinKm: 5, groups: ["overnight"], limit: 20, fromKm: 140 }); // 140 km into the trip
```

- `route` is its points in travel order, as `{ lat, lon }`, such as a route service's decoded polyline. Between two points it is taken to run straight. One point is a route too.
- `distanceKm` is how far the place is from the nearest point of the route, in a straight line, and `alongKm` how far along the route that point is. Each place is given once, at the point nearest to it.
- `fromKm` leaves out the route before it, for how far the person has come. A place beside that point is then nearest to the point itself. To show more places, raise `limit` rather than `fromKm`.
- A point that is not on the Earth, or a route with none, throws a `RangeError`.
- The call takes longer the more points the route has and the wider `withinKm` is. In Node, 50,000 points take half a second within 5 km and 5 seconds within 100 km, or under a second with `groups: ["overnight"]`. A phone is slower.

### Filters

```ts
const stops = places.near(-33.87, 151.21, {
  radiusKm: 100,
  groups: ["overnight"],
  where: { cost: "free", has: ["toilets"], vehicle: "caravan", roads: "2wd" },
});
```

`where` narrows `near`, `along`, `search`, `countSearch`, `list` and `count`. Every filter given must hold. Many places do not say everything, and a missing fact means not known, never no. So each filter has a rule for a place that does not say:

| Filter | Lets through | A place that does not say |
| --- | --- | --- |
| `cost: "free"` or `"paid"` | `free` takes in payment by donation. | Left out |
| `dogs: "allowed"` or `"not_allowed"` | `allowed` is yes, on a lead, or seasonal when `month` (1 to 12, default this month) is in the place's months. | Left out, as is a seasonal place whose months are not known |
| `has: ["toilets", "showers"]` | Places that say yes to every fact named. | Left out |
| `hasNot: ["crocodiles"]` | Leaves out places that say yes to any fact named. | Kept |
| `vehicle: "tent"`, `"camper_trailer"`, `"caravan"`, `"motorhome"` or `"big_rig"` | Leaves out places that say they do not take it. One that says nothing about a camper trailer, motorhome or big rig is read by what it says about caravans. | Kept |
| `roads: "2wd"` | Leaves out places that say they need an AWD or 4WD and, with `vehicle` other than a tent, those that take only off-road caravans. | Kept |
| `minNights: 2` | Leaves out places whose stay limit is shorter. A limit of 12 to 24 hours is one night. | Kept |
| `nearWater: { kind, withinM }` | Places measured to be that near a `beach` (bays too), `water` (a named river, creek or lake), a `boat_ramp`, or `any` of these or swimming. | Left out |
| `states: ["NSW", "ACT"]` | Places in these states and territories. SQLite backend only: see below. | Left out |
| `ids`, `notIds` | Only, or all but, the places with these ids, such as a person's own list. Pass saved ids through `resolveId` first, so a place that has since been merged is found under its new id. | |
| `confirmedOnly: true` | Leaves out places a traveller added, or another source lists, that nobody has found there yet. | Kept |

- `includeUnknown: ["cost", "dogs", "has"]` names the filters that also let in places that do not say. Show then which of them do not.
- **A place that passes may only not say.** `hasNot`, `vehicle`, `roads` and `minNights` leave out what is known not to fit, no more. Never show a place as suitable or safe because it passed them.
- `cost`, `dogs`, `has`, `hasNot`, `vehicle`, `roads`, `minNights` and `nearWater` narrow places to stay (the `overnight` group) only. Other places, such as dump points, pass them. Pass `groups: ["overnight"]` to leave those out.
- `withinM` may be up to 5000, or 300 for `water`: the release measures no further. It measures bays and lakes only to 300 m and rivers to 200 m, so past that `any` and `beach` find only more beaches and boat ramps.
- With the NDJSON backend, `states` throws an `Error` when the release's `places.ndjson` does not say which state each place is in.
- A filter this package does not know, or a value that makes no sense, throws a `RangeError`.

### Maps and counts

```ts
const options = { groups: ["overnight"], where: { cost: "free" } } as const;
const pins = places.list({ ...options, bounds: { south: -34.2, west: 150.5, north: -33.4, east: 151.4 } });
const { total, unknown, byKind, byFact } = places.count({ ...options, facts: ["toilets", "showers"] });
```

- `list` gives `{ id, name, label, kind, group, location, status, standing, entry, statusSource }` for each place, by id, and reads far less than whole records. `displayName` takes one too. Read the rest with `get(id)` when a person opens the place. Without `bounds` it covers the whole release, and there is no limit.
- Show what a brief place says of itself: `standing: "shown"` is a place nobody has found there yet, `status` may be `reported_closed` or `temporarily_closed`, and `entry` may be `permit` or `private`.
- `bounds` is in degrees. When `west` is more than `east`, the box crosses longitude 180.
- `count` gives `total`, as many as `list`; `unknown`, how many more there would be with every filter in `includeUnknown`; `byKind`, without the kinds that have none; and `byFact`, how many of `total` say yes, say no and do not say.

### Your own places and edits

An app often has places and changes of its own: one a person just added, a correction sent and not in the data yet, a place somebody chose to hide. Give them to `setOwn` and every read answers with them, `count`, `search` and `size` included.

```ts
places.setOwn({
  places: [{ id: "local_1", kind: "free_camp", location: { lat: -35.1, lon: 149.2 }, name: "Creek Flat", facts: { toilets: true } }],
  edits: [
    { id: "ocdb_01J00000000000000000000001", changes: { name: "New name", facts: { showers: true, fee: null } } },
    { id: "ocdb_01J00000000000000000000003", hidden: true },
  ],
  links: { local_2: "ocdb_01J00000000000000000000008" },
});
```

The app keeps this data, and the package holds it in memory and writes none of it to the release. The first read after each `setOwn` lays it, which takes a moment when there are thousands of edits. Pass it as `own` when you open, and call `setOwn` with all of it again whenever it changes: each call replaces what was laid before, and `setOwn({})` takes it all off. When something in it is not right, such as a `lat` of 95, it throws a `RangeError` that names it and changes nothing. A new release is read with the same data over it.

**`places`** are places the release does not have.

- Each needs an `id`, a `kind` and a `location`. The `id` is 1 to 200 letters, digits or signs with no spaces: `local_1` is fine. A kind the package does not know needs a `group` too.
- Any other field of a `Place` may be given. Left out, `status` is `open`, `name` is `null` and `facts` is empty. Give `state`, such as `"NSW"`, for the `states` filter to find it.
- Once the release has a place with that id, or the place `links` leads it to, the release's place is the one read.

**`edits`** change places, the release's or your own, in the order given: of two changes to one field, the later counts.

- `changes` holds fields by their names in the release. `facts`, `fact_sources` and `fact_dates` change only the entries named, and any other field is replaced whole. `null` takes a fact or field off (`name`, `osm` and `rating` become `null`).
- A changed fact, `name`, `location`, `status` or `description` gets the source `feedback` and loses its old date, as the old ones were of the old value. Give `fact_sources` and `fact_dates` in the same edit to say otherwise.
- `hidden: true` leaves the place out of every read, `get` included. A later edit with `hidden: false` brings it back.
- An edit to an id that was merged changes the place it became. Hiding a merged id hides nothing, as that says nothing about the place it became.
- An edit to a place the release does not have is kept, and counts when a later release has it.
- An edit stays over every later release until you take it off. `released(id)` gives the release's own version, so you can tell when it has caught up.

**`links`** lead one id to another: for a place the person added on this phone, from your id to the one it got in Open Camping DB. `get` and `resolveId` follow them, and so do edits. An id the release has always means the release's place.

The feedback half's recent list, what people sent since the last release, can be laid over the same way:

```ts
import { dataVersionTime, type RecentList } from "@opencampingdb/ocdb-js/feedback";
import type { OwnData, Places } from "@opencampingdb/ocdb-js/places";

function ownFromRecent(places: Places, recent: RecentList): OwnData {
  const release = dataVersionTime(places.dataVersion) ?? 0;
  return {
    places: recent.places
      .filter(({ kind, standing }) => kind && standing !== "hidden" && standing !== "withdrawn")
      .map(({ id, kind, location, name, description, fee, contacts, added }) => ({
        id, kind: kind!, location, name, updated: added,
        ...(description ? { description } : {}),
        facts: { ...contacts, ...(fee === undefined ? {} : { fee }) },
      })),
    edits: [
      ...recent.places.filter(({ standing }) => standing === "hidden" || standing === "withdrawn").map(({ id }) => ({ id, hidden: true })),
      ...(recent.changes ?? [])
        .filter(({ in_data_at }) => in_data_at === null || Date.parse(in_data_at) >= release)
        .sort((a, b) => Date.parse(a.accepted) - Date.parse(b.accepted))
        .map(({ place, fact, value, accepted }) => ({ id: place, changes: { facts: { [fact]: value }, fact_dates: { [fact]: value === null ? null : accepted } } })),
    ],
  };
}
```

Fetch the list and work this out again after a new release swaps in, as that one has some of the changes. A place taken down stays on the list for 7 days, for apps whose release still has it: the example hides it. A `kind` newer than the package needs a `group`: leave such a place out, or give one.

### When a new release swaps in

By default a newer release takes the open one's place as soon as it is checked and stored, and `onUpdate` hears `updated`. To choose the moment, for example so a list does not change under a person's finger, open with `holdUpdates: true`:

```ts
const places = await openPlaces({ ...options, holdUpdates: true });

// When the app goes to the background, or the person leaves the map:
if (places.swapIn()) showPlacesAgain();
```

- A check that gets a newer release answers `ready` in place of `updated`, with `waitingVersion` naming it. Every read goes on answering from the open one.
- `swapIn()` swaps it in at once and answers `true`, or `false` when none waits. No check or `onUpdate` follows.
- One newer still takes the place of the one that waits.
- When a read has found the open one damaged, the next check swaps in the release that waits, or the one it downloads, at once and answers `updated`. It answers `ready` when it swapped one in and then found a newer one, which now waits. Whatever it answers, also when it then fails, its `dataVersion` names the release that is open now.
- The next launch opens the newer one, swapped in or not. The first download of all, with nothing to read meanwhile, opens at once.
- While one waits it takes room: a second database on disk (about 150 MB), or with NDJSON a second release in memory.

### Reads through promises

```ts
const pins = await places.async.list({ groups: ["overnight"] });
```

A read of the whole release takes a while on a phone: `list` and `count` with no `bounds`, and the first `search`. `places.async` has the same reads with the same answers, through promises. With `expoSqliteDatabase()`, SQLite then runs off the JavaScript thread. The rows are still made into objects on it at the end, so give `bounds` where you can. Each read answers from the release that was open when it was called, even if an update moves on to another. The NDJSON backend has everything in memory, so its promises only wrap the same work.

### Storage

A storage keeps a few files by name: `read(key)`, `write(key, bytes)` and `remove(key)`. New files are written before the manifest, and the old files go only after it, so a run that stops half way leaves the last good copy.

- `memoryStorage()` from `@opencampingdb/ocdb-js/places`: keeps nothing between runs.
- `nodeFileStorage(directory)` from `@opencampingdb/ocdb-js/places/node`: a folder on disk.
- `expoFileStorage({ directory?, folder? })` from `@opencampingdb/ocdb-js/places/expo`: a folder in the app's document directory, through expo-file-system. The system never clears the document directory, but iOS backs it up; pass `directory: Paths.cache` to keep the data out of backups, at the cost of the system clearing it when space runs low.

Write your own for any other place, such as IndexedDB in a browser. Open one `Places` per storage at a time.

### React Native and Expo, NDJSON

On phones, prefer [SQLite](#sqlite-on-ios-and-android). To read the NDJSON files instead, install expo-file-system (Expo SDK 58) for the Expo storage. It is an optional peer dependency and only `@opencampingdb/ocdb-js/places/expo` loads it.

```sh
npx expo install expo-file-system
```

React Native has no `DecompressionStream`, so pass a `gunzip`. Any function from gzip bytes to bytes works, for example `gunzipSync` from [fflate](https://github.com/101arrowz/fflate):

```ts
import { gunzipSync } from "fflate";
import { openPlaces } from "@opencampingdb/ocdb-js/places";
import { expoFileStorage } from "@opencampingdb/ocdb-js/places/expo";

const places = await openPlaces({ storage: expoFileStorage(), gunzip: gunzipSync });
```

React Native has no `crypto.subtle` either, and checking a full release in plain JavaScript takes seconds under Hermes. Pass a native digest as `sha256`, for example expo-crypto's (`npx expo install expo-crypto`):

```ts
import { CryptoDigestAlgorithm, digest } from "expo-crypto";

const places = await openPlaces({
  storage: expoFileStorage(),
  gunzip: gunzipSync,
  sha256: (bytes) => digest(CryptoDigestAlgorithm.SHA256, bytes),
  onUpdate: (result) => {
    if (result.status === "updated") showPlacesAgain();
  },
});
```

[`examples/expo`](../examples/expo) is a small working app on the SQLite backend: places near you, a place page with the attribution, offline use, and one report through `@opencampingdb/ocdb-js/feedback`.

### SQLite on iOS and Android

Install the Expo modules (Expo SDK 58) and fflate:

```sh
npx expo install expo-sqlite expo-file-system expo-asset
npm install fflate
```

```ts
import { Gunzip } from "fflate";
import { openPlaces } from "@opencampingdb/ocdb-js/places";
import { expoSqliteDatabase } from "@opencampingdb/ocdb-js/places/expo-sqlite";

const places = await openPlaces({
  sqlite: expoSqliteDatabase({
    gunzip: Gunzip,
    bundled: { manifest: require("./assets/ocdb/manifest.json"), database: require("./assets/ocdb/ocdb.db") },
  }),
  onUpdate: (result) => {
    if (result.status === "updated") showPlacesAgain();
  },
});
```

- **Ship a copy.** `bundled` is the release's `manifest.json` and its `ocdb.sqlite.gz` unpacked, as an asset. The first launch copies it into the app's folder and opens it with no network. It ships inside your app, so it is not checked against a SHA-256 (the manifest has one only for the gzipped file), but its `release` row is: a format or layout the package does not read is refused. [`examples/expo/scripts/bundle-release.mjs`](../examples/expo/scripts/bundle-release.mjs) downloads and checks the latest one before a build. Without `bundled`, the first launch downloads the whole database and waits for it.
- **Every later launch** opens the copy in the folder at once and checks for a newer release afterwards, as the NDJSON backend does. A stored database that does not open is tried a second time. When it still does not for a reason that may pass, such as being locked, the bundled copy opens for this launch, but the stored file is kept and stays named, so the next launch tries it again, until an update moves to a release newer than that file. While another copy is open, a manifest that offers nothing newer than the stored file (`database.json` records its release; a pointer from an earlier version that does not holds nothing back) answers `older_release` and is not taken. With no copy open, the manifest's release is downloaded. A stored file that is not a database SQLite can read, or holds no `release` row, is let go at once: the bundled copy is named in its place and the file removed. Tidying never removes the file `database.json` names.
- **Updates.** When the manifest lists a path of changesets from the open release, with sizes that add up to at most 64 MB unpacked, the package downloads and checks each one, copies the open database natively and applies them all to the copy in one transaction on a connection of its own, then checks the whole copy (`PRAGMA quick_check`) and that it holds the manifest's release. Otherwise, or when a changeset is damaged or they do not apply, it downloads the whole database, checks it against the manifest's `bytes` and `sha256`, and unpacks it to a new file. Either way the new file is swapped in only once it checks out: the open database is never written while the app reads it, and stays the last good copy until the new one is named in the folder. So an update needs room for a second copy (about 150 MB) for a moment. A whole database that checks out against the manifest but does not hold its release, or holds one of a format or layout the package does not read, is answered `failed` with `parse` or `format_unsupported`, and is not downloaded again until the manifest changes or an upgrade of the package reads more formats or layouts. A download that stopped short is tried again on the next check.
- **A damaged copy.** When a read finds the database in the folder damaged, it throws, and the next `update()` or launch that checks downloads the whole database again, or the next launch takes the bundled one when it is the same release. The first such launch does not wait for a check to be due. When it cannot replace the copy, later ones check as often as usual. A whole database is checked the same way (`PRAGMA quick_check`) before it replaces a good one.
- **Cookies.** The package asks for none to be kept or sent when it fetches the manifest. expo-file-system has no such setting for downloads: on iOS they use the app's shared cookie store, where GitHub leaves a cookie that lasts a year.
- **Conflicts.** expo-sqlite applies changesets by replacing a row that conflicts rather than stopping, so the package relies on the copy being exactly the release it says, and checks the release afterwards. Treat the database as read only.
- **Native where Expo has it.** Downloads, the SHA-256 check (`File.digest`) and SQLite run natively. Expo has no native gunzip, so `gunzip` (fflate's streaming `Gunzip`) unpacks the database in JavaScript, 256 KB of compressed data at a time between native file reads, so the app keeps running while it works.
- **Layouts.** The package reads database layout 3 (`SUPPORTED_LAYOUT_VERSIONS`), the layout releases use. A release of any other layout, or of a newer `format_version`, is answered `format_unsupported` and the last good copy stays open. `near` reads the `places (lat, lon)` index and finishes with the exact distance.
- **Full-text search.** `search` keeps its words in memory and needs no index in the database. For a full-text search index on the device instead, the data repository's SQLite page has a recipe: [Search on the device](https://github.com/opencampingdb/data/blob/main/docs/connecting/sqlite-and-changesets.md#search-on-the-device).
- `all()` reads and parses every place on its first call, which is slow on a phone. Use `near`, `list` and `get`.
- The folder defaults to `opencampingdb-sqlite` in the document directory, which the system never clears but iOS backs up. Pass `directory: Paths.cache` to keep the database out of backups, at the cost of the system clearing it when space runs low (the next launch then copies the bundled database again). Open one `Places` per folder at a time: opening tidies away files another open left behind.

For another platform or SQLite library, write a `SqliteHost`: a folder of files plus `open`, `applyChangesets`, `copy`, `download`, `check`, `gunzip` and `list`, and `quickCheck` where the library can run a query off the app's own thread. There, give the connection an `allAsync` too, for `places.async`. `gunzip` is given the most bytes the file may unpack to, and throws past it. `src/places/expo-sqlite-host.ts` is one, and `test/places/sqlite-helpers.ts` has one over `node:sqlite`.

### In a browser

GitHub's release download links send no CORS headers, so a web page cannot fetch them directly. Serve the manifest and files from your own server, or through a proxy, and pass `manifestUrl` and `rewriteUrl`.
