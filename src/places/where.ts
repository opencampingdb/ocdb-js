import type { Facts, Place } from "./generated.js";

// Without the index signature, which stands for facts this package does not know.
type KnownFacts = { [K in keyof Facts as string extends K ? never : number extends K ? never : K]-?: NonNullable<Facts[K]> };

/** The names of the yes or no facts, such as `toilets`. */
export type YesNoFact = { [K in keyof KnownFacts]: KnownFacts[K] extends boolean ? K : never }[keyof KnownFacts];

/** The filters that leave out a place that does not say, and can let it in: see `Where.includeUnknown`. */
export type UnknownFilter = "cost" | "dogs" | "has";

/**
 * Which places to answer with. Every filter given must hold.
 *
 * `cost`, `dogs`, `has`, `hasNot`, `vehicle`, `roads`, `minNights` and
 * `nearWater` narrow places to stay (the `overnight` group) only: any other
 * place, such as a dump point, passes them. Ask for the `overnight` group to
 * get places to stay alone.
 *
 * A fact a place does not have is not known, never "no". `cost`, `dogs` and
 * `has` leave such a place out unless `includeUnknown` names them. `hasNot`,
 * `vehicle`, `roads` and `minNights` keep it, so a place they let through may
 * only not say: never show it as suitable or safe because it passed.
 */
export interface Where {
  /** `free` takes in payment by donation. */
  cost?: "free" | "paid" | undefined;
  /**
   * `allowed`: yes, on a lead, or seasonal with `month` in its months. A
   * seasonal place whose months are not known does not say. `not_allowed`: a plain no.
   */
  dogs?: "allowed" | "not_allowed" | undefined;
  /** The month `dogs` asks about, 1 to 12. Defaults to the device's month now. */
  month?: number | undefined;
  /** Places that say yes to every one of these facts, such as `["toilets", "showers"]`. */
  has?: readonly YesNoFact[] | undefined;
  /** Leaves out places that say yes to any of these facts, such as `["crocodiles"]`. A place that does not say stays. */
  hasNot?: readonly YesNoFact[] | undefined;
  /**
   * Leaves out places that say they do not take this vehicle. A place that
   * says nothing about a camper trailer, motorhome or big rig is read by what
   * it says about caravans. With `roads: "2wd"`, one for off-road caravans only is left out too, but not for a tent.
   */
  vehicle?: "tent" | "camper_trailer" | "caravan" | "motorhome" | "big_rig" | undefined;
  /** `2wd` leaves out places that say they need an AWD or 4WD. */
  roads?: "2wd" | undefined;
  /**
   * Leaves out places whose stay limit is shorter than this many nights. A
   * limit of 12 to 24 hours is one night. One that cannot be read counts as not known.
   */
  minNights?: number | undefined;
  /**
   * Places the release has measured to be near water. `beach` takes in bays,
   * and `water` is a named river, creek or lake. `any` is each of these, or a
   * place that says it has swimming. A place that says a boat ramp is nearby
   * counts at any distance, and one that says none is does not count for its nearest ramp.
   *
   * The release measures beaches and boat ramps up to 5,000 m away, but bays and lakes
   * only to 300 m and rivers to 200 m. So `withinM` may be up to 5000, or 300 for
   * `water`, and past 300 m `any` finds only more beaches and boat ramps.
   */
  nearWater?: { kind: "any" | "beach" | "water" | "boat_ramp"; withinM: number } | undefined;
  /** Only these states and territories, such as `["NSW", "ACT"]`. */
  states?: readonly string[] | undefined;
  /** Only the places with these ids. An id a place had before a merge finds nothing: pass saved ids through `resolveId` first. */
  ids?: readonly string[] | undefined;
  /** Leaves out the places with these ids, passed through `resolveId` first as for `ids`. */
  notIds?: readonly string[] | undefined;
  /** Leaves out places a traveller added, or another source lists, that nobody has found there yet. */
  confirmedOnly?: boolean | undefined;
  /** Which of these filters also let in places that do not say. */
  includeUnknown?: readonly UnknownFilter[] | undefined;
}

const COSTS = ["free", "paid"] as const;
const DOGS = ["allowed", "not_allowed"] as const;
const UNKNOWNS = ["cost", "dogs", "has"] as const;
const WATERS = ["any", "beach", "water", "boat_ramp"] as const;
/** The facts that say whether a place takes a vehicle, the first with a value counting. */
const VEHICLES = {
  tent: ["tents"],
  camper_trailer: ["camper_trailers", "caravans"],
  caravan: ["caravans"],
  motorhome: ["motorhomes", "caravans"],
  big_rig: ["big_rigs", "caravans"],
} as const;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** Filters that have been checked, with the lists as sets. */
export type CheckedWhere = Omit<Where, "month" | "states" | "ids" | "notIds"> & {
  month: number;
  states?: ReadonlySet<string> | undefined;
  ids?: ReadonlySet<string> | undefined;
  notIds?: ReadonlySet<string> | undefined;
};

const NAMES: { [K in keyof Where]-?: true } = {
  cost: true, dogs: true, month: true, has: true, hasNot: true, vehicle: true, roads: true, minNights: true,
  nearWater: true, states: true, ids: true, notIds: true, confirmedOnly: true, includeUnknown: true,
};

/** Checks the filters, as a misspelt one that did nothing would show the wrong places. `call` names the call in the error. */
export function checkWhere(options: Where | undefined, call: string): CheckedWhere {
  const where = options ?? {};
  const bad = (what: string): never => {
    throw new RangeError(`${call}: where.${what}`);
  };
  for (const name of Object.keys(where)) if (!Object.hasOwn(NAMES, name)) bad(`${name} is not a filter`);
  for (const name of ["has", "hasNot", "states", "ids", "notIds", "includeUnknown"] as const) {
    const items: unknown = where[name];
    // One null in a list would make SQLite leave out every place.
    if (items !== undefined && !(Array.isArray(items) && items.every((item) => typeof item === "string"))) bad(`${name} must be an array of strings`);
  }
  const setOf = (items: readonly string[] | undefined) => (items ? new Set(items) : undefined);
  const oneOf = (name: keyof Where, values: readonly string[]) => {
    const value = where[name];
    if (value !== undefined && !values.includes(value as string)) bad(`${name} must be one of ${values.join(", ")}`);
  };
  oneOf("cost", COSTS);
  oneOf("dogs", DOGS);
  oneOf("vehicle", Object.keys(VEHICLES));
  oneOf("roads", ["2wd"]);
  for (const name of ["has", "hasNot"] as const) {
    // The names go in the SQL, and a later release may have facts this package does not know.
    if (where[name]?.some((fact) => !/^[a-z0-9_]{1,64}$/.test(fact))) bad(`${name} must hold names of facts`);
  }
  if (where.includeUnknown?.some((name) => !UNKNOWNS.includes(name))) bad(`includeUnknown must hold only ${UNKNOWNS.join(", ")}`);
  const month = where.month ?? new Date().getMonth() + 1;
  if (!Number.isInteger(month) || month < 1 || month > 12) bad("month must be a whole number from 1 to 12");
  if (where.minNights !== undefined && (!Number.isFinite(where.minNights) || where.minNights < 0)) bad("minNights must be a number 0 or more");
  if (where.nearWater) {
    const { kind, withinM } = where.nearWater;
    if (!WATERS.includes(kind)) bad(`nearWater.kind must be one of ${WATERS.join(", ")}`);
    const most = kind === "water" ? 300 : 5000;
    if (typeof withinM !== "number" || !(withinM >= 0 && withinM <= most)) bad(`nearWater.withinM must be from 0 to ${most} for ${kind}, as far as the release measures`);
  }
  // Copies, as a read through promises may still use them after the app has changed its own.
  const copy = <T>(items: readonly T[] | undefined) => (items ? [...items] : undefined);
  return {
    ...where, month, has: copy(where.has), hasNot: copy(where.hasNot), includeUnknown: copy(where.includeUnknown), nearWater: where.nearWater && { ...where.nearWater },
    states: setOf(where.states), ids: setOf(where.ids), notIds: setOf(where.notIds),
  };
}

/** The months a seasonal place takes dogs, as whether it does in `month`, or undefined when they cannot be read. */
function inMonths(text: unknown, month: number): boolean | undefined {
  if (typeof text !== "string") return undefined;
  const parts = text.replaceAll(" ", "").toLowerCase().split("-").map((name) => MONTHS.indexOf(name) + 1);
  const [from = 0, to = from] = parts;
  if (parts.length > 2 || !from || !to) return undefined;
  return from <= to ? month >= from && month <= to : month >= from || month <= to;
}

/** A stay limit in nights, or undefined when there is none that can be read. */
function nights(text: unknown): number | undefined {
  if (typeof text !== "string") return undefined;
  if (text === "overnight") return 1;
  const [, digits, unit] = /^([0-9]{1,6})([hdw])$/.exec(text) ?? [];
  const n = Number(digits);
  if (!n) return undefined;
  if (unit === "h") return n >= 12 && n < 24 ? 1 : n / 24;
  return unit === "w" ? n * 7 : n;
}

/** Whether a place passes the filters. */
export function matchesWhere(place: Pick<Place, "id" | "group" | "facts"> & { standing?: string | undefined; state?: unknown }, where: CheckedWhere): boolean {
  if (where.ids && !where.ids.has(place.id)) return false;
  if (where.notIds?.has(place.id)) return false;
  if (where.states && !where.states.has(place.state as string)) return false;
  if (where.confirmedOnly && (place.standing ?? "confirmed") !== "confirmed") return false;
  if (place.group !== "overnight") return true;

  const facts = (place.facts ?? {}) as Record<string, unknown>;
  const lets = (filter: UnknownFilter) => where.includeUnknown?.includes(filter) ?? false;
  /** Whether an answer passes: undefined is not known. */
  const passes = (answer: boolean | undefined, filter: UnknownFilter) => answer ?? lets(filter);

  if (where.cost) {
    const fee = facts.fee ?? undefined;
    if (!passes(fee === undefined ? undefined : where.cost === "paid" ? fee === true : fee === false || fee === "donation", "cost")) return false;
  }
  if (where.dogs) {
    const pets = facts.pets ?? undefined;
    const allowed = pets === undefined ? undefined : pets === "seasonal" ? inMonths(facts.pets_months, where.month) : pets === "yes" || pets === "leashed";
    const answer = where.dogs === "allowed" || allowed === undefined ? allowed : pets === "no";
    if (!passes(answer, "dogs")) return false;
  }
  if (where.has?.some((fact) => !passes(facts[fact] == null ? undefined : facts[fact] === true, "has"))) return false;
  if (where.hasNot?.some((fact) => facts[fact] === true)) return false;
  if (where.vehicle) {
    const takes = VEHICLES[where.vehicle].map((fact) => facts[fact]).find((value) => value != null);
    if (takes === false || (takes === "offroad" && where.roads === "2wd")) return false;
  }
  if (where.roads === "2wd" && (facts.access === "4wd" || facts.access === "awd")) return false;
  if (where.minNights !== undefined && (nights(facts.max_stay) ?? Infinity) < where.minNights) return false;
  if (where.nearWater && !isNearWater(facts, where.nearWater)) return false;
  return true;
}

function isNearWater(facts: Record<string, unknown>, { kind, withinM }: NonNullable<Where["nearWater"]>): boolean {
  const within = (fact: string, types?: readonly string[]) => {
    const near = facts[fact] as { distance_m?: unknown; type?: unknown } | null | undefined;
    return typeof near?.distance_m === "number" && near.distance_m <= withinM && (!types || types.includes(near.type as string));
  };
  const beach = () => within("nearest_beach") || within("nearest_feature", ["beach", "bay"]);
  const water = () => within("nearest_waterway") || within("nearest_feature", ["water"]);
  const ramp = () => facts.boat_ramp_nearby === true || (facts.boat_ramp_nearby !== false && within("nearest_boat_ramp"));
  if (kind === "beach") return beach();
  if (kind === "water") return water();
  if (kind === "boat_ramp") return ramp();
  return facts.swimming === true || beach() || water() || ramp();
}

/** The filters as conditions on the database's `places` table, with the values for their `?`. They answer as `matchesWhere` does. `noIndex` is a `+` to keep SQLite from looking by state. */
export function whereSql(where: CheckedWhere, noIndex: "+" | "" = ""): { conditions: string[]; values: string[] } {
  const conditions: string[] = [];
  const values: string[] = [];
  // One JSON value however many ids there are: SQLite takes only so many `?`.
  const list = (column: string, items: ReadonlySet<string>, not = "") => {
    conditions.push(`${column} ${not}IN (SELECT value FROM json_each(?))`);
    values.push(JSON.stringify([...items]));
  };
  if (where.ids) list("id", where.ids);
  if (where.notIds) list("id", where.notIds, "NOT ");
  if (where.states) list(`${noIndex}state`, where.states);
  if (where.confirmedOnly) conditions.push("coalesce(standing, 'confirmed') = 'confirmed'");

  const stays = staySql(where);
  if (stays.length) conditions.push(`("group" <> 'overnight' OR ${ifJson(stays.join(" AND "))})`);
  return { conditions, values };
}

/** An expression over a place's record, or another for a record that is not JSON, which no release should hold and which would stop the query. */
export const ifJson = (expression: string, otherwise = "0") => `CASE WHEN CASE typeof(record) WHEN 'text' THEN json_valid(record) ELSE 0 END THEN (${expression}) ELSE ${otherwise} END`;
const factSql = (path: string) => `json_extract(record, '$.facts.${path}')`;
export const typeSql = (fact: string) => `json_type(record, '$.facts.${fact}')`;
const listSql = (items: readonly string[]) => items.map((item) => `'${item}'`).join(", ");

function staySql(where: CheckedWhere): string[] {
  const out: string[] = [];
  /** A condition that is NULL when the place does not say. */
  const add = (answer: string, filter: UnknownFilter) => out.push(`coalesce(${answer}, ${where.includeUnknown?.includes(filter) ? 1 : 0})`);
  /** Whether a fact is JSON true, or NULL when it has no value. */
  const isTrue = (fact: string) => `nullif(${typeSql(fact)}, 'null') = 'true'`;

  if (where.cost) add(where.cost === "paid" ? isTrue("fee") : `(${typeSql("fee")} = 'false' OR ${factSql("fee")} = 'donation')`, "cost");
  if (where.dogs) {
    const pets = factSql("pets");
    const months = monthsSql(where.month);
    add(`CASE ${pets} WHEN 'seasonal' THEN ${where.dogs === "allowed" ? months : `(${months}) * 0`} ELSE ${pets} IN (${where.dogs === "allowed" ? "'yes', 'leashed'" : "'no'"}) END`, "dogs");
  }
  for (const fact of where.has ?? []) add(isTrue(fact), "has");
  for (const fact of where.hasNot ?? []) out.push(`${typeSql(fact)} IS NOT 'true'`);
  if (where.vehicle) {
    // A value of its own for false, which json_extract gives as the number 0: a blob, which no JSON holds.
    const [first, second] = VEHICLES[where.vehicle].map((fact) => `CASE ${typeSql(fact)} WHEN 'false' THEN x'00' ELSE ${factSql(fact)} END`);
    const takes = second ? `coalesce(${first}, ${second})` : first;
    out.push(`coalesce(${takes}, '') NOT IN (${where.roads === "2wd" ? "x'00', 'offroad'" : "x'00'"})`);
  }
  if (where.roads === "2wd") out.push(`coalesce(${factSql("access")}, '') NOT IN ('4wd', 'awd')`);
  if (where.minNights !== undefined) out.push(`coalesce(${NIGHTS_SQL}, 9e999) >= ${where.minNights}`);
  if (where.nearWater) out.push(waterSql(where.nearWater));
  return out;
}

/** 1 or 0 for whether `month` is in the place's dog months, or NULL when they cannot be read. */
function monthsSql(month: number): string {
  const text = `lower(replace(${factSql("pets_months")}, ' ', ''))`;
  const all = `'${MONTHS.map((name) => `${name}.`).join("")}'`;
  /** The month's number, or NULL. The full stop keeps letters of two months from reading as one. */
  const at = (from: number) => `((nullif(instr(${all}, substr(${text}, ${from}, 3) || '.'), 0) + 3) / 4)`;
  const [first, last] = [at(1), at(5)];
  return `CASE
    WHEN ${text} GLOB '[a-z][a-z][a-z]' THEN ${first} = ${month}
    WHEN ${text} GLOB '[a-z][a-z][a-z]-[a-z][a-z][a-z]' THEN
      CASE WHEN ${first} <= ${last} THEN ${month} BETWEEN ${first} AND ${last}
           WHEN ${first} > ${last} THEN ${month} >= ${first} OR ${month} <= ${last} END
  END`;
}

const NIGHTS_SQL = (() => {
  const text = factSql("max_stay");
  const n = `CAST(${text} AS INTEGER)`;
  return `CASE
    WHEN ${typeSql("max_stay")} IS NOT 'text' THEN NULL
    WHEN ${text} = 'overnight' THEN 1
    WHEN length(${text}) NOT BETWEEN 2 AND 7 OR ${n} = 0 THEN NULL
    WHEN ltrim(${text}, '0123456789') = 'h' THEN CASE WHEN ${n} BETWEEN 12 AND 23 THEN 1 ELSE ${n} / 24.0 END
    WHEN ltrim(${text}, '0123456789') = 'd' THEN ${n}
    WHEN ltrim(${text}, '0123456789') = 'w' THEN ${n} * 7
  END`;
})();

function waterSql({ kind, withinM }: NonNullable<Where["nearWater"]>): string {
  // coalesce, as NULL would make the whole condition NULL where it is negated or joined.
  const within = (fact: string, types?: readonly string[]) =>
    `coalesce(${typeSql(`${fact}.distance_m`)} IN ('integer', 'real') AND ${factSql(`${fact}.distance_m`)} <= ${withinM}${types ? ` AND ${factSql(`${fact}.type`)} IN (${listSql(types)})` : ""}, 0)`;
  const beach = `(${within("nearest_beach")} OR ${within("nearest_feature", ["beach", "bay"])})`;
  const water = `(${within("nearest_waterway")} OR ${within("nearest_feature", ["water"])})`;
  const ramp = `(${typeSql("boat_ramp_nearby")} IS 'true' OR (${typeSql("boat_ramp_nearby")} IS NOT 'false' AND ${within("nearest_boat_ramp")}))`;
  if (kind === "beach") return beach;
  if (kind === "water") return water;
  if (kind === "boat_ramp") return ramp;
  return `(${typeSql("swimming")} IS 'true' OR ${beach} OR ${water} OR ${ramp})`;
}
