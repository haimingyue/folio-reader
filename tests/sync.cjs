// Two isolated vaults and profiles, offline. Only transfer the JSON files,
// never data.json, credentials or Markdown. The app watches changes on disk.
const fs = require("node:fs"),
  path = require("node:path");
module.exports = async (a, name, assert, launch, root) => {
  const peer = path.join(root, "second");
  const dir = path.join(peer, "vault");
  const profile = path.join(peer, "obsidian");
  fs.mkdirSync(profile, { recursive: true });
  if (process.env.FOLIO_OBSIDIAN_ASAR)
    fs.copyFileSync(
      process.env.FOLIO_OBSIDIAN_ASAR,
      path.join(profile, path.basename(process.env.FOLIO_OBSIDIAN_ASAR)),
    );
  const dest = path.join(dir, ".obsidian/plugins/folio-reader");
  fs.mkdirSync(dest, { recursive: true });
  for (const f of ["main.js", "manifest.json", "styles.css"])
    fs.copyFileSync(f, path.join(dest, f));
  fs.writeFileSync(
    path.join(dir, ".obsidian/community-plugins.json"),
    JSON.stringify(["folio-reader"]),
  );
  fs.writeFileSync(
    path.join(profile, "obsidian.json"),
    JSON.stringify({
      vaults: { fadaabcd1286ed40: { path: dir, ts: Date.now(), open: true } },
      updateDisabled: true,
    }),
  );
  fs.copyFileSync(path.join(root, "vault", name), path.join(dir, "moved.epub"));
  if (process.argv.includes("--progress"))
    return require("./progress.cjs")(a, name, assert, launch, peer, dir, root);
  const errors = [];
  async function open(p, file) {
    p.setDefaultTimeout(10000);
    p.on("pageerror", (e) => errors.push(e.message));
    await p.setViewportSize({ width: 1440, height: 920 });
    await p.evaluate(async (file) => {
      window.plugin = app.plugins.plugins["folio-reader"];
      window.service = plugin.highlights;
      app.workspace.leftSplit.collapse();
      const leaf = app.workspace.getLeaf();
      await leaf.openFile(app.vault.getFileByPath(file));
      window.reader = leaf.view;
      window.bookData = reader.record;
      window.paragraphOffset = reader.left.doc.querySelector("h1").textContent.length;
      window.add = async (start, end, color = "mint") => {
        const d = reader.left.doc;
        const n = d.querySelector("p").firstChild;
        const r = d.createRange();
        r.setStart(n, start);
        r.setEnd(n, end);
        const m = {
          ...reader.book.selection(0, r),
          path: bookData.path,
          id: crypto.randomUUID(),
          color,
          excerpt: null,
        };
        bookData.marks.push(m);
        reader.paint();
        await plugin.persist();
      };
      window.remove = async (i) => {
        const m = bookData.marks[i];
        await plugin.deleteHighlight(
          bookData,
          m,
          reader.book.ranges(0, reader.left.doc, bookData.path),
        );
      };
    }, file);
    await p.waitForFunction(() => reader.left?.doc.querySelector("p") && !reader.busy);
  }
  async function enable(p) {
    assert.equal(await p.evaluate(() => service.enabled), false);
    await p.evaluate(() => plugin.manageSync());
    const panel = p.locator(".modal").filter({ hasText: "跨设备高亮同步" });
    await panel.locator("input[type=text]").first().fill("读书记录");
    await panel.locator(".checkbox-container").click();
    await p.waitForFunction(() => service.enabled && service.status.includes("上次检查"));
    await panel.getByRole("button", { name: "立即合并" }).click();
    await panel.screenshot({ path: ".test/sync-settings.png" });
    await p.keyboard.press("Escape");
    return p.evaluate(() => service.device);
  }
  const flush = async (p) =>
    p.evaluate(async () => {
      await plugin.writing;
      await service.run(true);
      await plugin.saving;
    });
  const state = (p) =>
    p.evaluate(() =>
      bookData.marks.map((m) => [m.offset - paragraphOffset, m.text.length, m.color]),
    );
  const wait = async (p, expected) => {
    try {
      await p.waitForFunction(
        (s) =>
          JSON.stringify(
            bookData.marks.map((m) => [m.offset - paragraphOffset, m.text.length, m.color]),
          ) === JSON.stringify(s),
        expected,
        { timeout: 8500 },
      );
    } catch (e) {
      console.log(
        "SYNC actual",
        await state(p),
        "expected",
        expected,
        await p.evaluate(() => service.status),
      );
      throw e;
    }
  };
  await open(a, name);
  await a.evaluate(() => add(0, 5));
  const hash = await a.evaluate(() => reader.book.hash);
  const folder = path.join("读书记录", "Highlights", hash);
  const one = path.join(root, "vault", folder),
    two = path.join(dir, folder);
  assert.ok(!fs.existsSync(one));
  const ad = await enable(a);
  const af = path.join(one, ad + ".json");
  const legacy = fs.readFileSync(af, "utf8");
  assert.equal(JSON.parse(legacy).entries.length, 1);
  assert.doesNotMatch(legacy, /position|pending|excerpt|apikey|password|token/i);
  console.log("OPT-IN, CUSTOM FOLDER, LEGACY MIGRATION OK");
  let bd;
  await launch(peer, async (b) => {
    await open(b, "moved.epub");
    assert.equal(await b.evaluate(() => reader.book.hash), hash);
    bd = await enable(b);
    assert.notEqual(ad, bd);
    const bf = path.join(two, bd + ".json");
    await a.evaluate(() => {
      const d = reader.left.doc,
        n = d.querySelector("p").firstChild;
      const r = d.createRange();
      r.setStart(n, 8);
      r.setEnd(n, 11);
      d.defaultView.focus();
      const selection = d.getSelection();
      selection.removeAllRanges();
      selection.addRange(r);
    });
    await a
      .locator(".folio-actions")
      .getByRole("button", { name: "晴蓝", exact: true })
      .click();
    await b.evaluate(() => add(16, 20, "rose"));
    await flush(a);
    await flush(b);
    const send = (file, to) => fs.copyFileSync(file, path.join(to, path.basename(file)));
    send(af, two);
    send(bf, one);
    const all = [
      [0, 5, "mint"],
      [8, 3, "sky"],
      [16, 4, "rose"],
    ];
    await wait(a, all);
    await wait(b, all);
    assert.ok(
      await b.evaluate(
        () =>
          bookData.marks.every((m) => m.path === "moved.epub" && m.pending === undefined) &&
          reader.left.win.CSS.highlights.get("sky").size === 1,
      ),
    );
    assert.equal(await b.evaluate(() => app.vault.getMarkdownFiles().length), 0);
    assert.equal(await a.evaluate(() => app.vault.getMarkdownFiles().length), 3);
    const excerpt = await a.evaluate(() =>
      app.vault.read(app.vault.getFileByPath(bookData.note)),
    );
    assert.equal((excerpt.match(/\[↩\]/g) || []).length, 1);
    console.log("TWO OFFLINE VAULTS, LIVE FILE WATCH, PATH REMAP, NO DUPLICATE EXCERPT OK");
    await b.evaluate(async () => {
      bookData.marks[1].color = "honey";
      await plugin.persist();
    });
    await flush(b);
    send(bf, one);
    all[1][2] = "honey";
    await wait(a, all);
    await a.evaluate(() => remove(0));
    await flush(a);
    send(af, two);
    await wait(b, all.slice(1));
    const stale = path.join(two, ad + ".json");
    fs.writeFileSync(stale, legacy);
    await flush(b);
    assert.deepEqual(await state(b), all.slice(1));
    await a.evaluate(() => app.commands.executeCommandById("folio-reader:undo-delete"));
    await flush(a);
    send(af, two);
    await wait(b, all);
    console.log("RECOLOR, DELETE, STALE SNAPSHOT, UNDO OK");
    await a.evaluate(() => add(25, 28));
    await b.evaluate(() => add(23, 32));
    await flush(a);
    await flush(b);
    send(af, two);
    send(bf, one);
    await wait(a, [...all, [23, 9, "mint"]]);
    await wait(b, [...all, [23, 9, "mint"]]);
    // B already displayed the longer range before any transfer. Wait for
    // BOTH source keys to be observed before testing delete of the union.
    for (const p of [a, b]) {
      await p.waitForFunction(() =>
        bookData.highlightCache.groups?.some(([, keys]) => keys.length === 2),
      );
    }
    await b.evaluate(() => remove(3));
    await flush(b);
    send(bf, one);
    await wait(a, all);
    console.log("CROSS-DEVICE CONTAINMENT, DELETE COMPOSITE OK");
    await flush(a);
    const saved = fs.readFileSync(af, "utf8");
    fs.writeFileSync(af, "{");
    await flush(a);
    assert.equal(fs.readFileSync(af, "utf8"), "{");
    assert.deepEqual(await state(a), all);
    fs.writeFileSync(af, saved);
    await flush(a);
    await b.evaluate(async () => {
      await service.configure(false, service.folder);
    });
    const beforePause = fs.readFileSync(bf, "utf8");
    await b.evaluate(async () => {
      bookData.marks[2].color = "sky";
      await plugin.persist();
    });
    all[2][2] = "sky";
    await a.evaluate(() => add(34, 39));
    await flush(a);
    send(af, two);
    await b.waitForTimeout(800);
    assert.deepEqual(await state(b), all);
    assert.equal(fs.readFileSync(bf, "utf8"), beforePause);
    await b.evaluate(async () => {
      await service.configure(true, service.folder);
    });
    await wait(b, [...all, [34, 5, "mint"]]);
    await flush(b);
    send(bf, one);
    await wait(a, [...all, [34, 5, "mint"]]);
    // Assert the preference first. Give Electron time to commit its profile
    // and verify that the two watchers have stopped writing before restart.
    assert.equal(
      await b.evaluate(() => app.loadLocalStorage("folio-reader.highlight-sync.v1").enabled),
      true,
    );
    await flush(b);
    const lastWrite = fs.statSync(bf).mtimeMs;
    await b.waitForTimeout(2200);
    assert.equal(fs.statSync(bf).mtimeMs, lastWrite);
    assert.equal(
      await a.evaluate(() => app.vault.read(app.vault.getFileByPath(bookData.note))),
      excerpt,
    );
    console.log("DAMAGED FILE PRESERVED, DISABLE AND RESUME OK");
  });
  // Recover from the shared directory without the plugin's local cache.
  fs.renameSync(path.join(dest, "data.json"), path.join(peer, "previous-data.json"));
  await launch(peer, async (b) => {
    await open(b, "moved.epub");
    assert.equal(await b.evaluate(() => service.device), bd);
    assert.equal(await b.evaluate(() => service.enabled), true);
    await flush(b);
    assert.equal((await state(b)).length, 4);
    assert.equal(await b.evaluate(() => app.vault.getMarkdownFiles().length), 0);
    console.log("RESTART, DEVICE ID AND RESTORE WITHOUT DATA.JSON OK");
  });
  assert.deepEqual(errors, []);
};
