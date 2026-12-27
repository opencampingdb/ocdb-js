import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "vitest";
import { checkWhere, matchesWhere, whereSql, type Where } from "../../src/places/where.js";

type Row = Parameters<typeof matchesWhere>[0];
// The cases are the same in the Swift and Kotlin packages.
const { places, cases } = JSON.parse(readFileSync(new URL("./fixtures/where.json", import.meta.url), "utf8")) as {
  places: Row[];
  cases: Array<{ name: string; where: Where; ids: string[] }>;
};

const db = new DatabaseSync(":memory:");
db.exec(`CREATE TABLE places (id TEXT, "group" TEXT, state TEXT, standing TEXT, record TEXT)`);
const insert = db.prepare("INSERT INTO places VALUES (?, ?, ?, ?, ?)");
for (const place of places) insert.run(place.id, place.group, place.id === "free" ? "NSW" : null, place.standing ?? null, JSON.stringify(place));

const inMemory = (where: Where) => places.filter((place) => matchesWhere(place, checkWhere(where, "test"))).map(({ id }) => id).sort();
function inDatabase(where: Where) {
  const { conditions, values } = whereSql(checkWhere(where, "test"));
  return db.prepare(`SELECT id FROM places WHERE ${["1", ...conditions].join(" AND ")}`).all(...values).map((row) => String(row.id)).sort();
}

describe("where", () => {
  for (const { name, where, ids } of cases) {
    it(`${name}, in memory`, () => assert.deepEqual(inMemory(where), [...ids].sort()));
    it(`${name}, in the database`, () => assert.deepEqual(inDatabase(where), [...ids].sort()));
  }

  it("asks the database for states", () => assert.deepEqual(inDatabase({ states: ["NSW", "ACT"] }), ["free"]));

  it("reads the month now when it is given none", () => {
    assert.equal(checkWhere({}, "test").month, new Date().getMonth() + 1);
  });

  it("refuses filters it does not know, and names that are not facts", () => {
    const bad: unknown[] = [
      { cost: "cheap" }, { dogs: "yes" }, { month: 0 }, { month: 1.5 }, { has: ["toilets') = 1 OR ('1"] }, { hasNot: [1] }, { vehicle: "bus" }, { roads: "4wd" },
      { minNights: -1 }, { minNights: Number.NaN }, { minNights: "1 OR 1" }, { includeUnknown: ["vehicle"] },
      { nearWater: { kind: "sea", withinM: 1 } }, { nearWater: { kind: "water", withinM: 500 } }, { nearWater: { kind: "any", withinM: "1 OR 1" } },
    ];
    for (const where of bad) assert.throws(() => checkWhere(where as Where, "near"), /^RangeError: near: where\./, JSON.stringify(where));
  });
});
