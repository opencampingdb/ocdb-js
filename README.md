# Open Camping DB for JavaScript

`@opencampingdb/ocdb-js` is the [Open Camping DB](https://github.com/opencampingdb/data) SDK for JavaScript, TypeScript and React Native. One package does both jobs an app has:

| Import | What it does | Runs in | Calls |
| --- | --- | --- | --- |
| `@opencampingdb/ocdb-js/places` | Read places to stay, dump points, water and more: near a point, by name, along a route, offline | Node, browsers, React Native | [Reading places](docs/places.md) |
| `@opencampingdb/ocdb-js/feedback` | Send reports, reviews, checks and photos about them | Node, browsers, React Native | [Sending feedback](docs/feedback.md) |

Import only the half you use: neither loads the other. TypeScript types are included, and there are no runtime dependencies.

**Using `@opencampingdb/places` or `@opencampingdb/feedback`?** This package replaces both, with the same calls. See [Moving from the two packages](docs/moving.md).

## Install

```sh
npm install @opencampingdb/ocdb-js
```

There is no import from `@opencampingdb/ocdb-js` itself: always name the half you want. In Expo and React Native, reading also needs a few modules your app installs: see [SQLite on iOS and Android](docs/places.md#sqlite-on-ios-and-android).

## Read places

```ts
import { openPlaces } from "@opencampingdb/ocdb-js/places";
import { nodeFileStorage } from "@opencampingdb/ocdb-js/places/node";

const places = await openPlaces({ storage: nodeFileStorage("./ocdb") });
for (const { place, distanceKm } of places.near(-33.87, 151.21, { radiusKm: 30, groups: ["overnight"], limit: 5 })) {
  console.log(places.displayName(place).text, `${distanceKm.toFixed(1)} km`);
}
console.log(places.attribution);
```

This example is for Node. On a phone, open the SQLite database instead: [SQLite on iOS and Android](docs/places.md#sqlite-on-ios-and-android). In a web page, serve the files yourself: [In a browser](docs/places.md#in-a-browser).

## Send feedback

```ts
import AsyncStorage from "@react-native-async-storage/async-storage";
import { createFeedbackClient } from "@opencampingdb/ocdb-js/feedback";

const feedback = createFeedbackClient({
  endpoint: "https://ocdb-feedback-intake.scrytch.workers.dev",
  appKey: "ocdb-test-0000000000000000", // the public test key: nothing sent with it is kept
  appVersion: "1.0.0",
  storage: AsyncStorage,
});

// After the traveller agreed to CONSENT_TEXT:
await feedback.report({ place: "ocdb_01JBXK3M8Q4R5S6T7V8W9X0YZA", report: { kind: "fact", fact: "power", value: true }, consent: true });
```

Ask for your app's own key with the **App key** form in [feedback-engine](https://github.com/opencampingdb/feedback-engine/issues/new/choose).

## Show the attribution

Every screen that shows Open Camping DB data must show this line, where people can see it without looking for it:

```
© OpenStreetMap contributors, Open Camping DB. Addresses: G-NAF and suburb boundaries © Geoscape Australia
```

`places.attribution` gives the line of the release that is open, and both halves export the current one as `ATTRIBUTION`. See [Attribution](docs/places.md#attribution), which also says when a phone app may show a shorter line.

## Example

[`examples/expo`](examples/expo) is a small Expo app that lists the places near you, works offline from its first launch, and can send a check.

## Other platforms

| Platform | SDK |
| --- | --- |
| iPhone, iPad and Mac | [ocdb-swift](https://github.com/opencampingdb/ocdb-swift#readme), in beta |
| Android (Kotlin) | [ocdb-kotlin](https://github.com/opencampingdb/ocdb-kotlin#readme), in beta |
| Anything else | The [release files](https://github.com/opencampingdb/data/blob/main/CONNECTING.md), read directly |

## Reporting problems

Open an issue [here](https://github.com/opencampingdb/ocdb-js/issues) for a problem with this package, and in [opencampingdb/data](https://github.com/opencampingdb/data/issues) for a problem with the data, such as a damaged release. To report a security problem, follow [feedback-engine's security policy](https://github.com/opencampingdb/feedback-engine/blob/main/SECURITY.md).

## Licence

The package is under the [Apache License 2.0](LICENSE). The data it reads is under the ODbL 1.0, with contents under the DbCL 1.0: see [what the licence asks of an app](https://github.com/opencampingdb/data/blob/main/docs/connecting/licence.md).
