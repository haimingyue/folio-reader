const fs = require("node:fs"),
  path = require("node:path");
module.exports = async (a, name, assert, launch, peer, dir, root) => {
  const errors = [];
  async function open(p, file, width) {
    p.setDefaultTimeout(9500);
    p.on("pageerror", (e) => errors.push(e.message));
    await p.setViewportSize({ width, height: 885 });
    await p.evaluate(async (file) => {
      window.plugin = app.plugins.plugins["folio-reader"];
      app.workspace.leftSplit.collapse();
      window.openReader = async () => {
        const leaf = app.workspace.getLeaf("tab");
        await leaf.openFile(app.vault.getFileByPath(file));
        window.reader = leaf.view;
        await reader.loading;
      };
      await openReader();
    }, file);
    await p.waitForFunction(
      () => !!reader.book && !reader.busy && reader.left.doc.querySelector("p"),
    );
    await p.waitForTimeout(500);
    assert.equal(await p.evaluate(() => plugin.highlights.mode), undefined);
  }
  await open(a, name, 1520);
  await a.evaluate(() => plugin.manageSync());
  const panel = a.locator(".modal").filter({ hasText: "跨设备高亮同步" });
  await panel.locator("input[type=text]").last().fill("书房电脑");
  await a.keyboard.press("Tab");
  await a.waitForFunction(() => plugin.highlights.deviceName === "书房电脑");
  await panel.getByRole("combobox").selectOption("ask");
  await a.waitForFunction(() => plugin.highlights.mode === "ask");
  await panel.screenshot({ path: ".test/progress-settings.png" });
  await a.keyboard.press("Escape");
  assert.equal(await a.evaluate(() => plugin.highlights.enabled), false);
  const hash = await a.evaluate(() => reader.book.hash);
  const ad = await a.evaluate(() => plugin.highlights.device);
  const sub = path.join("Folio Reader", "Progress"),
    file = ad + ".json";
  const source = path.join(root, "vault", sub, file),
    target = path.join(dir, sub, file);
  const turn = async () => {
    await a.evaluate(async () => {
      await reader.turn(1);
      await reader.preview;
      await plugin.progress.run();
    });
    return JSON.parse(fs.readFileSync(source, "utf8"));
  };
  assert(!fs.existsSync(source), "opening a book should not publish a position");
  await turn();
  const initial = await turn();
  assert.equal(initial.name, "书房电脑");
  const pos = initial.books[hash];
  assert.equal(pos.index, 1);
  assert.ok(pos.ratio > 0 && pos.cfi && pos.check, JSON.stringify(pos));
  assert.ok(!/\.epub|轮船进港|pending|excerpt|password/.test(JSON.stringify(initial)));
  assert.ok(!fs.existsSync(path.join(root, "vault", "Folio Reader", "Highlights")));
  console.log("INDEPENDENT OPT-IN, CFI AND DEVICE LABEL OK", pos.index, pos.ratio);
  await launch(peer, async (b) => {
    await open(b, "moved.epub", 805);
    const bd = await b.evaluate(async () => {
      await plugin.highlights.configureProgress("ask", "笔记本", "Folio Reader");
      plugin.data.size = 24;
      reader.reflow();
      return plugin.highlights.device;
    });
    const own = path.join(dir, sub, bd + ".json");
    const prompt = b.locator(".folio-resume");
    const transfer = () => {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(source, target);
    };
    transfer();
    await prompt.waitFor();
    assert.match(await prompt.innerText(), /书房电脑/);
    assert.equal(await b.evaluate(() => reader.index), 0);
    await b.locator(".folio-root").screenshot({ path: ".test/progress-alert.png" });
    await prompt.getByText("留在当前位置").click();
    await b.evaluate(() => plugin.progress.run());
    assert.equal(await prompt.count(), 0);
    await b.evaluate(() =>
      app.commands.executeCommandById("folio-reader:check-reading-progress"),
    );
    await prompt.getByText("跳转到最新进度").click();
    await b.waitForFunction(() => !reader.busy && reader.index === 1);
    const top = await b.evaluate(
      (pos) => reader.book.range(reader.left.doc, pos, 1).getBoundingClientRect().top,
      pos,
    );
    assert.ok(top > -3 && top < 50, "expected verified CFI near top, got " + top);
    await b.waitForTimeout(1150);
    assert.ok(!fs.existsSync(own), "resume must not echo progress");
    console.log("LIVE REMINDER, STAY, EXPLICIT CHECK, CFI ACROSS LAYOUTS AND NO ECHO OK");
    await b.evaluate(async () => {
      await plugin.highlights.configureProgress("auto", "笔记本", "Folio Reader");
    });
    await turn();
    transfer();
    await prompt.waitFor();
    assert.equal(await b.evaluate(() => reader.index), 1);
    const before = await b.evaluate(() => reader.left.win.scrollY);
    await b.evaluate(async () => {
      await reader.leaf.setViewState({ type: "empty" });
      await openReader();
    });
    await b.waitForFunction(
      (y) => !reader.busy && reader.index === 1 && reader.left.win.scrollY > y + 100,
      before,
    );
    await b.waitForTimeout(900);
    assert.ok(!fs.existsSync(own), "auto resume echoed to peer");
    const remote = JSON.parse(fs.readFileSync(source, "utf8"));
    remote.books[hash].time = Date.now();
    remote.books[hash].ratio = 0.23;
    remote.books[hash].check = "bad";
    fs.writeFileSync(target, JSON.stringify(remote));
    await prompt.waitFor();
    await prompt.getByText("跳转到最新进度").click();
    await b.waitForFunction(() => !reader.busy && Math.abs(reader.ratio - 0.23) < 0.01);
    await b.evaluate(() => reader.left.win.scrollBy(0, 280));
    await b.waitForFunction(() => plugin.progress.state.mine[reader.book.hash]);
    await b.evaluate(() => plugin.progress.run());
    assert.ok(JSON.parse(fs.readFileSync(own, "utf8")).books[hash].cfi);
    await b.evaluate(() =>
      plugin.highlights.configureProgress(undefined, "笔记本", "Folio Reader"),
    );
    const saved = fs.readFileSync(own, "utf8");
    await b.evaluate(() => reader.left.win.scrollBy(0, 300));
    await b.waitForTimeout(1200);
    assert.equal(fs.readFileSync(own, "utf8"), saved);
    await b.evaluate(() =>
      plugin.highlights.configureProgress("ask", "新设备名", "另一个目录"),
    );
    await b.waitForTimeout(750);
    assert.ok(
      !fs.existsSync(path.join(dir, "另一个目录", "Progress", bd + ".json")),
      "changing the folder published private reading history",
    );
    assert.equal(fs.readFileSync(own, "utf8"), saved);
    console.log(
      "AUTO ON OPEN, LIVE ASK, PERCENT FALLBACK, SCROLL, LOCAL MODE AND FOLDER ISOLATION OK",
    );
  });
  await a.evaluate(async () => {
    plugin.data.syncDelete = false;
    const d = reader.left.doc,
      r = d.createRange();
    const n = d.querySelector("p").firstChild;
    r.setStart(n, 1);
    r.setEnd(n, 24);
    const b = reader.record;
    b.note = "随笔.md";
    const mark = {
      ...reader.book.selection(1, r),
      color: "mint",
      id: crypto.randomUUID(),
      path: b.path,
      pending: b.note,
      excerpt: null,
    };
    b.marks.push(mark);
    await plugin.enqueue(b, mark);
    await plugin.deleteHighlight(b, mark, reader.book.ranges(1, d, b.path));
    window.note = app.vault.getFileByPath(b.note);
    const leaf = app.workspace.getLeaf("split");
    await leaf.openFile(note, { active: true, state: { mode: "source" } });
    window.editor = leaf.view.editor;
    window.restore = () => app.commands.executeCommandById("folio-reader:restore-highlights");
  });
  const note = await a.evaluate(() => editor.getValue());
  assert.match(note, /obsidian:\/\/folio-reader/);
  const modal = a.locator(".modal").filter({ hasText: "从 Markdown 摘录恢复高亮" });
  await a.evaluate(() => restore());
  await modal.waitFor();
  await modal.getByRole("combobox").selectOption("rose");
  await modal.screenshot({ path: ".test/recovery-preview.png" });
  await modal.getByText("恢复所选高亮").click();
  await a.waitForFunction(() => reader.record.marks.length === 1);
  assert.ok(
    await a.evaluate(
      () =>
        reader.record.marks[0].color === "rose" &&
        reader.record.marks[0].excerpt === null &&
        reader.left.win.CSS.highlights.get("rose").size === 1,
    ),
  );
  assert.equal(await a.evaluate(() => editor.getValue()), note);
  await a.evaluate(() => restore());
  await modal.waitFor();
  assert.ok(await modal.getByText("恢复所选高亮").isDisabled());
  await modal.getByText("取消").click();
  await a.locator(".folio-undo").last().click();
  await a.waitForFunction(() => reader.record.marks.length === 0);
  await a.evaluate(() => restore());
  await modal.waitFor();
  await a.evaluate(() => editor.setValue(editor.getValue() + "\nEdited"));
  await modal.getByText("恢复所选高亮").click();
  await a.evaluate(() => plugin.writing);
  assert.equal(await a.evaluate(() => reader.record.marks.length), 0);
  assert.deepEqual(errors, []);
  console.log("MARKDOWN PREVIEW, COLOR, DEDUPE, NO NOTE WRITES, UNDO AND STALE PREVIEW OK");
};
