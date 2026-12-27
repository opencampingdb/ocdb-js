import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { afterAll, describe, it } from "vitest";
import { openPlaces, type OpenOptions, type Places } from "../../src/places/index.js";
import { nodeFileStorage } from "../../src/places/node.js";
import { MANIFEST_URL, dataVersion, fakeServer, fixturePlaces, makeRelease } from "./helpers.js";
import { makeSqliteRelease, nodeSqliteHost, publish, removeTemporaryFolders, temporaryFolder } from "./sqlite-helpers.js";

afterAll(removeTemporaryFolders);

/** Release n has n places more than release 1 less one. */
const placesOf = (n: number) => [...fixturePlaces(), ...Array.from({ length: n - 1 }, (_, i) => ({ ...fixturePlaces()[0]!, id: `ocdb_extra${i}` }))];
const SIZE = fixturePlaces().length;

interface Backend {
  name: string;
  server: ReturnType<typeof fakeServer>;
  release(n: number): void;
  open(options?: OpenOptions): Promise<Places>;
  full: boolean;
}

function backends(): Backend[] {
  const ndjson = fakeServer();
  const [folder, sqlFolder] = [temporaryFolder(), temporaryFolder()];
  const storage = nodeFileStorage(folder);
  const write = storage.write.bind(storage);
  const sql = fakeServer();
  const shared = { manifestUrl: MANIFEST_URL, holdUpdates: true, update: false };
  const first: Backend = {
    name: "NDJSON",
    server: ndjson,
    release: (n) => void ndjson.publish(makeRelease({ n, places: placesOf(n) })),
    open: (options) => openPlaces({ ...shared, fetch: ndjson.fetch, storage, ...options }),
    full: false,
  };
  storage.write = async (...args) => {
    if (first.full) throw new Error("disk full");
    await write(...args);
  };
  const second: Backend = {
    name: "SQLite",
    server: sql,
    release: (n) => void publish(sql, makeSqliteRelease({ n, places: placesOf(n) })),
    open: (options) => openPlaces({ ...shared, fetch: sql.fetch, sqlite: nodeSqliteHost(sqlFolder, sql.fetch, { failPointer: () => second.full }), ...options }),
    full: false,
  };
  return [first, second];
}

describe("holdUpdates", () => {
  for (const at of [0, 1]) {
    const { name } = backends()[at]!;
    it(`keeps a new release waiting until swapIn, with ${name}`, async () => {
      const one = backends()[at]!;
      one.release(1);
      const heard: string[] = [];
      const places = await one.open({ onUpdate: ({ status }) => void heard.push(status) });
      // With no copy to read meanwhile, the first opens at once.
      assert.equal(places.dataVersion, dataVersion(1));
      assert.equal(places.waitingVersion, null);
      assert.equal(places.swapIn(), false);
      assert.deepEqual(await places.update(), { status: "up_to_date", dataVersion: dataVersion(1) });

      one.release(2);
      const ready = { status: "ready", dataVersion: dataVersion(1), waitingVersion: dataVersion(2) };
      assert.deepEqual(await places.update(), { ...ready, stored: true });
      assert.deepEqual([places.size, places.dataVersion, places.waitingVersion], [SIZE, dataVersion(1), dataVersion(2)]);
      one.server.requests.length = 0;
      assert.deepEqual(await places.update(), ready);
      assert.deepEqual(places.lastUpdate, ready);
      assert.deepEqual(one.server.requests, [MANIFEST_URL]);
      assert.deepEqual(heard, ["up_to_date", "ready", "ready"]);

      const reading = places.async.list();
      assert.equal(places.swapIn(), true);
      assert.deepEqual([places.size, places.dataVersion, places.waitingVersion, places.info.source], [SIZE + 1, dataVersion(2), null, "download"]);
      assert.equal((await reading).length, (await places.async.list()).length - 1);
      assert.equal(places.swapIn(), false);
      assert.deepEqual(await places.update(), { status: "up_to_date", dataVersion: dataVersion(2) });
    });

    it(`puts a newer release in the place of the one that waits, with ${name}`, async () => {
      const one = backends()[at]!;
      one.release(1);
      const places = await one.open();
      for (const n of [2, 3]) {
        one.release(n);
        assert.equal((await places.update()).waitingVersion, dataVersion(n));
        assert.equal(places.size, SIZE);
      }
      // One older than the one that waits is not taken, though newer than the one open.
      one.release(2);
      assert.deepEqual(await places.update(), { status: "older_release", dataVersion: dataVersion(1), waitingVersion: dataVersion(3) });
      one.server.setOffline(true);
      const failed = await places.update();
      assert.deepEqual([failed.status, failed.waitingVersion], ["failed", dataVersion(3)]);
      assert.equal(places.swapIn(), true);
      assert.equal(places.size, SIZE + 2);
    });

    it(`opens the newer release at the next launch, with ${name}`, async () => {
      const one = backends()[at]!;
      one.release(1);
      const places = await one.open();
      one.release(2);
      await places.update();
      one.server.setOffline(true);
      const next = await one.open();
      assert.deepEqual([next.dataVersion, next.waitingVersion, next.size], [dataVersion(2), null, SIZE + 1]);
    });

    it(`stores one that waits on a later check when it could not be stored, with ${name}`, async () => {
      const one = backends()[at]!;
      one.release(1);
      const places = await one.open();
      one.release(2);
      one.full = true;
      const result = await places.update();
      assert.deepEqual([result.status, result.stored, result.waitingVersion], ["ready", false, dataVersion(2)]);
      assert.equal((await one.open()).dataVersion, dataVersion(1));
      one.full = false;
      one.server.requests.length = 0;
      assert.equal((await places.update({ knownDataVersion: dataVersion(2) })).status, "ready");
      assert.deepEqual(one.server.requests, []);
      assert.equal((await one.open()).dataVersion, dataVersion(2));
    });

    it(`asks for nothing when the app names the newest release it has, with ${name}`, async () => {
      const one = backends()[at]!;
      one.release(1);
      const places = await one.open();
      one.server.requests.length = 0;
      assert.deepEqual(await places.update({ knownDataVersion: dataVersion(1) }), { status: "up_to_date", dataVersion: dataVersion(1) });
      assert.deepEqual(one.server.requests, []);
      one.release(2);
      assert.equal((await places.update({ knownDataVersion: dataVersion(2) })).status, "ready");
      one.server.requests.length = 0;
      assert.equal((await places.update({ knownDataVersion: dataVersion(2) })).status, "ready");
      assert.deepEqual(one.server.requests, []);
      // The open one is no longer the newest there is.
      assert.equal((await places.update({ knownDataVersion: dataVersion(1) })).status, "ready");
      assert.deepEqual(one.server.requests, [MANIFEST_URL]);
    });

    it(`lays own data over the release that waits once it is in, with ${name}`, async () => {
      const one = backends()[at]!;
      one.release(1);
      const places = await one.open({ own: { edits: [{ id: "ocdb_extra0", changes: { name: "Mine" } }] } });
      one.release(2);
      await places.update();
      assert.equal(places.get("ocdb_extra0"), undefined);
      places.swapIn();
      assert.equal(places.get("ocdb_extra0")?.name, "Mine");
    });
  }

  it("keeps two databases while one waits, and one after", async () => {
    const server = fakeServer();
    const folder = temporaryFolder();
    let full = false;
    const databases = () => readdirSync(folder).filter((name) => name.endsWith(".db")).length;
    const settle = () => new Promise((done) => setTimeout(done, 30));
    publish(server, makeSqliteRelease());
    const open = () => openPlaces({ fetch: server.fetch, manifestUrl: MANIFEST_URL, holdUpdates: true, update: false, sqlite: nodeSqliteHost(folder, server.fetch, { failPointer: () => full }) });
    const places = await open();
    for (const n of [2, 3]) {
      publish(server, makeSqliteRelease({ n, places: placesOf(n) }));
      await places.update();
      assert.equal(databases(), 2);
    }
    places.swapIn();
    await settle();
    assert.equal(databases(), 1);
    // One that could not be stored leaves the file the pointer names, though nothing reads it.
    full = true;
    publish(server, makeSqliteRelease({ n: 4, places: placesOf(4) }));
    assert.equal((await places.update()).stored, false);
    places.swapIn();
    await settle();
    assert.equal(databases(), 2);
    assert.equal((await open()).dataVersion, dataVersion(3));
    full = false;
  });

  it("keeps one database when the one that waited is stored while it is swapped in", async () => {
    const server = fakeServer();
    const folder = temporaryFolder();
    let full = false;
    const host = nodeSqliteHost(folder, server.fetch, { failPointer: () => full });
    publish(server, makeSqliteRelease());
    const places = await openPlaces({ fetch: server.fetch, manifestUrl: MANIFEST_URL, holdUpdates: true, update: false, sqlite: host });
    publish(server, makeSqliteRelease({ n: 2, places: placesOf(2) }));
    full = true;
    assert.equal((await places.update()).stored, false);
    full = false;
    const read = host.read;
    host.read = async (key) => {
      const bytes = await read(key);
      await new Promise((done) => setTimeout(done, 20));
      return bytes;
    };
    const checking = places.update({ knownDataVersion: dataVersion(2) });
    places.swapIn();
    await checking;
    await new Promise((done) => setTimeout(done, 60));
    assert.equal(readdirSync(folder).filter((name) => name.endsWith(".db")).length, 1);
  });

  it("lets a swap happen while the pointer is being written", async () => {
    const server = fakeServer();
    const folder = temporaryFolder();
    const host = nodeSqliteHost(folder, server.fetch);
    publish(server, makeSqliteRelease());
    const places = await openPlaces({ fetch: server.fetch, manifestUrl: MANIFEST_URL, holdUpdates: true, update: false, sqlite: host });
    publish(server, makeSqliteRelease({ n: 2, places: placesOf(2) }));
    await places.update();
    const write = host.write;
    let swapped: boolean | undefined;
    host.write = async (key, bytes) => {
      if (key === "database.json") swapped ??= places.swapIn();
      await write(key, bytes);
    };
    publish(server, makeSqliteRelease({ n: 3, places: placesOf(3) }));
    const result = await places.update();
    assert.equal(swapped, true);
    assert.deepEqual([result.status, result.dataVersion, result.waitingVersion], ["ready", dataVersion(2), dataVersion(3)]);
    assert.equal(places.size, SIZE + 1);
    assert.equal(places.swapIn(), true);
    assert.equal(places.size, SIZE + 2);
    await new Promise((done) => setTimeout(done, 30));
    assert.equal(readdirSync(folder).filter((name) => name.endsWith(".db")).length, 1);
    server.setOffline(true);
    assert.equal((await openPlaces({ fetch: server.fetch, manifestUrl: MANIFEST_URL, sqlite: nodeSqliteHost(folder, server.fetch) })).dataVersion, dataVersion(3));
  });
});
