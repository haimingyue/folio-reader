const { readFileSync } = require("node:fs");

module.exports = async (p, assert) => {
  p.setDefaultTimeout(5500);
  const btn = (label) => p.locator('.folio-root button[aria-label="' + label + '"]');
  const side = btn("在旁边打开本书摘录");
  const chapter = p.frameLocator(".folio-stage iframe").first();
  const field = (selector) => chapter.locator(selector).first();
  const select = async (selector) => {
    await field(selector).evaluate((el) => {
      el.scrollIntoView({ block: "center" });
      const d = el.ownerDocument,
        selection = d.getSelection(),
        r = d.createRange();
      r.selectNodeContents(el);
      selection.removeAllRanges();
      selection.addRange(r);
    });
    await p.waitForTimeout(320);
    await p.locator(".folio-actions").waitFor();
  };
  const flush = () =>
    p.evaluate(async () => {
      await window.folio.writing;
      await window.folio.saving;
    });
  const data = () => p.evaluate(() => window.reader().record);
  const note = (name) =>
    p.evaluate((name) => {
      const file = app.vault.getFileByPath(name);
      return window.folio.editorFor(file)?.getValue() ?? app.vault.read(file);
    }, name);
  const choose = (name) => p.locator(".suggestion-item").filter({ hasText: name }).first().click();
  const open = async (name) => {
    await p.evaluate(async (name) => {
      const ws = app.workspace;
      const leaf = window.reader()?.leaf || ws.getLeaf();
      await leaf.openFile(app.vault.getFileByPath(name), { active: true });
      await ws.revealLeaf(leaf);
    }, name);
    await field("h1").waitFor();
    await p.waitForTimeout(300);
  };
  await p.setViewportSize({ width: 1450, height: 880 });
  await p.evaluate(() => {
    app.workspace.leftSplit.collapse();
    window.folio = app.plugins.plugins["folio-reader"];
    window.reader = () => app.workspace.getLeavesOfType("folio-reader-view")[0]?.view;
    Object.defineProperty(navigator.clipboard, "writeText", {
      configurable: true,
      value: async (text) => {
        window.clip = text;
      },
    });
  });
  assert.equal(await p.evaluate(() => navigator.onLine), false);
  await open("已移动.epub");
  const legacy = readFileSync("tests/fixtures/1.3.0/另一篇.md", "utf8");
  assert.equal(await note("另一篇.md"), legacy);
  assert.equal((await data()).marks.length, 3);
  assert.equal((await data()).position.index, 1);
  await side.click();
  const live = p.locator(".is-live-preview .folio-return:visible").first();
  await live.waitFor();
  await side.click();
  const layout = await p.evaluate(async () => {
    const ws = app.workspace,
      reader = window.reader();
    ws.setActiveLeaf(reader.leaf, { focus: true });
    const ran = app.commands.executeCommandById("folio-reader:open-excerpts");
    await Promise.all([reader.openExcerpts(), reader.openExcerpts()]);
    return {
      ran,
      notes: ws.getLeavesOfType("markdown").map((l) => l.view.file.path),
      separate: ws.getLeavesOfType("markdown")[0].parent !== reader.leaf.parent,
    };
  });
  assert.deepEqual(layout, { ran: true, notes: ["另一篇.md"], separate: true });
  await p.waitForTimeout(300);
  await p.mouse.move(4, 5);
  await p.screenshot({ path: ".test/notes.png" });
  const repeated = '[data-anchor="second"]';
  const verifySecond = async () => {
    await live.click();
    await p.waitForFunction(() => {
      const d = document.querySelector(".folio-stage iframe")?.contentDocument;
      if (!d) return false;
      const hit = d.defaultView.CSS.highlights.get("locate")?.values().next().value;
      return !!hit && d.querySelector('[data-anchor="second"]')?.contains(hit.startContainer);
    });
  };
  await verifySecond();
  await btn("阅读设置").click();
  await p.locator(".menu-item").filter({ hasText: "增大字号" }).click();
  await p.setViewportSize({ width: 1020, height: 770 });
  await p.waitForTimeout(400);
  await verifySecond();
  await field(repeated).click({ position: { x: 30, y: 15 } });
  await btn("删除高亮和对应摘录").click();
  await flush();
  assert.equal((await data()).marks.length, 2);
  assert.ok(
    !(await note("另一篇.md")).includes("^folio-e1b87c3b-fbb2-4d93-8338-b0aa8d8c32b3"),
    JSON.stringify(await p.locator(".notice").allTextContents()),
  );
  assert.ok((await note("另一篇.md")).includes("obsidian://folio-reader?"));
  await p.locator(".folio-undo").last().click();
  await flush();
  assert.equal((await data()).marks.length, 3);
  assert.equal(await note("另一篇.md"), legacy);
  await p.evaluate(() => { window.folio.data.syncDelete = false; });
  await field(repeated).click({ position: { x: 30, y: 15 } });
  await btn("删除高亮，保留摘录").click();
  await flush();
  assert.equal((await data()).marks.length, 2);
  assert.equal(await note("另一篇.md"), legacy);
  await p.setViewportSize({ width: 1450, height: 880 });
  await p.evaluate(async () => {
    const plugins = app.plugins;
    window.reader().leaf.detach();
    await plugins.disablePlugin("folio-reader");
    await plugins.enablePlugin("folio-reader");
    window.folio = plugins.plugins["folio-reader"];
  });
  await verifySecond();
  assert.equal((await data()).marks.length, 2);
  assert.equal(await p.evaluate(() => window.folio.data.syncDelete), false);
  assert.equal(await note("另一篇.md"), legacy);
  console.log("OFFLINE 1.3.0 UPGRADE, SPLIT REUSE AND DUPLICATE SENTENCE OK");

  await p.evaluate(() => {
    for (const l of app.workspace.getLeavesOfType("markdown")) l.detach();
    Object.assign(window.folio.data, { pages: false, adaptive: true, size: 19 });
  });
  const binding = "手记.md";
  const conflict = "书架/窗边的阅读札记 - 摘录.md";
  const manual = "备选.md";
  const original = "# 个人想法\n\n这篇笔记属于另一本书。\n";
  const openManual = () =>
    p.evaluate(async (path) => {
      const ws = app.workspace;
      let leaf = ws.getLeavesOfType("markdown").find((l) => l.view.file?.path === path);
      if (!leaf) {
        leaf = ws.createLeafBySplit(window.reader().leaf, "vertical", false);
        await leaf.openFile(app.vault.getFileByPath(path));
      }
      await ws.revealLeaf(leaf);
      ws.setActiveLeaf(leaf, { focus: true });
      await ws.revealLeaf(window.reader().leaf);
    }, manual);
  for (const [lang, phrase, target] of [
    ["zh", "阅读需要耐心。", "书架/窗边的阅读札记 - 摘录 (2).md"],
    ["en", "Reading takes patience.", "统一/书摘/Notes by the Window - 摘录.md"],
    ["mixed", "讀書要保留 feedback 與「原文」。", binding],
  ]) {
    if (lang === "en")
      await p.evaluate(() => {
        window.folio.data.folder = "统一/书摘";
      });
    await open("书架/" + lang + ".epub");
    if (lang === "zh") {
      await p.evaluate(
        ([name, text]) => app.vault.create(name, text).then(() => {}),
        [conflict, original],
      );
      await side.click();
      await p
        .getByText(/首次新增高亮时将自动创建/)
        .first()
        .waitFor();
      assert.equal(await p.evaluate(() => app.workspace.getLeavesOfType("markdown").length), 0);
      assert.equal(await p.evaluate((t) => !!app.vault.getFileByPath(t), target), false);
    }
    if (lang === "mixed") {
      await side.click();
      await p.locator(".notice button").filter({ hasText: "绑定已有笔记" }).last().click();
      await choose(binding);
      await p.waitForFunction(() =>
        app.workspace.getLeavesOfType("markdown").some((l) => l.view.file?.path === "手记.md"),
      );
      assert.equal((await data()).note, binding);
      await p.evaluate(() => {
        const ed = window.folio.editorFor(app.vault.getFileByPath("手记.md"));
        ed.setValue(ed.getValue() + "编辑中的评论\n");
      });
    }
    await select("p");
    await btn("琥珀").click();
    await flush();
    const record = await data();
    assert.equal(record.note, target);
    assert.equal(record.marks[0].pending, undefined);
    assert.equal(record.marks[0].text, phrase);
    assert.ok((await note(target)).includes(phrase + " [↩]("));
    if (lang === "mixed") assert.ok((await note(target)).includes("编辑中的评论"));
    assert.equal(await note(conflict), original);
    await select("p");
    await btn("复制摘录").click();
    const clip = await p.evaluate(() => window.clip);
    assert.ok(clip.includes(phrase + " [↩]("));
    const params = new URL(clip.match(/\((obsidian:\/\/folio-reader\?[^)]+)\)/)[1]).searchParams;
    assert.equal(params.get("epub"),record.marks[0].path);
    assert.equal(params.has("path"),false);
    for (const k of ["book", "cfi", "check", "chapter"])
      assert.equal(params.get(k), record.marks[0][k]);
    await openManual();
    await p.waitForTimeout(350);
    await select("p");
    if (lang === "en") {
      await btn("切换目标笔记").click();
      await choose(binding);
      await p.waitForTimeout(350);
      assert.ok((await note(binding)).includes(phrase));
    } else {
      await btn("插入到 " + manual).click();
      assert.ok((await note(manual)).includes(phrase));
    }
    assert.equal((await data()).note, target);
    console.log("OFFLINE COPY, INSERT AND AUTO OK", lang, target);
  }
  // A deleted manual target must not silently become a default or the latest note.
  const before = await note(binding);
  const other = await note(manual);
  const missing = "临时摘录.md";
  await p.evaluate((missing) => {
    window.reader().record.note = missing;
  }, missing);
  await select("p:nth-of-type(2)");
  await btn("晴蓝").click();
  await flush();
  const failed = (await data()).marks.find((m) => m.pending === missing);
  assert.ok(failed);
  await p.locator(".notice").filter({ hasText: "请恢复文件或重新绑定" }).first().waitFor();
  assert.equal(await note(binding), before);
  assert.equal(await note(manual), other);
  assert.equal(
    await p.evaluate(() => !!app.vault.getFileByPath("统一/书摘/雙語筆記 Reading - 摘录.md")),
    false,
  );
  await side.click();
  await p.locator(".notice").filter({ hasText: missing }).locator("button").click();
  await choose(binding);
  await p.waitForTimeout(350);
  await select("p:nth-of-type(2)");
  await btn("改为摘录到 " + binding).waitFor();
  await btn("重试自动摘录").click();
  await flush();
  assert.equal((await data()).marks.find((m) => m.id === failed.id).pending, missing);
  assert.equal(await note(binding), before);
  // Recreate only the original path. Exercise a double click and a stale retry after success.
  await p.evaluate((name) => app.vault.create(name, "# 恢复的手记\n").then(() => {}), missing);
  await select("p:nth-of-type(2)");
  await btn("重试自动摘录").evaluate((el) => {
    el.click();
    el.click();
  });
  await flush();
  const once = await note(missing);
  assert.equal(once.split("^folio-" + failed.id).length, 2);
  assert.ok(once.startsWith("# 恢复的手记"));
  assert.equal((await data()).note, binding);
  await p.evaluate(async (id) => {
    const b = window.reader().record,
      m = b.marks.find((m) => m.id === id);
    if (m.pending !== undefined) throw Error("pending flag not cleared");
    await window.folio.enqueue(b, m);
  }, failed.id);
  assert.equal(await note(missing), once);
  await select("p:nth-of-type(2)");
  await btn("蔷薇").click();
  await flush();
  assert.equal(await note(missing), once);
  assert.equal(await note(binding), before);
  await select("p:nth-of-type(2)");
  await btn("删除高亮，保留摘录").click();
  await flush();
  assert.equal(await note(missing), once);
  assert.ok(once.includes("obsidian://folio-reader?"));
  console.log("MISSING BINDING, REBIND, RETRY, RECOLOR, DELETE OK");

  // An explicit redirect is the only operation that should write an old failure to a new binding.
  await p.evaluate(() => {
    window.reader().record.note = "丢失.md";
  });
  await select("p:nth-of-type(3)");
  await btn("琥珀").click();
  await flush();
  await p.evaluate((name) => {
    window.reader().record.note = name;
  }, binding);
  await btn("查看本书高亮").click();
  await p.locator('.folio-items button[aria-label*="待摘录"]').click();
  await p.waitForTimeout(300);
  await select("p:nth-of-type(3)");
  await btn("改为摘录到 " + binding).click();
  await flush();
  assert.ok((await note(binding)).includes("One two three."));
  assert.ok((await data()).marks.every((m) => m.pending === undefined));

  // Rebinding a book while the queue is busy cannot capture an earlier unbound highlight.
  await p.evaluate(async (name) => {
    const b = window.reader().record,
      f = window.folio;
    delete b.note;
    const m = { ...b.marks[0], id: crypto.randomUUID(), pending: "" };
    b.marks.push(m);
    const job = f.enqueue(b, m);
    b.note = name;
    await job;
  }, manual);
  assert.equal(await note(manual), other);
  assert.equal((await data()).note, manual);
  assert.ok((await note("统一/书摘/雙語筆記 Reading - 摘录.md")).includes("讀書要保留"));
  console.log("EXPLICIT REDIRECT AND QUEUED REBIND OK");

  // Replace a generated note in the live editor. The automatic binding must be checked again.
  await open("书架/en.epub");
  const generated = (await data()).note;
  await side.click();
  await p.waitForFunction(
    (name) => window.folio.editorFor(app.vault.getFileByPath(name))?.getValue().includes("Reading takes patience."),
    generated,
  );
  await p.evaluate(
    ([name, text]) => {
      const ed = window.folio.editorFor(app.vault.getFileByPath(name));
      ed.setValue(text);
      const b = window.reader().record;
      const m = { ...b.marks[0], id: crypto.randomUUID(), pending: b.note };
      b.marks.push(m);
      return window.folio.enqueue(b, m);
    },
    [generated, original],
  );
  assert.equal(await note(generated), original);
  assert.equal((await data()).note, "统一/书摘/Notes by the Window - 摘录 (2).md");
  assert.ok((await note((await data()).note)).includes("Reading takes patience."));
  console.log("LIVE EDITOR COLLISION OK");

  // Keep the path but change the EPUB bytes. Dispatch the old link from the 1.3.0 note.
  await p.evaluate(async () => {
    const v = app.vault;
    const file = v.getFileByPath("已移动.epub");
    await v.modifyBinary(file, await v.readBinary(v.getFileByPath("书架/en.epub")));
    const old = await v.read(v.getFileByPath("另一篇.md"));
    const link = document.createElement("a");
    link.href = old.match(/obsidian:\/\/folio-reader\?[^)]+/)[0];
    document.body.appendChild(link);
    link.click();
    link.remove();
  });
  await p.locator(".notice").filter({ hasText: "未找到相同版本" }).waitFor();
  await choose("已移动.epub");
  await p.locator(".notice").filter({ hasText: "文件与原书不一致" }).waitFor();
  assert.equal((await data()).path, "书架/en.epub");
  console.log("MISMATCHED EDITION REJECTED");
};
