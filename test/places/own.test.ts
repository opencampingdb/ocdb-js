import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { afterAll, describe, it } from "vitest";
import { dataVersionTime, type RecentList } from "../../src/feedback/index.js";
import { openPlaces, type ListOptions, type OwnData, type Place, type Places } from "../../src/places/index.js";
import { MANIFEST_URL, dataVersion, fakeServer, makeRelease } from "./helpers.js";
import { makeSqliteRelease, nodeSqliteHost, publish, removeTemporaryFolders, temporaryFolder } from "./sqlite-helpers.js";

afterAll(removeTemporaryFolders);

type Raw = Record<string, unknown>;
interface Want {
  list: string[];
  closed: string[];
  near: string[];
  along: string[];
  search: string[];
  free: string[];
  victoria: string[];
  count: number[];
  countSearch: number[];
  size: number;
  /** For each id asked for, the id it has now and its record, less `updated` for an own place. */
  got: Record<string, { id: string | null; record: Raw | null; released: string | null }>;
}
// The same file is in the Swift and Kotlin packages.
const fixture = JSON.parse(readFileSync(new URL("./fixtures/own.json", import.meta.url), "utf8")) as {
  places: Raw[];
  merged: Raw[];
  cases: Array<{ name: string; own: OwnData; want: Want }>;
  bad: OwnData[];
};
const { cases, bad } = fixture;

async function openBoth(places: Raw[], merged: Raw[], own?: OwnData): Promise<Array<[string, Places]>> {
  const server = fakeServer();
  server.publish(makeRelease({ places, merged }));
  const sqlServer = fakeServer();
  publish(sqlServer, makeSqliteRelease({ places, merged }));
  return [
    ["NDJSON", await openPlaces({ fetch: server.fetch, manifestUrl: MANIFEST_URL, own })],
    ["SQLite", await openPlaces({ fetch: sqlServer.fetch, manifestUrl: MANIFEST_URL, own, sqlite: nodeSqliteHost(temporaryFolder(), sqlServer.fetch) })],
  ];
}

const route = [{ lat: -35.5, lon: 149 }, { lat: -34.9, lon: 149 }];
const ids = (found: Array<{ place: Place }>) => found.map(({ place }) => place.id);

function answers(places: Places, asked: string[]): Want {
  const { total, unknown, byFact } = places.count({ groups: ["overnight"], where: { has: ["toilets"] }, facts: ["toilets", "showers"] });
  const { total: found, hidden } = places.countSearch("wattle", { where: { cost: "free" } });
  return {
    list: places.list().map(({ id }) => id),
    closed: places.list({ includeClosed: true }).map(({ id }) => id),
    near: ids(places.near(-35, 149, { radiusKm: 100 })),
    along: ids(places.along(route, { withinKm: 10 })),
    search: ids(places.search("wattle")),
    free: places.list({ groups: ["overnight"], where: { cost: "free" } }).map(({ id }) => id),
    victoria: places.list({ where: { states: ["VIC", "QLD"] } }).map(({ id }) => id),
    count: [total, unknown, byFact.toilets!.yes, byFact.showers!.unknown],
    countSearch: [found, hidden],
    size: places.size,
    got: Object.fromEntries(
      asked.map((id) => {
        const place = places.get(id);
        const { updated, ...rest } = (place ?? {}) as Raw;
        if (place) assert.match(String(updated), /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
        return [id, { id: places.resolveId(id) ?? null, record: place ? JSON.parse(JSON.stringify(rest)) : null, released: places.released(id)?.id ?? null }];
      }),
    ),
  };
}

describe("own data", () => {
  for (const { name, own, want } of cases) {
    it(`answers with ${name}`, async () => {
      for (const [backend, places] of await openBoth(fixture.places, fixture.merged)) {
        const before = answers(places, []);
        places.setOwn(own);
        assert.deepEqual(answers(places, Object.keys(want.got)), want, backend);
        // Through promises too, and as a release that holds the same places answers.
        const all = JSON.parse(JSON.stringify(places.all())) as Raw[];
        assert.equal(all.length, places.size);
        const states = new Map(fixture.places.map(({ id, state }) => [id, state]));
        const [[, same]] = (await openBoth(all.map((place) => ({ state: states.get(place.id), ...place })), [])) as [[string, Places]];
        const options: ListOptions[] = [{}, { includeClosed: true }, { bounds: { south: -35.15, west: 148, north: -34, east: 150 } }, { where: { has: ["toilets"], includeUnknown: ["has"] } }, { where: { notIds: ["ocdb_1", "local_1"] } }];
        for (const one of options) {
          assert.deepEqual(await places.async.list(one), same.list(one), backend);
          assert.deepEqual(await places.async.count({ ...one, facts: ["toilets"] }), same.count({ ...one, facts: ["toilets"] }), backend);
          assert.deepEqual(ids(await places.async.near(-35, 149, { ...one, limit: 2 })), ids(same.near(-35, 149, { ...one, limit: 2 })), backend);
          assert.deepEqual(ids(await places.async.along(route, { ...one, limit: 2 })), ids(same.along(route, { ...one, limit: 2 })), backend);
          assert.deepEqual(ids(await places.async.search("wattle", { ...one, limit: 2 })), ids(same.search("wattle", { ...one, limit: 2 })), backend);
          assert.deepEqual(await places.async.countSearch("wattle", one), same.countSearch("wattle", one), backend);
        }
        for (const id of Object.keys(want.got)) {
          assert.deepEqual(await places.async.get(id), places.get(id), backend);
          assert.deepEqual(await places.async.released(id), places.released(id), backend);
        }
        places.setOwn({});
        assert.deepEqual(answers(places, []), before, backend);
      }
    });
  }

  it("refuses what is not right, and keeps what was laid before", async () => {
    for (const [, places] of await openBoth(fixture.places, fixture.merged, { edits: [{ id: "ocdb_1", hidden: true }] })) {
      for (const own of bad) assert.throws(() => places.setOwn(own), /^RangeError: setOwn: (places|edits)\[0\]/, JSON.stringify(own));
      const wrong: unknown[] = [null, [], { place: [] }, { places: {} }, { places: [null] }, { places: new Array(1) }, { edits: new Array(1) }, { edits: [{ id: "a", name: "b" }] }, { edits: [{ id: "a", hidden: 1 }] }, { edits: [{ id: "a", changes: [] }] }, { links: { a: 1 } }, { links: [] }, { links: new Map([["a", "ocdb_1"]]) }, { edits: [{ id: "a", changes: { facts: { fee: NaN } } }] }, { edits: [{ id: "a", changes: { facts: { fee: 1n } } }] }];
      for (const [i, own] of wrong.entries()) assert.throws(() => places.setOwn(own as OwnData), /^RangeError: setOwn: /, `wrong[${i}]`);
      assert.equal(places.get("ocdb_1"), undefined);
    }
    await assert.rejects(openPlaces({ own: bad[0] }), /^RangeError: setOwn: places\[0\]/);
  });

  it("takes values as deep as the limit", async () => {
    for (const [, places] of await openBoth(fixture.places, fixture.merged)) {
      const tags: unknown = JSON.parse("[".repeat(63) + "]".repeat(63));
      places.setOwn({ edits: [{ id: "ocdb_1", changes: { facts: { tags } } }] });
      assert.deepEqual((places.get("ocdb_1")?.facts as Record<string, unknown>).tags, tags);
    }
  });

  it("keeps a copy, and gives a field named __proto__ no meaning", async () => {
    for (const [, places] of await openBoth(fixture.places, fixture.merged)) {
      const facts: Record<string, unknown> = JSON.parse('{"__proto__": {"toilets": true}, "showers": true}');
      const own = { places: [{ id: "local_1", kind: "free_camp", location: { lat: -35, lon: 149 }, facts }] };
      places.setOwn(own);
      own.places[0]!.id = "local_2";
      facts.showers = false;
      assert.equal(places.get("local_1")?.facts.showers, true);
      assert.equal(places.get("local_1")?.facts.toilets, undefined);
    }
  });

  it("counts a kind named like a member of every object", async () => {
    for (const [, places] of await openBoth(fixture.places, fixture.merged)) {
      const own = (id: string, kind: string) => ({ id, kind, group: "overnight" as const, location: { lat: -35, lon: 149 } });
      places.setOwn({ places: [own("a", "constructor"), own("b", "__proto__")] });
      assert.deepEqual(Object.entries(places.count({ groups: ["overnight"], where: { ids: ["a", "b"] } }).byKind).sort(), [["__proto__", 1], ["constructor", 1]]);
    }
  });

  it("answers a read through promises with what was laid when it was called", async () => {
    const [, [, places]] = (await openBoth(fixture.places, fixture.merged)) as [unknown, [string, Places]];
    const hide = (id: string) => ({ edits: [{ id, hidden: true }] });
    places.setOwn(hide("ocdb_1"));
    const reads = [places.async.list(), places.async.search("wattle"), places.async.get("ocdb_1")] as const;
    places.setOwn(hide("ocdb_3"));
    assert.deepEqual((await reads[0]).map(({ id }) => id), ["ocdb_3", "ocdb_4"]);
    assert.deepEqual(ids(await reads[1]), ["ocdb_3", "ocdb_4"]);
    assert.equal(await reads[2], undefined);
    assert.deepEqual(places.list().map(({ id }) => id), ["ocdb_1", "ocdb_4"]);
  });

  it("lays the same data over each release swapped in, and lets go of a place the release has taken in", async () => {
    const taken = { ...fixture.places[0]!, id: "ocdb_7", name: "Taken in" };
    const own: OwnData = { places: [{ id: "ocdb_7", kind: "free_camp", location: { lat: -35, lon: 149 }, name: "Mine" }], edits: [{ id: "ocdb_7", changes: { facts: { showers: true } } }] };
    const second = { n: 2, places: [...fixture.places, taken], merged: fixture.merged };
    const server = fakeServer();
    server.publish(makeRelease(fixture));
    const sqlServer = fakeServer();
    publish(sqlServer, makeSqliteRelease(fixture));
    const ndjson = await openPlaces({ fetch: server.fetch, manifestUrl: MANIFEST_URL, own });
    const sqlite = await openPlaces({ fetch: sqlServer.fetch, manifestUrl: MANIFEST_URL, own, sqlite: nodeSqliteHost(temporaryFolder(), sqlServer.fetch) });
    server.publish(makeRelease(second));
    publish(sqlServer, makeSqliteRelease(second));
    for (const places of [ndjson, sqlite]) {
      assert.equal(places.get("ocdb_7")?.name, "Mine");
      assert.equal((await places.update()).status, "updated");
      assert.equal(places.get("ocdb_7")?.name, "Taken in");
      assert.equal(places.get("ocdb_7")?.facts.showers, true);
      assert.equal(places.released("ocdb_7")?.facts.showers, undefined);
      assert.equal(places.dataVersion, dataVersion(2));
    }
  });

  it("lays the feedback half's recent list, as docs/places.md shows", async () => {
    // The example in the docs, but for its types.
    const code = /function ownFromRecent[\s\S]*?\n}\n/.exec(readFileSync(new URL("../../docs/places.md", import.meta.url), "utf8"))![0];
    const ownFromRecent = new Function("dataVersionTime", `${stripTypeScriptTypes(code)}; return ownFromRecent`)(dataVersionTime) as (places: Places, recent: RecentList) => OwnData;
    const place = (id: string, standing: RecentList["places"][number]["standing"], extra = {}) => ({ id, location: { lat: -35, lon: 149 }, kind: "free_camp", name: null, standing, added: "2026-12-01T01:00:00Z", contributor: "x", ...extra });
    const recent: RecentList = {
      places: [place("ocdb_7", "shown", { fee: false, contacts: { phone: "+61 2 0000 0000" }, description: "Shady" }), place("ocdb_3", "hidden"), place("ocdb_9", "shown", { kind: null })],
      changes: [
        { place: "ocdb_1", fact: "toilets", value: false, accepted: "2026-12-01T03:00:00Z", in_data_at: null },
        { place: "ocdb_1", fact: "fee", value: null, accepted: "2026-12-01T02:00:00Z", in_data_at: null },
        { place: "ocdb_4", fact: "fee", value: false, accepted: "2026-11-01T02:00:00Z", in_data_at: "2026-11-02T00:00:00Z" },
      ],
    };
    for (const [, places] of await openBoth(fixture.places, fixture.merged)) {
      places.setOwn(ownFromRecent(places, recent));
      assert.deepEqual(places.list({ groups: ["overnight"], where: { cost: "free" } }).map(({ id }) => id), ["ocdb_7"]);
      assert.equal(places.get("ocdb_7")?.facts.phone, "+61 2 0000 0000");
      assert.deepEqual([places.get("ocdb_1")?.facts, places.get("ocdb_1")?.fact_dates], [{ toilets: false }, { toilets: "2026-12-01T03:00:00Z" }]);
      assert.equal(places.get("ocdb_4")?.facts.fee, true);
      assert.equal(places.get("ocdb_3"), undefined);
      assert.equal(places.size, 4);
    }
  });
});
