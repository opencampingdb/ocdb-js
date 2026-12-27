import { kindLabel } from "./display.js";
import type { Group, Kind, Place } from "./generated.js";
import { inBounds, type Bounds } from "./filter.js";
import { distanceKm } from "./grid.js";
import { isPoint, type Point } from "./route.js";
import type { Where } from "./where.js";

export interface SearchOptions {
  /** Of matches as good as each other, the nearest to this point comes first. Without it they are sorted by name. */
  near?: Point | undefined;
  /** Only these kinds. */
  kinds?: readonly Kind[] | undefined;
  /** Only these groups, such as `overnight` for places to stay. */
  groups?: readonly Group[] | undefined;
  /** Only places in this box, such as the map on screen. Without it, places anywhere. */
  bounds?: Bounds | undefined;
  /** Only places that pass these filters, such as `{ cost: "free" }`. */
  where?: Where | undefined;
  /** The most places to return, best match first. Defaults to 20. */
  limit?: number | undefined;
  /** Whether to include places whose `status` is `closed`. Defaults to false. */
  includeClosed?: boolean | undefined;
}

/** A place a search found. */
export interface FoundPlace {
  place: Place;
  /** How far it is from `near`, when the search was given one. */
  distanceKm?: number;
}

/** How many places a search matches. */
export interface SearchCounts {
  /** How many the options let through: as many as `search` finds with no limit. */
  total: number;
  /** How many more places in `bounds` match the text, that `kinds`, `groups` or `where` leave out. */
  hidden: number;
}

/** What a place is searched by. Texts that are not strings are passed over. */
export interface Searchable {
  id: string;
  kind: string;
  group: string;
  lat: number;
  lon: number;
  name: unknown;
  label: unknown;
  suburb: unknown;
  town: unknown;
  state: unknown;
}

/** What a place held in memory is searched by. */
export function searchable({ id, kind, group, location, name, label, facts }: Place): Searchable {
  return { id, kind, group, lat: location.lat, lon: location.lon, name, label: label?.text, suburb: facts?.address?.suburb, town: facts?.locality?.name, state: facts?.address?.state };
}

/** One place's words, each with a space before it: its name's, its Label's, then its kind's label, suburb, nearest town and state. */
interface Entry {
  id: string;
  kind: string;
  group: string;
  lat: number;
  lon: number;
  name: string;
  label: string;
  all: string;
}

/**
 * The words of a text, each after a space: lower case, without accents or
 * apostrophes, and "Mt" as "mount" and "BIG4" as "big 4", which signs and maps write both ways.
 */
function fold(text: unknown): string {
  if (typeof text !== "string") return "";
  let out = "";
  // The quotes and primes are what people type and sign writers paint for an apostrophe.
  const plain = text.replace(/['`\u00b4\u2018\u2019\u02bb\u02bc\u2032]/g, "").normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "")
    // A sigma that ends its word is still a sigma.
    .replaceAll("\u03c2", "\u03c3");
  for (const word of plain.split(/[^\p{L}\p{N}]+/u)) if (word !== "") out += word === "mt" ? " mount" : word === "big4" ? " big 4" : ` ${word}`;
  return out;
}

/** Orders texts by code point, as the bytes of their UTF-8 do: `<` alone puts emoji and rare letters too early. */
function compare(a: string, b: string): number {
  const length = Math.min(a.length, b.length);
  for (let i = 0; i < length; i++) {
    const [x, y] = [a.charCodeAt(i), b.charCodeAt(i)];
    if (x === y) continue;
    const [high, other] = [x >= 0xd800 && x < 0xe000, y >= 0xd800 && y < 0xe000];
    return high === other ? x - y : high ? 1 : -1;
  }
  return a.length - b.length;
}

/**
 * The words to search places by, held in memory for one release. The Swift
 * and Kotlin packages rank with the same rules, so an app finds the same
 * places on every platform. Keep the three in step.
 */
export class SearchIndex {
  private readonly entries: Entry[] = [];

  private readonly kinds = new Map<string, string>();

  /** Adds the words of some places. */
  add(places: Iterable<Searchable>): this {
    const { kinds } = this;
    for (const { id, kind, group, lat, lon, ...texts } of places) {
      let kindWords = kinds.get(kind);
      if (kindWords === undefined) kinds.set(kind, (kindWords = fold(kindLabel(kind))));
      const [name, label] = [fold(texts.name), fold(texts.label)];
      this.entries.push({ id, kind, group, lat, lon, name, label, all: name + label + kindWords + fold(texts.suburb) + fold(texts.town) + fold(texts.state) });
    }
    return this;
  }

  /**
   * The ids of the places all the words lead to, best first.
   *
   * Each word must start a word of the place. The order is: the whole name, a
   * name that starts with the text, a name with every word, a Label with
   * every word, then the rest. Within each, the nearest to `near` comes
   * first, or without one, by the words of the name. `over` is another index
   * to search with this one, and the places of this one to leave out.
   */
  search(text: string, options: SearchOptions, over?: { replaced: ReadonlySet<string>; words: SearchIndex }): Array<{ id: string; distanceKm?: number }> {
    const { near, bounds } = options;
    const folded = fold(text);
    const wanted = [...new Set(folded.split(" ").slice(1))].map((word) => ` ${word}`);
    if (wanted.length === 0) return [];
    const kinds = options.kinds ? new Set<string>(options.kinds) : null;
    const groups = options.groups ? new Set<string>(options.groups) : null;
    const isIn = (words: string) => wanted.every((word) => words.includes(word));

    const found: Array<{ rank: number; distance: number; entry: Entry }> = [];
    const consider = (entry: Entry) => {
      if ((kinds && !kinds.has(entry.kind)) || (groups && !groups.has(entry.group)) || (bounds && !inBounds(bounds, entry.lat, entry.lon)) || !isIn(entry.all)) return;
      let rank = 4;
      if (isIn(entry.name)) rank = entry.name === folded ? 0 : entry.name.startsWith(folded) ? 1 : 2;
      else if (isIn(entry.label)) rank = 3;
      found.push({ rank, distance: near ? distanceKm(near.lat, near.lon, entry.lat, entry.lon) : 0, entry });
    };
    for (const entry of this.entries) if (!over?.replaced.has(entry.id)) consider(entry);
    over?.words.entries.forEach(consider);
    found.sort((a, b) => a.rank - b.rank || a.distance - b.distance || compare(a.entry.all, b.entry.all) || (a.entry.id < b.entry.id ? -1 : 1));
    return found.map(({ entry, distance }) => (near ? { id: entry.id, distanceKm: distance } : { id: entry.id }));
  }
}

/** Checks `search`'s options. Gives the most places to return: 0 when the options leave nothing to find. */
export function searchLimit(options: SearchOptions): number {
  const { near } = options;
  const limit = options.limit ?? 20;
  if (near && !isPoint(near)) throw new RangeError("search: near's lat must be between -90 and 90 and lon between -180 and 180");
  if (!Number.isInteger(limit) || limit < 0) throw new RangeError("search: limit must be a whole number 0 or more");
  return options.kinds?.length === 0 || options.groups?.length === 0 ? 0 : limit;
}
