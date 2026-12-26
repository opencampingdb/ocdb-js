// Checks the built package: each entry point reaches only the modules it may,
// so React Native and browsers can load the shared ones, and reading places
// and sending feedback stay apart. Then loads the ones Node can.

import { existsSync, readFileSync } from "node:fs";
import { builtinModules } from "node:module";

const root = new URL("../", import.meta.url);
const { exports } = JSON.parse(readFileSync(new URL("package.json", root), "utf8"));
const importsOf = (url) => [...readFileSync(url, "utf8").matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)].map((m) => m[1]);
const isNode = (spec) => spec.startsWith("node:") || builtinModules.includes(spec);

/** What each entry point may import from outside the package. */
const ALLOWED = {
  "./places": () => false,
  "./places/node": isNode,
  "./places/expo": (spec) => spec === "expo-file-system",
  "./places/expo-sqlite": (spec) => ["expo-asset", "expo-file-system", "expo-sqlite"].includes(spec),
  "./feedback": () => false,
};

const problems = [];
for (const [entry, target] of Object.entries(exports)) {
  if (entry === "./package.json") continue;
  const allowed = ALLOWED[entry];
  if (!allowed) {
    problems.push(`${entry} is not in ALLOWED: say what it may import`);
    continue;
  }
  const folder = new URL(`dist/${entry.split("/")[1]}/`, root).href;
  const seen = new Set();
  const walk = (url) => {
    if (seen.has(url.href)) return;
    seen.add(url.href);
    if (!url.href.startsWith(folder)) problems.push(`${entry} reaches ${url.href.slice(root.href.length)}, outside its own folder`);
    if (!existsSync(url)) return void problems.push(`${url.href.slice(root.href.length)} is missing`);
    for (const spec of importsOf(url)) {
      if (spec.startsWith(".")) walk(new URL(spec, url));
      else if (!allowed(spec)) problems.push(`${url.href.slice(root.href.length)}, which ${entry} loads, imports ${spec}`);
    }
  };
  walk(new URL(target.default, root));
  if (!existsSync(new URL(target.types, root))) problems.push(`${target.types} is missing`);
  if (!entry.includes("expo")) await import(new URL(target.default, root).href);
  console.log(`${entry} loads ${seen.size} files`);
}
if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exit(1);
}
