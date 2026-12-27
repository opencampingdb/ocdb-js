import { matches, type Filter } from "./filter.js";
import { KINDS, type Kind, type Place } from "./generated.js";
import { distanceKm, type Grid } from "./grid.js";
import { isPoint, type Point } from "./route.js";
import { SearchIndex, searchable } from "./search.js";

/** A place of the app's own. Any other field of a `Place` may be given too, such as `facts` or `description`. */
export type OwnPlace = Partial<Omit<Place, "id" | "kind" | "location">> & {
  /** 1 to 200 letters, digits or signs, with no spaces, such as `local_1`. Never reuse one. */
  id: string;
  kind: Kind;
  location: Point;
};

/** The fields of a `Place` to change, by their names in the release. */
export interface PlaceChanges {
  name?: string | null | undefined;
  kind?: Kind | undefined;
  /** Needed only with a kind this package does not know. */
  group?: string | undefined;
  location?: Point | undefined;
  status?: Place["status"] | undefined;
  /** Each fact named here is changed and the others stay. Null takes the fact off. */
  facts?: Readonly<Record<string, unknown>> | undefined;
  /** Where the changed values came from. One not named here becomes `feedback`. */
  fact_sources?: Readonly<Record<string, string | null>> | undefined;
  /** When the changed values were accepted. One not named here has none. */
  fact_dates?: Readonly<Record<string, string | null>> | undefined;
  /** Any other field, which is replaced whole. Null takes it off. */
  [field: string]: unknown;
}

/** A change of the app's own to one place, of the release or its own. */
export interface PlaceEdit {
  /** The place's id. One it had before a merge will do, and so will one that `links` leads to it. */
  id: string;
  /** Leaves the place out of every read, `get` included, as if there were no such place. */
  hidden?: boolean | undefined;
  changes?: PlaceChanges | undefined;
}

/**
 * What an app lays over the release. The app keeps it, as the package holds
 * it only in memory, and lays it again when it changes: see `Places.setOwn`.
 */
export interface OwnData {
  /** Places the release does not have. One is left out once the release has its id, or the id `links` gives for it. */
  places?: readonly OwnPlace[] | undefined;
  /** Changes, in order: of two to the same field the later counts. One to a place there is not is kept, as a later release may have it. */
  edits?: readonly PlaceEdit[] | undefined;
  /** The ids that other ids now stand for, such as `{ local_1: "ocdb_..." }` once a place the app sent has its id. */
  links?: Readonly<Record<string, string>> | undefined;
}

type Fields = Record<string, unknown>;

/** Own data once checked: a copy, so a later change to what the app gave changes nothing here. */
export interface CheckedOwn {
  /** By id, as the changes that make each from a blank record. */
  places: ReadonlyMap<string, Fields>;
  edits: ReadonlyArray<{ id: string; hidden: boolean | undefined; changes: Fields | undefined }>;
  links: ReadonlyMap<string, string>;
  /** When it was laid, for the `updated` of places given without one. */
  at: string;
}

const isRecord = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value);

/** The fields a change is laid into, rather than replacing whole. */
const PARTS = ["facts", "fact_sources", "fact_dates"] as const;
/** The fields outside `facts` that `fact_sources` can name. */
const SOURCED = ["name", "location", "status", "description"] as const;
/** The fields every record has, null where there is nothing. */
const NULLABLE = ["name", "osm", "rating"] as const;

/** JSON would write these numbers as null, which takes a fact off. */
const finite = (_: string, value: unknown) => {
  if (typeof value === "number" && !Number.isFinite(value)) throw new RangeError(`${value} is not a number JSON can hold`);
  return value;
};

/** Levels of arrays and objects in a field: more than any record has, and few enough for every reader of JSON. */
const DEEPEST = 64;
const isTooDeep = (value: unknown, left = DEEPEST): boolean => typeof value === "object" && value !== null && (left === 0 || Object.values(value).some((one) => isTooDeep(one, left - 1)));

/** Checks own data and copies it. Throws a RangeError that names what is wrong, as a place left out silently would be hard to find. */
export function checkOwn(own: OwnData): CheckedOwn {
  const bad = (what: string): never => {
    throw new RangeError(`setOwn: ${what}`);
  };
  const listOf = (name: "places" | "edits"): unknown[] => {
    const items: unknown = own[name] ?? [];
    if (!Array.isArray(items)) return bad(`${name} must be an array`);
    // Not `map`, which passes over the holes of an array.
    return Array.from(items, (item: unknown, i) => {
      try {
        return JSON.parse(JSON.stringify(item, finite)) as unknown;
      } catch (error) {
        return bad(`${name}[${i}] must be of JSON values (${error instanceof Error ? error.message : String(error)})`);
      }
    });
  };
  if (!isRecord(own)) return bad("the own data must be an object");
  for (const name of Object.keys(own)) if (!["places", "edits", "links"].includes(name)) bad(`${name} is not a part of own data`);

  const places = new Map<string, Fields>();
  listOf("places").forEach((place, i) => {
    if (!isRecord(place)) return bad(`places[${i}] must be an object`);
    const { id, ...changes } = place;
    if (typeof id !== "string" || !/^[!-~]{1,200}$/.test(id)) return bad(`places[${i}].id must be 1 to 200 letters, digits or signs with no spaces`);
    for (const name of ["kind", "location"]) if (!(name in changes)) bad(`places[${i}] must have a ${name}`);
    places.set(id, checkChanges(changes, `places[${i}]`, bad));
  });
  const edits = listOf("edits").map((edit, i) => {
    if (!isRecord(edit) || typeof edit.id !== "string") return bad(`edits[${i}] must have an id`);
    const { id, hidden, changes, ...others } = edit;
    for (const name of Object.keys(others)) bad(`edits[${i}].${name} is not a part of an edit: put the fields to change in changes`);
    if (hidden !== undefined && typeof hidden !== "boolean") return bad(`edits[${i}].hidden must be true or false`);
    if (changes !== undefined && !isRecord(changes)) return bad(`edits[${i}].changes must be an object`);
    return { id, hidden, changes: changes && checkChanges(changes, `edits[${i}].changes`, bad) };
  });
  const links: unknown = own.links ?? {};
  // Not a Map, which would be taken as no links at all.
  if (!isRecord(links) || Object.prototype.toString.call(links) !== "[object Object]" || Object.values(links).some((to) => typeof to !== "string")) return bad("links must hold an id for each id");
  return { places, edits, links: new Map(Object.entries(links as Record<string, string>)), at: new Date().toISOString().replace(/\.\d+Z$/, "Z") };
}

/** Checks what every record must hold, and fills in the group of a new kind. */
function checkChanges(changes: Fields, where: string, bad: (what: string) => never): Fields {
  if ("id" in changes) bad(`${where}.id cannot be changed`);
  if (Object.values(changes).some((value) => isTooDeep(value))) bad(`${where} holds arrays or objects more than ${DEEPEST} deep`);
  for (const name of ["kind", "group", "status", "updated"]) {
    if (name in changes && (typeof changes[name] !== "string" || changes[name] === "")) bad(`${where}.${name} must be a text`);
  }
  for (const name of ["name", "state", "standing"]) {
    if (name in changes && changes[name] !== null && typeof changes[name] !== "string") bad(`${where}.${name} must be a text or null`);
  }
  for (const name of PARTS) if (name in changes && !isRecord(changes[name])) bad(`${where}.${name} must be an object`);
  for (const name of ["fact_sources", "fact_dates"]) {
    if (Object.values((changes[name] ?? {}) as Fields).some((value) => value !== null && typeof value !== "string")) bad(`${where}.${name} must hold texts`);
  }
  if ("location" in changes && !isPoint(changes.location as Point)) bad(`${where}.location must have a lat between -90 and 90 and a lon between -180 and 180`);
  if ("kind" in changes && !("group" in changes)) {
    const kind = changes.kind as string;
    if (!Object.hasOwn(KINDS, kind)) bad(`${where} must have a group, as this package does not know the kind ${kind}`);
    return { ...changes, group: KINDS[kind]!.group };
  }
  return changes;
}

/** A record with changes laid over it. */
function changed(record: Fields, changes: Fields): Fields {
  const out: Fields = { ...record };
  const partOf = (name: string): Fields => ({ ...(isRecord(record[name]) ? record[name] : {}) });
  const [facts, sources, dates, rules] = [partOf("facts"), partOf("fact_sources"), partOf("fact_dates"), partOf("fact_rules")];
  // What said where the old value came from does not hold for the new one.
  const from = (name: string, value: unknown) => {
    if (value === null) delete sources[name];
    else set(sources, name, "feedback");
    delete dates[name];
    delete rules[name];
  };
  const lay = (part: Fields, name: string, value: unknown) => {
    if (value === null) delete part[name];
    else set(part, name, value);
  };
  for (const [name, value] of Object.entries(changes)) {
    if ((PARTS as readonly string[]).includes(name)) continue;
    if (value === null && !(NULLABLE as readonly string[]).includes(name)) delete out[name];
    else set(out, name, value);
    if ((SOURCED as readonly string[]).includes(name)) from(name, value);
  }
  for (const [name, value] of Object.entries((changes.facts ?? {}) as Fields)) {
    lay(facts, name, value);
    from(name, value);
  }
  for (const [part, given] of [[sources, changes.fact_sources], [dates, changes.fact_dates]] as const) {
    for (const [name, value] of Object.entries((given ?? {}) as Fields)) lay(part, name, value);
  }
  Object.assign(out, { facts, fact_sources: sources });
  for (const [name, part] of [["fact_dates", dates], ["fact_rules", "fact_rules" in changes ? null : rules]] as const) if (part && (name in out || Object.keys(part).length > 0)) out[name] = part;
  return out;
}

/** Sets a field, whatever its name: assigning to `__proto__` would not. */
function set(to: Fields, name: string, value: unknown) {
  Object.defineProperty(to, name, { value, writable: true, enumerable: true, configurable: true });
}

/** What of a release own data touches. */
export interface Touched {
  /** The release's places with the ids asked for or merged into. The place is null when its record cannot be read. */
  places: ReadonlyMap<string, { place: Place | null; state: unknown }>;
  /** For each id asked for that was merged, the id of the place it became. */
  merged: ReadonlyMap<string, string>;
}

/** The ids of a release own data may touch. */
export const touchedIds = ({ places, edits, links }: CheckedOwn): string[] => [...new Set([...places.keys(), ...edits.map(({ id }) => id), ...links.keys(), ...links.values()])];

/** Own data laid over one release: the release's places to leave out, and the places to read beside the others. */
export class Laid {
  /** The places of the release that are hidden or changed. */
  readonly replaced: ReadonlySet<string>;
  /** The app's own places and the changed ones, by id. */
  readonly places: ReadonlyMap<string, Place>;
  private readonly hidden = new Set<string>();
  /** Where ids lead that the release does not know. */
  private readonly leads = new Map<string, string>();
  /** The same places as `places`, with the state the release has them in, for filters. */
  private readonly seen: Place[] = [];
  private index: SearchIndex | undefined;

  constructor(
    readonly own: CheckedOwn,
    touched: Touched,
  ) {
    /** The id of the place an id leads to, hidden or not. A place of the release comes first, then what a link leads to, then an own place: the last on the way, or the first by id of a ring. */
    const lead = (id: string, throughMerges = true): string | undefined => {
      const path = new Set<string>();
      let at: string | undefined = id;
      for (; at !== undefined && !path.has(at); at = own.links.get(at)) {
        if (touched.places.has(at)) return at;
        const into = touched.merged.get(at);
        if (into !== undefined) return throughMerges ? into : undefined;
        path.add(at);
      }
      const way = [...path];
      const ring = at === undefined ? [] : way.slice(way.indexOf(at)).filter((one) => own.places.has(one));
      return ring.length > 0 ? ring.reduce((a, b) => (a < b ? a : b)) : way.reverse().find((one) => own.places.has(one));
    };

    const places = new Map<string, Fields>();
    const replaced = new Set<string>();
    /** The places whose state own data says, or takes off. */
    const stated = new Set<string>();
    for (const [id, changes] of own.places) {
      const blank = { id, name: null, osm: null, status: "open", rating: null, updated: own.at };
      if (lead(id) === id && !touched.places.has(id)) places.set(id, changed(blank, changes));
    }
    for (const { id, hidden, changes } of own.edits) {
      // Hiding a place says nothing about the one it was merged into.
      const hides = hidden === undefined ? undefined : lead(id, false);
      if (hides !== undefined) this.hidden[hidden ? "add" : "delete"](hides);
      const to = changes && lead(id);
      const record = to === undefined ? undefined : (places.get(to) ?? touched.places.get(to)?.place);
      if (!changes || to === undefined || !record) continue;
      places.set(to, changed(record as Fields, changes));
      if ("state" in changes) stated.add(to);
    }
    for (const id of this.hidden) places.delete(id);
    for (const id of [...this.hidden, ...places.keys()]) if (touched.places.has(id)) replaced.add(id);
    for (const id of [...own.links.keys(), ...own.places.keys()]) {
      const to = touched.places.has(id) || touched.merged.has(id) ? undefined : lead(id);
      if (to !== undefined) this.leads.set(id, to);
    }
    this.replaced = replaced;
    this.places = new Map([...places].sort(([a], [b]) => (a < b ? -1 : 1))) as ReadonlyMap<string, unknown> as ReadonlyMap<string, Place>;
    for (const [id, place] of this.places) {
      const state = touched.places.get(id)?.state;
      this.seen.push(stated.has(id) || "state" in place || state === undefined || state === null ? place : { ...place, state });
    }
  }

  get isEmpty(): boolean {
    return this.replaced.size === 0 && this.places.size === 0;
  }

  /** Where an id leads that the release does not know, or the id itself. */
  follow(id: string): string {
    return this.leads.get(id) ?? id;
  }

  /** What own data says of a place: the place, null when it is hidden, or undefined when it says nothing. */
  find(id: string): Place | null | undefined {
    return this.hidden.has(id) ? null : this.places.get(id);
  }

  /** The places that pass a filter, by id. */
  passing(filter: Filter): Place[] {
    return this.seen.filter((place) => matches(place, filter)).map(({ id }) => this.places.get(id)!);
  }

  /** The places a filter reads, with their states. */
  get all(): readonly Place[] {
    return this.seen;
  }

  /** The words of the places. */
  get words(): SearchIndex {
    return (this.index ??= new SearchIndex().add([...this.places.values()].map(searchable)));
  }
}

/** Those of the places within a circle. */
export const within = (places: Grid, { lat, lon }: Point, radiusKm: number): Place[] =>
  [...places.candidates(lat, lon, radiusKm)].filter(({ location }) => distanceKm(lat, lon, location.lat, location.lon) <= radiusKm);
