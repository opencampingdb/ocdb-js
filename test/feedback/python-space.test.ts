import { describe, expect, it } from "vitest";
import { PYTHON_SPACE, validateSubmission } from "../../src/feedback/index.js";

/**
 * What Python 3.12's `re` matches with \s, as JavaScript character class
 * contents: every code point outside the surrogates tested against
 * `re.fullmatch`. The data repository's validator reads values with it.
 */
const PY_SPACE =
  "\\u{9}-\\u{d}\\u{1c}-\\u{20}\\u{85}\\u{a0}\\u{1680}\\u{2000}-\\u{200a}\\u{2028}-\\u{2029}\\u{202f}\\u{205f}\\u{3000}";

const PLACE = "ocdb_01JBXK3M8Q4R5S6T7V8W9X0YZA";
const base = { device: "3b241101-e2bb-4255-8caf-4136c566a962", app_version: "1.0.0", consent: true };
const email = (value: string) => validateSubmission({ ...base, type: "report", place: PLACE, report: { kind: "fact", fact: "email", value } });

/** Every character the class contents name. */
function characters(contents: string): string[] {
  const out: string[] = [];
  for (const [, from, to] of contents.matchAll(/\\u\{([0-9a-f]+)\}(?:-\\u\{([0-9a-f]+)\})?/g)) {
    for (let c = parseInt(from!, 16); c <= parseInt(to ?? from!, 16); c++) out.push(String.fromCodePoint(c));
  }
  return out;
}

describe("Python's whitespace", () => {
  it("is the set the data repository's validator checks records against", () => {
    expect(PYTHON_SPACE).toBe(PY_SPACE);
  });

  it("is refused anywhere in an email address, as the data repository's validator refuses it", () => {
    expect(email("stay@example.com.au").ok).toBe(true);
    const spaces = characters(PYTHON_SPACE);
    expect(spaces).toContain("\u001c");
    expect(spaces).toContain("\u0085");
    for (const c of spaces) {
      expect(email(`st${c}ay@example.com.au`).ok).toBe(false);
      expect(email(`stay@exam${c}ple.com.au`).ok).toBe(false);
      expect(email(`stay@example.co${c}m`).ok).toBe(false);
    }
  });
});
