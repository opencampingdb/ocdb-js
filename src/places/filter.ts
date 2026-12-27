import type { FactSource, Facts, Group, Kind, Place } from "./generated.js";
import { checkWhere, ifJson, matchesWhere, typeSql, whereSql, type CheckedWhere, type Where, type YesNoFact } from "./where.js";

/** A box on the map, in degrees. When `west` is more than `east`, it crosses longitude 180. */
export interface Bounds {
  south: number;
  west: number;
  north: number;
  east: number;
}

export interface ListOptions {
  /** Only places in this box. Without it, places anywhere. */
  bounds?: Bounds | undefined;
  /** Only these kinds. */
  kinds?: readonly Kind[] | undefined;
  /** Only these groups, such as `overnight` for places to stay. */
  groups?: readonly Group[] | undefined;
  /** Only places that pass these filters, such as `{ cost: "free" }`. */
  where?: Where | undefined;
  /** Whether to include places whose `status` is `closed`. Defaults to false. */
  includeClosed?: boolean | undefined;
}

/** The parts of a place a map or a list shows. Read the rest with `get(id)`. */
export interface PlaceSummary {
  id: string;
  name: string | null;
  /** A description of a place to stay with no name: see `displayName`, which takes a summary too. */
  label?: { text: string; from: string };
  kind: Kind;
  group: Group;
  location: { lat: number; lon: number };
  status: Place["status"];
  /** `shown` for a place a traveller added, or another source lists, that nobody has found there yet: say so. */
  standing?: NonNullable<Place["standing"]>;
  /** Who may go in: the `entry` fact. */
  entry?: NonNullable<Facts["entry"]>;
  /** Where the status came from. `rule` with a `closed` status means it is closed going by its name. */
  statusSource?: FactSource;
}

export interface CountOptions extends ListOptions {
  /** Facts to count the answers to, such as `["toilets", "showers"]`. */
  facts?: readonly YesNoFact[] | undefined;
}

export interface PlaceCounts {
  /** How many places the options let through, as many as `list` gives. */
  total: number;
  /** How many more there would be if `includeUnknown` named every filter: places left out only because they do not say. */
  unknown: number;
  /** How many of `total` there are of each kind. A kind with none is not here. */
  byKind: Record<string, number>;
  /** For each fact asked about, how many of `total` say yes, say no and do not say. */
  byFact: Record<string, { yes: number; no: number; unknown: number }>;
}

/** Options once checked. */
export interface Filter {
  bounds: Bounds | undefined;
  kinds: ReadonlySet<string> | null;
  groups: ReadonlySet<string> | null;
  where: CheckedWhere;
  includeClosed: boolean;
}

/** Checks the options every read shares. `call` names the call in the error. */
export function checkFilter(options: ListOptions, call: string): Filter {
  const { bounds, kinds, groups } = options;
  if (bounds) {
    const { south, west, north, east } = bounds;
    const within = (value: number, most: number) => Number.isFinite(value) && Math.abs(value) <= most;
    if (!within(south, 90) || !within(north, 90) || south > north || !within(west, 180) || !within(east, 180)) {
      throw new RangeError(`${call}: bounds must have south and north between -90 and 90, south no more than north, and west and east between -180 and 180`);
    }
  }
  return {
    bounds: bounds ? { ...bounds } : undefined,
    kinds: kinds ? new Set<string>(kinds) : null,
    groups: groups ? new Set<string>(groups) : null,
    where: checkWhere(options.where, call),
    includeClosed: options.includeClosed ?? false,
  };
}

/** Checks the facts `count` is asked about. Their names go in the SQL and in the answer. */
export function checkFacts(facts: readonly string[] = []): string[] {
  if (!Array.isArray(facts) || facts.some((fact) => typeof fact !== "string" || !/^[a-z0-9_]{1,64}$/.test(fact))) throw new RangeError("count: facts must hold names of facts");
  return [...new Set(facts as readonly string[])];
}

export function inBounds({ south, west, north, east }: Bounds, lat: number, lon: number): boolean {
  return lat >= south && lat <= north && (west <= east ? lon >= west && lon <= east : lon >= west || lon <= east);
}

/** Whether a place passes. */
export function matches(place: Place, { bounds, kinds, groups, where, includeClosed }: Filter): boolean {
  return (
    (includeClosed || place.status !== "closed") &&
    (!kinds || kinds.has(place.kind)) &&
    (!groups || groups.has(place.group)) &&
    (!bounds || inBounds(bounds, place.location.lat, place.location.lon)) &&
    matchesWhere(place, where)
  );
}

/** The filter as a condition on the database's `places` table, with the values for its `?`. It answers as `matches` does. */
export function filterSql({ bounds, kinds, groups, where, includeClosed }: Filter): { sql: string; values: Array<string | number> } {
  // With `+`, SQLite looks by position. It would otherwise read every place of the kind, which is quicker only for a tall box.
  const noIndex = bounds && bounds.north - bounds.south < 1 ? "+" : "";
  const { conditions, values: whereValues } = whereSql(where, noIndex);
  const all: string[] = [];
  const values: Array<string | number> = [];
  if (!includeClosed) all.push("status <> 'closed'");
  for (const [column, wanted] of [["kind", kinds], ['"group"', groups]] as const) {
    if (!wanted) continue;
    all.push(`${noIndex}${column} IN (SELECT value FROM json_each(?))`);
    values.push(JSON.stringify([...wanted]));
  }
  if (bounds) {
    const { south, west, north, east } = bounds;
    all.push(`lat BETWEEN ? AND ? AND (lon >= ? ${west <= east ? "AND" : "OR"} lon <= ?)`);
    values.push(south, north, west, east);
  }
  // Last, as they are the ones that read the record.
  return { sql: [...all, ...conditions, "1"].join(" AND "), values: [...values, ...whereValues] };
}

/** The same filters with every place that does not say let in, or null when they leave none out for that. */
export function withUnknown(filter: Filter): Filter | null {
  const { cost, dogs, has, includeUnknown = [] } = filter.where;
  const leavesOut = (cost && !includeUnknown.includes("cost")) || (dogs && !includeUnknown.includes("dogs")) || (has?.length && !includeUnknown.includes("has"));
  return leavesOut ? { ...filter, where: { ...filter.where, includeUnknown: ["cost", "dogs", "has"] } } : null;
}

/** Counts places held in memory. */
export function countPlaces(places: Iterable<Place>, filter: Filter, facts: readonly string[]): PlaceCounts {
  // A Map, as a kind may be named like a member of every object.
  const byKind = new Map<string, number>();
  const counts: PlaceCounts = { total: 0, unknown: 0, byKind: {}, byFact: Object.fromEntries(facts.map((fact) => [fact, { yes: 0, no: 0, unknown: 0 }])) };
  const lenient = withUnknown(filter);
  for (const place of places) {
    if (!matches(place, filter)) {
      if (lenient && matches(place, lenient)) counts.unknown++;
      continue;
    }
    counts.total++;
    byKind.set(place.kind, (byKind.get(place.kind) ?? 0) + 1);
    for (const fact of facts) {
      const value = (place.facts as Record<string, unknown> | undefined)?.[fact];
      counts.byFact[fact]![value === true ? "yes" : value === false ? "no" : "unknown"]++;
    }
  }
  return { ...counts, byKind: Object.fromEntries(byKind) };
}

/** Two counts of different places as one. */
export function addCounts(a: PlaceCounts, b: PlaceCounts): PlaceCounts {
  const byKind = new Map(Object.entries(a.byKind));
  for (const [kind, n] of Object.entries(b.byKind)) byKind.set(kind, (byKind.get(kind) ?? 0) + n);
  const byFact = Object.fromEntries(
    Object.entries(a.byFact).map(([fact, { yes, no, unknown }]) => [fact, { yes: yes + b.byFact[fact]!.yes, no: no + b.byFact[fact]!.no, unknown: unknown + b.byFact[fact]!.unknown }]),
  );
  return { total: a.total + b.total, unknown: a.unknown + b.unknown, byKind: Object.fromEntries(byKind), byFact };
}

/** A query for `countsOf`, of the places a condition holds for. */
export function countSql(facts: readonly string[], condition: string): string {
  if (!facts.length) return `SELECT kind, count(*) AS n FROM places WHERE ${condition} GROUP BY kind`;
  const types = facts.map((fact, i) => `${typeSql(fact)} AS type${i}`);
  const answers = facts.map((_, i) => `sum(type${i} IS 'true') AS yes${i}, sum(type${i} IS 'false') AS no${i}`);
  // The first offset keeps SQLite from checking each record again for each fact, and the second from sorting whole records by kind.
  return `SELECT kind, count(*) AS n, ${answers.join(", ")} FROM (
    SELECT kind, ${types.join(", ")} FROM (SELECT kind, ${ifJson("record", "NULL")} AS record FROM places WHERE ${condition} LIMIT -1 OFFSET 0) LIMIT -1 OFFSET 0
  ) GROUP BY kind`;
}

/** Adds up the rows of a query from `countSql`. `lenient` is how many places `withUnknown` lets through, if it was asked. */
export function countsOf(rows: ReadonlyArray<Record<string, unknown>>, facts: readonly string[], lenient: number | null): PlaceCounts {
  const total = rows.reduce((sum, row) => sum + Number(row.n), 0);
  const add = (column: string) => rows.reduce((sum, row) => sum + Number(row[column]), 0);
  return {
    total,
    unknown: lenient === null ? 0 : lenient - total,
    byKind: Object.fromEntries(rows.map((row) => [String(row.kind), Number(row.n)])),
    byFact: Object.fromEntries(
      facts.map((fact, i) => {
        const [yes, no] = [add(`yes${i}`), add(`no${i}`)];
        return [fact, { yes, no, unknown: total - yes - no }];
      }),
    ),
  };
}

/** The columns `summaryOf` reads. The parts of the record come as one JSON array, as SQLite then reads each record once. */
export const SUMMARY_COLUMNS = `id, name, kind, "group", lat, lon, status, standing,
  ${ifJson("json_extract(record, '$.label.text', '$.label.from', '$.facts.entry', '$.fact_sources.status')", "NULL")} AS more`;

/** A row of `SUMMARY_COLUMNS` as a summary. */
export function summaryOf(row: Record<string, unknown>): PlaceSummary {
  const { id, name, kind, group, lat, lon, status, standing } = row;
  const [label, from, entry, source] = JSON.parse(typeof row.more === "string" ? row.more : "[]") as unknown[];
  return summary({ id, name, kind, group, location: { lat, lon }, status, standing, label: { text: label, from }, facts: { entry }, fact_sources: { status: source } } as unknown as Place);
}

/** What a map or a list shows of a place. */
export function summary({ id, name, kind, group, location, status, standing, label, facts, fact_sources: sources }: Place): PlaceSummary {
  const out: PlaceSummary = { id, name: name ?? null, kind, group, location: { lat: location.lat, lon: location.lon }, status };
  if (typeof label?.text === "string") out.label = { text: label.text, from: label.from };
  if (standing) out.standing = standing;
  if (facts?.entry) out.entry = facts.entry;
  if (sources?.status) out.statusSource = sources.status;
  return out;
}
