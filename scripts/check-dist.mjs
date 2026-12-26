// Checks the built package as an app meets it. Each entry point must exist,
// give what it is for, and reach only the modules it may, so React Native and
// browsers can load the shared ones, and reading places and sending feedback
// stay apart. The types must hold up in an app that checks them in full.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
const { exports } = JSON.parse(readFileSync(new URL("package.json", root), "utf8"));
const isNode = (spec) => spec.startsWith("node:") || builtinModules.includes(spec);
const expo = (...names) => (spec) => names.includes(spec);

/** Each entry point: a name it must export, and what it may import from outside the package. */
const ENTRIES = {
  "./places": { gives: "openPlaces", allows: () => false },
  "./places/node": { gives: "nodeFileStorage", allows: isNode },
  "./places/expo": { gives: "expoFileStorage", allows: expo("expo-file-system") },
  "./places/expo-sqlite": { gives: "expoSqliteDatabase", allows: expo("expo-asset", "expo-file-system", "expo-sqlite") },
  "./feedback": { gives: "createFeedbackClient", allows: () => false },
};

const problems = [];
const name = (url) => url.href.slice(root.href.length);
const SPECIFIERS = [
  /\b(?:import|export)\b[^"'`;]*?\bfrom\s*["']([^"']+)["']/g, // import x from "y", export * from "y"
  /\bimport\s*["']([^"']+)["']/g, // import "y"
  /\b(?:import|require)\s*\(\s*["'`]([^"'`]+)["'`]/g, // import("y"), require("y"), and import("y").T in types
];
const importsOf = (url) => {
  const text = readFileSync(url, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  return SPECIFIERS.flatMap((pattern) => [...text.matchAll(pattern)].map((m) => m[1]));
};

for (const entry of new Set([...Object.keys(ENTRIES), ...Object.keys(exports)])) {
  if (entry === "./package.json") continue;
  const target = exports[entry];
  const expected = ENTRIES[entry];
  if (!target || !expected) {
    problems.push(target ? `${entry} is not in ENTRIES: say what it gives and may import` : `package.json does not export ${entry}`);
    continue;
  }
  const folder = new URL(`dist/${entry.split("/")[1]}/`, root).href;
  const seen = new Set();
  const walk = (url) => {
    if (seen.has(url.href)) return;
    seen.add(url.href);
    if (!url.href.startsWith(folder)) problems.push(`${entry} reaches ${name(url)}, outside its own folder`);
    if (!existsSync(url)) return void problems.push(`${name(url)} is missing`);
    for (const spec of importsOf(url)) {
      if (spec.startsWith(".")) walk(new URL(url.href.endsWith(".d.ts") ? spec.replace(/\.js$/, ".d.ts") : spec, url));
      else if (!expected.allows(spec)) problems.push(`${name(url)}, which ${entry} loads, imports ${spec}`);
    }
  };
  walk(new URL(target.default, root));
  const files = [...seen];
  walk(new URL(target.types, root));
  if (problems.length > 0) continue;
  if (entry.includes("expo")) {
    // Node has no Expo to load it with, so check that its files parse and that it names its export.
    const file = new URL(target.default, root);
    for (const href of files) execFileSync(process.execPath, ["--check", fileURLToPath(href)], { stdio: "inherit" });
    if (!new RegExp(`export (async )?(function|const) ${expected.gives}\\b`).test(readFileSync(file, "utf8"))) problems.push(`${entry} does not export ${expected.gives}`);
  } else if (typeof (await import(new URL(target.default, root).href))[expected.gives] !== "function") {
    problems.push(`${entry} does not export ${expected.gives}`);
  }
  console.log(`${entry} loads ${files.length} files`);
}

if (problems.length === 0) {
  // An app that does not skip library types, with only the DOM's, as in a browser or React Native.
  const app = mkdtempSync(join(tmpdir(), "ocdb-js-app-"));
  try {
    mkdirSync(join(app, "node_modules/@opencampingdb"), { recursive: true });
    symlinkSync(fileURLToPath(root), join(app, "node_modules/@opencampingdb/ocdb-js"), "dir");
    const uses = Object.entries(ENTRIES).map(([entry, { gives }]) => `import { ${gives} } from "@opencampingdb/ocdb-js${entry.slice(1)}";\nexport const ${gives}IsAFunction: (...args: never[]) => unknown = ${gives};`);
    writeFileSync(join(app, "app.ts"), uses.join("\n"));
    for (const [module, moduleResolution] of [["ESNext", "bundler"], ["NodeNext", "nodenext"]]) {
      const compilerOptions = { module, moduleResolution, target: "ES2022", lib: ["ES2022", "DOM"], types: [], strict: true, skipLibCheck: false, noEmit: true };
      writeFileSync(join(app, "tsconfig.json"), JSON.stringify({ compilerOptions, files: ["app.ts"] }));
      writeFileSync(join(app, "package.json"), JSON.stringify({ type: "module" }));
      execFileSync(fileURLToPath(new URL("node_modules/.bin/tsc", root)), ["-p", app], { stdio: "inherit" });
    }
    console.log("the types hold up in an app");
  } catch {
    problems.push("an app that uses the package does not typecheck");
  } finally {
    rmSync(app, { recursive: true, force: true });
  }
}

if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exit(1);
}
