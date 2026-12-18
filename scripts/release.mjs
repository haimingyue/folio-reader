import { createHash } from "node:crypto";
import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  readdirSync,
  lstatSync,
  existsSync,
} from "node:fs";
import assert from "node:assert/strict";
import JSZip from "jszip";
import { Script } from "node:vm";

const text = (path) => readFileSync(path, "utf8").replaceAll("\r\n", "\n");
const json = (path) => JSON.parse(text(path));
const sha = (data) => createHash("sha256").update(data).digest("hex");
const pkg = json("package.json"),
  manifest = json("manifest.json");
const { id, version, minAppVersion } = manifest;
const releases = json("versions.json");
assert.equal(id, "folio-reader");
assert.equal(manifest.name, "Folio Reader");
assert.match(id, /^[a-z][a-z0-9-]+$/);
assert(!id.includes("obsidian"));
assert.equal(pkg.name, id);
assert.equal(pkg.version, version);
assert.equal(pkg.license, "MIT");
assert.equal(manifest.isDesktopOnly, true);
assert.equal(releases[version], minAppVersion);
for (const value of [
  version,
  minAppVersion,
  ...Object.keys(releases),
  ...Object.values(releases),
])
  assert.match(value, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
if (process.env.GITHUB_REF_TYPE === "tag")
  assert.equal(process.env.GITHUB_REF_NAME, version, "release tag must match manifest.version");
if (process.env.FOLIO_RELEASE_TAG)
  assert.equal(process.env.FOLIO_RELEASE_TAG, version, "wrong tag");
assert.match(manifest.description, /^.{1,249}\.$/);
assert(manifest.author.trim());
const readme = text("README.md");
const chineseGuide = text("README.zh-CN.md");
const lock = json("package-lock.json");
assert.equal(lock.packages[""].version, version, "npm lockfile needs updating");
assert.equal(lock.packages[""].name, id);
assert.equal(lock.lockfileVersion, 3);
for (const word of [
  version,
  minAppVersion,
  "AnkiConnect",
  "Books-Club",
  "VIP",
  "SVIP",
  "https://books-club.cn/api",
  "/membership/status",
  "DeepSeek",
  "Qwen",
  "MIT",
  "ECDICT",
  "Optional payment",
  "Privacy",
  "RESTORE.md",
])
  assert(readme.includes(word), "Missing disclosure: " + word);
assert(text("CHANGELOG.md").includes("## " + version));
for (const m of (readme + "\n" + chineseGuide).matchAll(/\]\(([^)]+)\)/g)) {
  const file = m[1].split("#")[0];
  if (file && !/^(?:https?:\/\/|obsidian:\/\/folio-reader\?)/.test(file))
    assert(existsSync(decodeURIComponent(file)), "Broken link: " + file);
}
const assets = ["main.js", "manifest.json", "styles.css"];
const manual = [...assets, "LICENSE", "THIRD-PARTY-NOTICES.txt"];
const code = text("main.js");
new Script(code);
for (const f of manual) assert(readFileSync(f).length > 32);
for (const f of manual.slice(3))
  assert(code.includes(text(f).trim()), "Missing bundled license " + f);
const imports = new Set([...code.matchAll(/\brequire\(["']([^"']+)["']\)/g)].map((m) => m[1]));
const allowed = [
  "obsidian",
  "@codemirror/view",
  "node:stream",
  "node:timers",
  "node:crypto",
  "node:http",
  "node:https",
];
for (const mod of imports) assert(allowed.includes(mod), "Unexpected runtime import: " + mod);
assert(imports.has("obsidian"));
assert(
  !/\beval\s*\(|new Function\s*\(|\b(?:innerHTML|outerHTML)\s*=|document\.write\s*\(|\.test[\\/]|[A-Z]:\\Users\\/i.test(
    code,
  ),
  "Review dynamic code or private paths",
);
assert(!/deleteNotes|deleteDecks|updateNoteTags|book-club-project|\.ecdict\.csv/i.test(code));
// Updating a note is confined to the reviewed Anki workflow. Scheduling
// requires opt-in, a fresh example and a second, explicit confirmation.
for (const file of readdirSync("src")) {
  if (!file.endsWith(".ts") || file === "ankiUpdate.ts") continue;
  assert(
    !/\.(?:call|send)\("(?:forgetCards|unsuspend|updateNoteFields|addTags)"/.test(text("src/" + file)),
    "Unexpected Anki write in " + file,
  );
}
assert(chineseGuide.includes("遗忘并重新激活"), "Missing scheduling disclosure");
const staticFiles = [
  ".gitignore",
  ".gitattributes",
  "package.json",
  "package-lock.json",
  "tsconfig.json",
  "manifest.json",
  "versions.json",
  "styles.css",
  "eslint.config.mjs",
  "README.md",
  "README.zh-CN.md",
  "CHANGELOG.md",
  "LICENSE",
  "TESTING.md",
  "THIRD-PARTY-NOTICES.txt",
  "RESTORE.md",
  "RELEASING.md",
];
const files = [...staticFiles];
for (const root of ["src", "scripts", "tests", "docs", ".github"]) {
  for (const p of readdirSync(root, { recursive: true })) {
    const name = root + "/" + p.replaceAll("\\", "/");
    const stat = lstatSync(name);
    assert(!stat.isSymbolicLink(), name);
    if (stat.isDirectory()) continue;
    assert(stat.isFile() && stat.size < 3 * 1024 * 1024, name);
    const fixture = name.startsWith("tests/fixtures/1.3.0/");
    const safe = fixture
      ? /\/(?:data\.json|另一篇\.md|随笔\.md|窗边 \+ \(测试\) #1\.epub)$/.test(name)
      : /^(?:src\/[\w-]+\.(ts|js)|src\/types\.d\.ts|scripts\/[\w-]+\.[cm]js|tests\/[\w.-]+\.[cm]js|docs\/[\w-]+\.png|docs\/sample-ecdict\.csv|\.github\/workflows\/check\.yml)$/.test(
          name,
        );
    assert(safe, "Review file before including in repository: " + name);
    files.push(name);
  }
}
files.sort();
for (const file of files) {
  if (/\.(?:png|epub)$/.test(file)) continue;
  const content = text(file);
  assert(
    !/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|(?:sk-|ghp_|github_pat_)[\w-]{24,}|[a-z]:[\\/]Users[\\/]|[a-z]:[\\/]Literature Notes[\\/]/i.test(
      content,
    ),
    "Private data check: " + file,
  );
}
console.log("Local release checks passed", {
  id,
  version,
  minAppVersion,
  sourceFiles: files.length,
});
if (!process.argv.includes("--check")) {
  const dest = "dist/" + version;
  mkdirSync(dest + "/assets", { recursive: true });
  const digests = [];
  function write(name, data) {
    const file = dest + "/" + name;
    writeFileSync(file, data);
    assert.equal(sha(readFileSync(file)), sha(data));
    digests.push(sha(data) + "  " + name);
  }
  for (const file of assets) write("assets/" + file, readFileSync(file));
  for (const [suffix, names] of [
    ["", manual],
    ["-source", files],
  ]) {
    const zip = new JSZip();
    for (const file of names) {
      zip.file(id + "/" + file, readFileSync(file), {
        date: new Date("2000-01-01T00:00:00Z"),
        createFolders: false,
      });
    }
    const bytes = await zip.generateAsync({
      type: "nodebuffer",
      compression: "DEFLATE",
      compressionOptions: { level: 9 },
    });
    const verify = await JSZip.loadAsync(bytes, { checkCRC32: true });
    assert.equal(Object.keys(verify.files).length, names.length);
    for (const file of names)
      assert.deepEqual(
        await verify.file(id + "/" + file).async("nodebuffer"),
        readFileSync(file),
        file,
      );
    write(id + "-" + version + suffix + ".zip", bytes);
  }
  const entry = text("CHANGELOG.md")
    .split("\n## ")
    .find((x) => x.startsWith(version + "\n"));
  assert(entry, "Missing changelog entry");
  write("RELEASE.md", Buffer.from("# " + manifest.name + " " + entry.trimEnd() + "\n"));
  writeFileSync(dest + "/SHA256SUMS", digests.join("\n") + "\n");
  console.log("Verified local files in " + dest + "; no upload performed.");
}
