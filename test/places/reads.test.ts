import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, it } from "vitest";
import { openPlaces, type ListOptions, type Places, type SqliteConnection, type Where } from "../../src/places/index.js";
import { MANIFEST_URL, fakeServer, fixturePlaces, makeRelease } from "./helpers.js";
import { makeSqliteRelease, nodeSqliteHost, publish, removeTemporaryFolders, temporaryFolder } from "./sqlite-helpers.js";

afterAll(removeTemporaryFolders);

type Raw = Record<string, unknown> & { id: string };
const { places: sparse, cases } = JSON.parse(readFileSync(new URL("./fixtures/where.json", import.meta.url), "utf8")) as {
  places: Raw[];
  cases: Array<{ name: string; where: Where; ids: string[] }>;
};

/** The places of the shared cases as whole records, a kilometre apart to the north, every other one called Wattle. */
const whole = (): Raw[] =>
  sparse.map((place, i) => ({
    ...fixturePlaces()[0]!,
    kind: place.group === "overnight" ? (i % 3 ? "campground" : "free_camp") : "dump_point",
    name: i % 2 ? `Wattle ${i}` : null,
    label: { text: "Campground by Black Bobs Creek", from: "nearest_waterway" },
    location: { lat: -35 + i / 111, lon: 149 },
    status: "open",
    state: i % 2 ? "NSW" : "QLD",
    fact_sources: { status: "osm" },
    ...place,
  }));

async function openBoth(places: Raw[], beforeAsync?: () => Promise<void>) {
  const server = fakeServer();
  server.publish(makeRelease({ places }));
  const sqlServer = fakeServer();
  const release = publish(sqlServer, makeSqliteRelease({ places }));
  const host = nodeSqliteHost(temporaryFolder(), sqlServer.fetch, beforeAsync ? { beforeAsync } : {});
  return {
    ndjson: await openPlaces({ fetch: server.fetch, manifestUrl: MANIFEST_URL }),
    sqlite: await openPlaces({ fetch: sqlServer.fetch, manifestUrl: MANIFEST_URL, sqlite: host }),
    server: sqlServer,
    release,
  };
}

const ids = (found: Array<{ place: { id: string } }>) => found.map(({ place }) => place.id);
const route = [{ lat: -35.1, lon: 149 }, { lat: -34, lon: 149 }];

describe("filtered reads", () => {
  let both: Array<[string, Places]>;
  const order = sparse.map(({ id }) => id);
  beforeAll(async () => {
    const { ndjson, sqlite } = await openBoth(whole());
    both = [["NDJSON", ndjson], ["SQLite", sqlite]];
  });

  for (const { name, where, ids: want } of cases) {
    it(`gives the same places from every call: ${name}`, () => {
      const sorted = [...want].sort();
      const inOrder = order.filter((id) => want.includes(id));
      for (const [backend, places] of both) {
        assert.deepEqual(places.list({ where }).map(({ id }) => id), sorted, `${backend} list`);
        assert.equal(places.count({ where }).total, want.length, `${backend} count`);
        assert.deepEqual(ids(places.near(-35, 149, { where, radiusKm: 500, limit: 1000 })), inOrder, `${backend} near`);
        assert.deepEqual(ids(places.near(-35, 149, { where, radiusKm: 500, limit: 3 })), inOrder.slice(0, 3), `${backend} near, 3`);
        assert.deepEqual(ids(places.along(route, { where, limit: 1000 })), inOrder, `${backend} along`);
        const named = want.filter((id) => order.indexOf(id) % 2);
        assert.deepEqual(ids(places.search("wattle", { where, limit: 1000 })).sort(), named.sort(), `${backend} search`);
        assert.deepEqual(places.countSearch("wattle", { where }), { total: named.length, hidden: Math.floor(order.length / 2) - named.length }, `${backend} countSearch`);
      }
    });
  }

  it("answers as the NDJSON backend does, at once and through promises", async () => {
    const [[, ndjson], [, sqlite]] = both as [[string, Places], [string, Places]];
    const bounds = { south: -34.9, west: 148, north: -34.7, east: 150 };
    const options: ListOptions[] = [{}, { bounds }, { kinds: ["dump_point"] }, { groups: ["overnight"], where: { cost: "free", states: ["NSW"] } }, { kinds: [] }, { where: { ids: [] } }];
    for (const one of options) {
      const facts = ["toilets", "showers"] as const;
      const want = {
        list: ndjson.list(one),
        count: ndjson.count({ ...one, facts }),
        near: ndjson.near(-34.8, 149, one),
        along: ndjson.along(route, one),
        search: ndjson.search("wat", one),
        countSearch: ndjson.countSearch("wat", one),
        get: ndjson.get(order[1]!),
      };
      assert.equal(want.list.length, want.count.total);
      for (const places of [ndjson, sqlite]) {
        assert.deepEqual(
          { list: places.list(one), count: places.count({ ...one, facts }), near: places.near(-34.8, 149, one), along: places.along(route, one), search: places.search("wat", one), countSearch: places.countSearch("wat", one), get: places.get(order[1]!) },
          want,
        );
        const { async } = places;
        assert.deepEqual(
          { list: await async.list(one), count: await async.count({ ...one, facts }), near: await async.near(-34.8, 149, one), along: await async.along(route, one), search: await async.search("wat", one), countSearch: await async.countSearch("wat", one), get: await async.get(order[1]!) },
          want,
        );
      }
    }
  });

  it("refuses options that make no sense, from every call", async () => {
    for (const [, places] of both) {
      const bad = { where: { cost: "cheap" } as unknown as Where };
      assert.throws(() => places.near(0, 0, bad), /^RangeError: near: where\.cost/);
      assert.throws(() => places.along(route, bad), /^RangeError: along: where\.cost/);
      assert.throws(() => places.search("a", bad), /^RangeError: search: where\.cost/);
      assert.throws(() => places.countSearch("a", bad), /^RangeError: countSearch: where\.cost/);
      assert.throws(() => places.list(bad), /^RangeError: list: where\.cost/);
      assert.throws(() => places.count(bad), /^RangeError: count: where\.cost/);
      assert.throws(() => places.count({ facts: ["toilets') --" as "toilets"] }), /^RangeError: count: facts/);
      for (const bounds of [{ south: 1, west: 0, north: 0, east: 1 }, { south: 0, west: 0, north: 1, east: 181 }, { south: Number.NaN, west: 0, north: 1, east: 1 }]) {
        assert.throws(() => places.list({ bounds }), /^RangeError: list: bounds/);
      }
      await assert.rejects(places.async.list(bad), /^RangeError: list: where\.cost/);
    }
  });
});

describe("list, count and countSearch", () => {
  const camp = fixturePlaces()[0]! as Raw;
  const at = (id: string, lat: number, lon: number, rest: Record<string, unknown> = {}): Raw => ({ ...camp, id, name: `Wattle ${id}`, facts: {}, location: { lat, lon }, ...rest });
  const some = [
    at("d", 0, 179, { status: "closed" }),
    at("a", 0, 179, { facts: { toilets: true, fee: false, entry: "permit" }, standing: "shown", fact_sources: { status: "rule" } }),
    at("c", 0, -179, { facts: { toilets: false } }),
    at("b", 0, 0, { name: null, label: { text: "Campground by Black Bobs Creek", from: "nearest_waterway" } }),
  ];

  it("gives what a map shows, by id, without the closed places", async () => {
    const { ndjson, sqlite } = await openBoth(some);
    for (const places of [ndjson, sqlite]) {
      const list = places.list();
      const { kind, group } = camp;
      assert.deepEqual(list, [
        { id: "a", name: "Wattle a", kind, group, location: { lat: 0, lon: 179 }, status: "open", standing: "shown", entry: "permit", statusSource: "rule" },
        { id: "b", name: null, label: { text: "Campground by Black Bobs Creek", from: "nearest_waterway" }, kind, group, location: { lat: 0, lon: 0 }, status: "open" },
        { id: "c", name: "Wattle c", kind, group, location: { lat: 0, lon: -179 }, status: "open" },
      ]);
      assert.deepEqual(places.displayName(list[1]!), { text: "Campground by Black Bobs Creek", from: "label" });
      assert.deepEqual(places.list({ includeClosed: true }).map(({ id }) => id), ["a", "b", "c", "d"]);
    }
  });

  it("takes a box across longitude 180", async () => {
    const { ndjson, sqlite } = await openBoth(some);
    const bounds = { south: -1, west: 178, north: 1, east: -178 };
    for (const places of [ndjson, sqlite]) {
      assert.deepEqual(places.list({ bounds }).map(({ id }) => id), ["a", "c"]);
      assert.deepEqual(ids(places.search("wattle", { bounds })), ["a", "c"]);
    }
  });

  it("counts answers, kinds and the places that only do not say", async () => {
    const { ndjson, sqlite } = await openBoth(some);
    for (const places of [ndjson, sqlite]) {
      assert.deepEqual(places.count({ facts: ["toilets"] }), { total: 3, unknown: 0, byKind: { [camp.kind as string]: 3 }, byFact: { toilets: { yes: 1, no: 1, unknown: 1 } } });
      assert.deepEqual(places.count({ where: { cost: "free" } }), { total: 1, unknown: 2, byKind: { [camp.kind as string]: 1 }, byFact: {} });
      assert.equal(places.count({ where: { cost: "free", includeUnknown: ["cost"] } }).total, 3);
    }
  });

  it("counts what kinds, groups and filters hide from a search, but not closed places or those outside the box", async () => {
    const { ndjson, sqlite } = await openBoth(some);
    for (const places of [ndjson, sqlite]) {
      assert.deepEqual(places.countSearch("wattle", { where: { cost: "free" } }), { total: 1, hidden: 1 });
      assert.deepEqual(places.countSearch("wattle", { kinds: ["dump_point"] }), { total: 0, hidden: 2 });
      assert.deepEqual(places.countSearch("wattle", { where: { cost: "free" }, bounds: { south: -1, west: -180, north: 1, east: -170 } }), { total: 0, hidden: 1 });
      assert.deepEqual(places.countSearch("", {}), { total: 0, hidden: 0 });
    }
  });

  it("says when the NDJSON files do not hold what states needs", async () => {
    const { ndjson, sqlite } = await openBoth(some);
    assert.throws(() => ndjson.list({ where: { states: ["NSW"] } }), /list: this release's places\.ndjson does not give each place's state/);
    assert.deepEqual(sqlite.list({ where: { states: ["NSW"] } }), []);
  });

  it("does not stop at a record that is not JSON, and refuses a list that holds no text", async () => {
    const server = fakeServer();
    const release = makeSqliteRelease({ places: some });
    const db = new DatabaseSync(release.databasePath);
    db.exec("UPDATE places SET record = '{bad' WHERE id = 'c'");
    db.close();
    const bundled = { ...release, manifest: release.manifest };
    const places = await openPlaces({ fetch: server.fetch, manifestUrl: MANIFEST_URL, update: false, sqlite: nodeSqliteHost(temporaryFolder(), server.fetch, { bundled }) });
    const where: Where = { cost: "free", includeUnknown: ["cost"] };
    assert.deepEqual(places.list({ where }).map(({ id }) => id), ["a", "b"]);
    assert.deepEqual(places.list().map(({ id }) => id), ["a", "b", "c"]);
    assert.equal(places.count({ where, facts: ["toilets"] }).total, 2);
    assert.deepEqual(places.count({ facts: ["toilets"] }).byFact, { toilets: { yes: 1, no: 0, unknown: 2 } });
    assert.deepEqual(ids(places.near(0, 179, { where })), ["a"]);
    for (const list of [[null], [undefined], "a"]) assert.throws(() => places.list({ where: { notIds: list as unknown as string[] } }), /^RangeError: list: where\.notIds/);
  });

  it("finds a few places among many, past the first ones it reads", async () => {
    const many = Array.from({ length: 2500 }, (_, i) => at(`p${String(i).padStart(5, "0")}`, i / 1000, 0, i % 900 === 899 ? { facts: { fee: true } } : {}));
    const { ndjson, sqlite } = await openBoth(many);
    for (const places of [ndjson, sqlite]) {
      assert.deepEqual(ids(places.near(0, 0, { radiusKm: 1000, limit: 2, where: { cost: "paid" } })), ["p00899", "p01799"]);
      assert.deepEqual(ids(places.near(0, 0, { radiusKm: 1000, limit: 9, where: { cost: "paid" } })), ["p00899", "p01799"]);
      assert.equal(places.near(0, 0, { radiusKm: 1000, limit: 5000 }).length, 2500);
    }
  });
});

describe("reads through promises", () => {
  it("hold the release open until they are done, though an update moves on", async () => {
    let go = () => {};
    const gate = new Promise<void>((resolve) => (go = resolve));
    const { sqlite, server } = await openBoth(whole(), () => gate);
    const reading = Promise.all([sqlite.async.list(), sqlite.async.search("wattle"), sqlite.async.count({ where: { cost: "free" } })]);
    publish(server, makeSqliteRelease({ n: 2, places: whole().slice(0, 1) }));
    let updated = false;
    const updating = sqlite.update().then((result) => ((updated = true), result));
    while (sqlite.size !== 1) await new Promise((resolve) => setTimeout(resolve, 1));
    // Long enough for the update to reach the close, were it not to wait.
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.equal(updated, false);
    go();
    const [list, found, counts] = await reading;
    assert.deepEqual([list.length, found.length, counts.total + counts.unknown], [sparse.length, 20, 54]);
    assert.equal((await updating).status, "updated");
    assert.equal((await sqlite.async.list()).length, 1);
  });

  it("take the options as they were when called, and refuse bad ones without reading anything", async () => {
    let queries = 0;
    const { sqlite } = await openBoth(whole(), async () => void queries++);
    assert.deepEqual(await sqlite.async.search("wattle", { limit: 0 }), []);
    await assert.rejects(sqlite.async.search("wattle", { where: { month: 13 } }), RangeError);
    assert.equal(queries, 0);
    const options = { where: { cost: "free" } as Where, kinds: ["dump_point" as const] };
    const [found, counted] = [sqlite.async.search("wattle", options), sqlite.async.countSearch("wattle", options)];
    options.where = {};
    options.kinds.pop();
    assert.deepEqual([await found, await counted], [sqlite.search("wattle", { where: { cost: "free" }, kinds: ["dump_point"] }), sqlite.countSearch("wattle", { where: { cost: "free" }, kinds: ["dump_point"] })]);
  });

  it("read the words of a release once for searches made together", async () => {
    let queries = 0;
    const { sqlite } = await openBoth(whole(), async () => void queries++);
    await Promise.all([sqlite.async.search("wattle"), sqlite.async.search("wattle"), sqlite.async.countSearch("wattle")]);
    // Two for the words (a page and the empty one after it), one for each search and two for the count.
    assert.equal(queries, 6);
  });

  it("read at once where the host has no other way", async () => {
    const server = fakeServer();
    publish(server, makeSqliteRelease({ places: whole() }));
    const host = nodeSqliteHost(temporaryFolder(), server.fetch);
    const open = host.open;
    host.open = async (file) => {
      const { all, close }: SqliteConnection = await open(file);
      return { all, close };
    };
    const places = await openPlaces({ fetch: server.fetch, manifestUrl: MANIFEST_URL, sqlite: host });
    assert.deepEqual(await places.async.list(), places.list());
  });
});
