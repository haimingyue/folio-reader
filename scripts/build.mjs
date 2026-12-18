import { build } from "esbuild";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

// Community installs download only main.js, manifest.json and styles.css.
// Keep notices with the executable even when no documentation is installed.
const legal = ["LICENSE", "THIRD-PARTY-NOTICES.txt"]
  .map((f) => readFileSync(f, "utf8").trim().replaceAll("\r\n", "\n"))
  .join("\n\n");
const output = await build({
  entryPoints: ["src/main.ts"],
  bundle: true,
  external: ["obsidian", "@codemirror/view", "node:*"],
  format: "cjs",
  // Use JSZip sources with Electron's built-ins. The legacy browser bundle
  // includes a string-evaluating setImmediate shim and pre-minified code.
  platform: "node",
  inject: ["./scripts/timers.mjs"],
  target: "es2020",
  outfile: "main.js",
  banner: { js: "/*!\n" + legal.replaceAll("*/", "* /") + "\n*/" },
  minify: false,
  legalComments: "inline",
  alias: {
    "@xmldom/xmldom": "./src/native.js",
    setimmediate: "node:timers",
    "readable-stream": "node:stream",
    lie: "./scripts/promise.cjs",
  },
  metafile: true,
});
const inputs = Object.keys(output.metafile.outputs["main.js"].inputs);
assert(!inputs.some((f) => /node_modules\/@xmldom|ecdict\.csv|\.test\//i.test(f)));
assert(inputs.includes("src/native.js"));
console.log("Built main.js with bundled licenses. Runtime dependencies:");
console.log(
  [
    ...new Set(
      inputs
        .filter((f) => f.includes("node_modules/"))
        .map((f) => f.split("node_modules/").at(-1).split("/")[0]),
    ),
  ]
    .sort()
    .join(", "),
);
