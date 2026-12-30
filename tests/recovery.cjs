const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const JSZip = require("jszip");
const current = require("../manifest.json");
const fixture = path.resolve("tests/fixtures/1.3.0");
const legacyBook = "窗边 + (测试) #1.epub";
const oldZipDigest = "14314dfa75759cd05e7dd7a0930ea8217572f0bfb5506aa425f712410032085e";
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
const pluginFiles = ["manifest.json", "main.js", "styles.css", "THIRD-PARTY-NOTICES.txt"];
const upgradedText = "Reading rewards patience";
const files = [
  "已移动.epub",
  "随笔.md",
  "另一篇.md",
  ".obsidian/workspace.json",
  ...[...pluginFiles, "data.json"].map((f) => ".obsidian/plugins/folio-reader/" + f),
];
const read = (base, file) => fs.readFileSync(path.join(base, file));
const snapshot = (base) => Object.fromEntries(files.map((f) => [f, sha(read(base, f))]));
function copy(from, to, assert) {
  for (const f of files) {
    const dest = path.join(to, f);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(from, f), dest);
  }
  assert.deepEqual(snapshot(from), snapshot(to));
}
exports.run = async ({ dir, root, plug, launch, assert }) => {
  assert.equal(dir, path.join(root, "vault"));
  assert.equal(path.dirname(root), path.resolve(".test"));
  const source = process.env.FOLIO_LEGACY_ZIP;
  if (!source) throw Error("Set FOLIO_LEGACY_ZIP to the archived 1.3.0 installation package.");
  const bytes = fs.readFileSync(source);
  assert.equal(sha(bytes), oldZipDigest, "Archive is not the original pinned 1.3.0 build");
  const archive = await JSZip.loadAsync(bytes, { checkCRC32: true });
  for (const name of pluginFiles)
    fs.writeFileSync(
      path.join(plug, name),
      await archive.file("folio-reader/" + name).async("nodebuffer"),
    );
  for (const name of ["随笔.md", "另一篇.md"])
    fs.copyFileSync(path.join(fixture, name), path.join(dir, name));
  fs.copyFileSync(path.join(fixture, legacyBook), path.join(dir, "已移动.epub"));
  fs.copyFileSync(path.join(fixture, "data.json"), path.join(plug, "data.json"));
  // Capture the pre-upgrade layout too. Otherwise the upgraded reader tab
  // reopens during rollback and snaps a saved 40% to a new page boundary.
  const leaf = {
    id: "b513e60be56a3bb1",
    type: "leaf",
    state: { type: "markdown", state: { file: "随笔.md", mode: "preview" } },
  };
  const tabs = { id: "c777ab81a74957a2", type: "tabs", children: [leaf] };
  const workspace = {
    main: { id: "acf6ab9500dcf753", type: "split", children: [tabs], direction: "vertical" },
    active: leaf.id,
    lastOpenFiles: [],
  };
  fs.writeFileSync(path.join(dir, ".obsidian/workspace.json"), JSON.stringify(workspace));
  const before = path.join(root, "before"),
    after = path.join(root, "after");
  copy(dir, before, assert);
  const old = snapshot(before);
  await launch(false, "baseline");
  // Clicking the legacy link in the baseline run itself changes the reading position.
  copy(before, dir, assert);
  assert.deepEqual(read(before, "另一篇.md"), read(fixture, "另一篇.md"));
  for (const name of pluginFiles) fs.copyFileSync(name, path.join(plug, name));
  await launch(false, "upgrade");
  copy(dir, after, assert);
  const saved = snapshot(after);
  assert.notEqual(saved["另一篇.md"], old["另一篇.md"]);
  assert.equal(saved["已移动.epub"], old["已移动.epub"]);
  assert.equal(saved["随笔.md"], old["随笔.md"]);
  assert(read(after, "另一篇.md").includes(upgradedText));
  copy(before, dir, assert);
  assert.deepEqual(snapshot(dir), old);
  await launch(false, "rollback");
  assert.deepEqual(read(dir, "另一篇.md"), read(fixture, "另一篇.md"));
  assert.deepEqual(snapshot(after), saved);
  assert.deepEqual(snapshot(before), old);
  copy(after, dir, assert);
  await launch(false, "resume");
  assert.deepEqual(read(dir, "另一篇.md"), read(after, "另一篇.md"));
  console.log("BACKUP, UPGRADE, SEPARATE BILINGUAL SNAPSHOT, 1.3.0 ROLLBACK AND RE-UPGRADE OK");
};
exports.verify = async (p, phase, assert) => {
  p.setDefaultTimeout(7000);
  const modern = phase === "upgrade" || phase === "resume";
  const version = modern ? current.version : "1.3.0";
  const expected = phase === "resume" ? 4 : 3;
  await p.setViewportSize({ width: 1310, height: 850 });
  const state = await p.evaluate(async () => {
    const plugin = app.plugins.plugins["folio-reader"];
    const b = Object.values(plugin.data.books)[0];
    const data = {
      version: plugin.manifest.version,
      note: b.note,
      colors: b.marks.map((m) => m.color),
      index: b.position.index,
      ratio: b.position.ratio,
    };
    app.workspace.leftSplit.collapse();
    const leaf = app.workspace.getLeaf(true);
    window.review = leaf;
    await leaf.setViewState({
      type: "markdown",
      state: { file: "另一篇.md", mode: "preview" },
      active: true,
    });
    await app.workspace.revealLeaf(leaf);
    return data;
  });
  assert.equal(state.version, version);
  assert.equal(state.note, "另一篇.md");
  assert.equal(state.index, 1);
  assert.ok(state.ratio >= 0 && state.ratio <= 1);
  if (phase !== "resume") assert.equal(state.ratio, 0.4);
  assert.equal(state.colors.length, expected);
  for (const color of ["sky", "rose", "honey"]) assert(state.colors.includes(color));
  const note = p.locator(".markdown-preview-view:visible");
  const old = note
    .locator('a[href^="obsidian://folio-reader"]')
    .filter({ hasText: /返回原文|↩/ });
  const href = read(fixture, "另一篇.md")
    .toString()
    .match(/obsidian:\/\/folio-reader[^)]+/)[0];
  // From 1.15.2 the reading view rewrites only the rendered URL. The legacy
  // Markdown stays identical so that the older version can still use it.
  const displayed = modern ? href.replace("&path=", "&epub=") : href;
  const link = old.and(p.locator('a[href="' + displayed + '"]')).first();
  await link.click();
  await p.waitForFunction(() =>
    [...document.querySelectorAll(".folio-stage iframe")].some((el) => {
      const d = el.contentDocument;
      const r = d.defaultView.CSS.highlights.get("locate")?.values().next().value;
      return r && d.querySelector('[data-anchor="second"]')?.contains(r.startContainer);
    }),
  );
  console.log(
    "LEGACY LINK + COLORS + BINDING + PROGRESS OK",
    phase,
    version,
    state.index,
    state.ratio,
  );
  if (!modern) return;
  if (phase === "upgrade") {
    const chapter = p.frameLocator(".folio-stage iframe").first();
    await chapter
      .locator("h1")
      .first()
      .evaluate((el) => {
        el.scrollIntoView({ block: "center" });
        const d = el.ownerDocument,
          r = d.createRange(),
          s = d.getSelection();
        d.defaultView.focus();
        r.selectNodeContents(el);
        s.removeAllRanges();
        s.addRange(r);
      });
    await p.locator('.folio-actions button[aria-label="薄荷"]').click();
    await p.waitForFunction(
      () => Object.values(app.plugins.plugins["folio-reader"].data.books)[0].marks.length === 4,
    );
    const ran = await p.evaluate(async () => {
      const host = app.plugins.plugins["folio-reader"];
      await host.writing;
      await host.saving;
      const b = Object.values(host.data.books)[0];
      const mark = b.marks.find((m) => m.color === "mint");
      if (!mark || mark.pending !== undefined) throw Error("Highlight not committed");
      await review.setViewState({
        type: "markdown",
        state: { file: b.note, mode: "source" },
        active: true,
      });
      await app.workspace.revealLeaf(review);
      app.workspace.setActiveLeaf(review, { focus: true });
      const ed = review.view.editor;
      const i = ed.getValue().indexOf("^folio-" + mark.id);
      if (i < 0) throw Error("Excerpt missing from bound note");
      ed.setCursor(ed.offsetToPos(i - 1));
      return app.commands.executeCommandById("folio-reader:add-translation");
    });
    assert(ran);
    await p.getByLabel("译文", { exact: true }).fill(upgradedText);
    await p.getByRole("button", { name: "添加译文", exact: true }).click();
    await p.evaluate(async () => {
      await review.view.save();
      await app.plugins.plugins["folio-reader"].persist();
    });
  } else {
    const found = await p.evaluate(async () => {
      const file = app.vault.getFileByPath("另一篇.md");
      const text = await app.vault.read(file);
      return text.includes("%%folio-tr:") && text.includes("Reading rewards patience");
    });
    assert(found);
    await p.evaluate(async () => {
      app.workspace.setActiveLeaf(review, { focus: true });
      await app.workspace.revealLeaf(review);
    });
    const newLink = old.first();
    assert.notEqual(await newLink.getAttribute("href"), displayed);
    await newLink.click();
    await p.waitForFunction(() =>
      [...document.querySelectorAll(".folio-stage iframe")].some((el) => {
        const d = el.contentDocument;
        const r = d.defaultView.CSS.highlights.get("locate")?.values().next().value;
        return r && d.querySelector("h1")?.contains(r.startContainer);
      }),
    );
  }
};
