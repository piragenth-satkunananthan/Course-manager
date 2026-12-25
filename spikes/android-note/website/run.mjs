// node website/run.mjs <folder with node_modules>            writes the made-up Notes and what the website does with them
// node website/run.mjs <folder with node_modules> <file>     checks the Notes the phone's editor made
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const modules = resolve(process.argv[2], "node_modules");
const require = createRequire(resolve(modules, "x.js"));
const { build } = require("esbuild");
const { chromium } = require("playwright");

const out = await build({ entryPoints: [`${here}/oracle.ts`], bundle: true, write: false, format: "iife", globalName: "oracle", nodePaths: [modules], alias: { "@": resolve(here, "../../../src") }, logLevel: "error" });
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.setContent("<!doctype html><body></body>");
  await page.addScriptTag({ content: out.outputFiles[0].text });
  if (process.argv[3]) {
    const docs = JSON.parse(readFileSync(process.argv[3], "utf8"));
    const bad = await page.evaluate((d) => window.oracle.check(d), docs);
    console.log(`${docs.length} Notes checked, ${bad.length} bad`);
    bad.slice(0, 10).forEach((b) => console.log(" ", b));
    process.exitCode = bad.length ? 1 : 0;
  } else {
    const r = await page.evaluate(() => window.oracle.run());
    console.log(`${Object.keys(r.notes).length} Notes, ${r.cases.length} cases`, r.problems);
    const res = `${here}/../app/src/test/resources`;
    writeFileSync(`${res}/notes.json`, JSON.stringify(r.notes, null, 1));
    writeFileSync(`${res}/website.json`, `[\n${r.cases.map((c) => JSON.stringify(c)).join(",\n")}\n]\n`);
  }
} finally {
  await browser.close();
}
