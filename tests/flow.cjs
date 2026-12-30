module.exports = async (p, dir, name, assert) => {
  p.setDefaultTimeout(3900);
  const sleep = (ms) => p.waitForTimeout(ms);
  const frame = p.frameLocator(".folio-stage iframe"),
    ui = (s) => p.locator(".folio-root " + s);
  const btn = (t) => ui('button[aria-label="' + t + '"]');
  const pick = async (selector) => {
    await frame
      .locator(selector)
      .first()
      .evaluate((el) => {
        el.scrollIntoView({ block: "center" });
        const d = el.ownerDocument,
          s = d.getSelection(),
          r = d.createRange();
        r.selectNodeContents(el);
        s.removeAllRanges();
        s.addRange(r);
      });
    await sleep(350);
    await ui(".folio-actions").waitFor();
  };
  const bookState = () =>
    p.evaluate(() => Object.values(app.plugins.plugins["folio-reader"].data.books)[0]);
  const notes = () => p.evaluate(() => app.vault.getMarkdownFiles().map((f) => f.path));
  const count = () => ui(".folio-count").first().innerText();
  console.log("pos", await count());
  assert.ok(!(await count()).includes("100%"));
  await btn("下一页").click();
  await sleep(180);
  console.log("scroll", await count());
  await btn("目录与高亮").click();
  await ui(".folio-items button").nth(1).click();
  const target = '[data-anchor="second"]';
  await frame.locator(target).waitFor();
  // Simulate an automatic binding left behind after the user removed the file.
  await p.evaluate(() => {
    const b = Object.values(app.plugins.plugins["folio-reader"].data.books)[0];
    b.note = "窗边的阅读札记 - 摘录.md";
    b.automaticFolder = "";
  });
  await pick(target);
  await p.screenshot({ path: ".test/toolbar.png" });
  await btn("琥珀").click();
  await sleep(250);
  assert.equal((await bookState()).marks.length, 1);
  const targetName = "窗边的阅读札记 - 摘录.md";
  assert.ok((await notes()).includes(targetName));
  assert.equal((await notes()).length, 3);
  await frame.locator(target).click({ position: { x: 30, y: 15 } });
  await btn("薄荷").click();
  await sleep(180);
  assert.equal((await bookState()).marks[0].color, "mint");
  await frame.locator(target).click({ position: { x: 30, y: 15 } });
  console.log("actions", await ui(".folio-actions").innerText());
  await p.evaluate(() =>
    Object.defineProperty(navigator.clipboard, "writeText", {
      configurable: true,
      value: async (t) => {
        window.copiedClip = t;
      },
    }),
  );
  await btn("复制摘录").click();
  const checkFooters = (s, n) => {
    const lines = s.split(/\r?\n/).filter((line) => line.includes("[↩]"));
    assert.equal(lines.length, n);
    for (const line of lines) {
      assert.match(line, /^> .+\S \[↩\]\(obsidian:\/\/folio-reader\?[^()\s]+\)(?: \^folio-[\w-]+)?$/);
      assert.ok(line.includes("&epub=") && !line.includes("&path="));
    }
  };
  checkFooters(await p.evaluate(() => window.copiedClip), 1);
  await frame.locator(target).click({ position: { x: 30, y: 15 } });
  await btn("插入到 随笔.md").click();
  await sleep(300);
  const text = await p.evaluate(() =>
    app.workspace
      .getLeavesOfType("markdown")
      .find((l) => l.view.file?.name === "随笔.md")
      .view.editor.getValue(),
  );
  console.log("inserted", text.slice(-290));
  assert.ok(text.includes("## 二 · 重读的意义"));
  checkFooters(text, 1);
  assert.ok(text.includes("obsidian://folio-reader?") && text.includes("阅读需要耐心"));
  await frame.locator(target).click({ position: { x: 30, y: 15 } });
  await btn("删除高亮和对应摘录").click();
  await p.evaluate(() => app.plugins.plugins["folio-reader"].writing);
  assert.equal((await bookState()).marks.length, 0);
  const snapshot = await p.evaluate(async (path) => {
    const manual = app.workspace
      .getLeavesOfType("markdown")
      .find((l) => l.view.file?.name === "随笔.md");
    return [manual.view.editor.getValue(), await app.vault.read(app.vault.getFileByPath(path))];
  }, targetName);
  assert.equal(snapshot[0], text);
  assert.equal(snapshot[1].trim(), "");
  await p.locator(".folio-undo").last().click();
  await p.evaluate(() => app.plugins.plugins["folio-reader"].writing);
  assert.equal((await bookState()).marks.length, 1);
  console.log("DEFAULT SYNC DELETE, MANUAL COPY AND CLOSED NOTE UNDO OK");
  await p.evaluate(() => { app.plugins.plugins["folio-reader"].data.syncDelete = false; });
  await frame.locator(target).click({ position: { x: 30, y: 15 } });
  await btn("删除高亮，保留摘录").click();
  await p.evaluate(() => app.plugins.plugins["folio-reader"].writing);
  await p.evaluate(() => { app.plugins.plugins["folio-reader"].data.syncDelete = true; });
  assert.equal((await bookState()).marks.length, 0);
  await p.locator(".notice span").filter({ hasText: "已删除高亮，已保留笔记" }).last().click();
  await btn("阅读设置").click();
  await p.getByText("分页阅读", { exact: true }).click();
  await sleep(250);
  console.log("paged", await count());
  assert.equal(await p.evaluate(() => app.plugins.plugins["folio-reader"].data.auto), true);
  await btn("目录与高亮").click();
  await ui(".folio-items button").first().click();
  await frame.locator("h1").filter({ hasText: "在窗边" }).waitFor();
  await pick("p");
  await btn("晴蓝").click();
  await sleep(600);
  console.log("auto", await notes());
  assert.equal((await notes()).length, 3);
  const note = await p.evaluate(async () => {
    const f = app.vault.getMarkdownFiles().find((f) => f.path.endsWith(" - 摘录.md"));
    return app.vault.read(f);
  });
  assert.ok(note.includes("^folio-") && note.includes("↩"));
  assert.ok(
    note.indexOf("一 · 在窗边") >= 0 && note.indexOf("一 · 在窗边") < note.indexOf("二 · 重读的意义"),
  );
  assert.equal(note.split("↩").length, 3);
  assert.deepEqual(note.match(/^## .*$/gm), ["## 一 · 在窗边", "## 二 · 重读的意义"]);
  await pick("h1");
  await btn("琥珀").click();
  await sleep(550);
  const backfill = await p.evaluate((path) => app.vault.read(app.vault.getFileByPath(path)), targetName);
  assert.deepEqual(backfill.match(/^## .*$/gm), ["## 一 · 在窗边", "## 二 · 重读的意义"]);
  assert.ok(
    backfill.indexOf("> 一 · 在窗边") >= 0 &&
      backfill.indexOf("> 一 · 在窗边") < backfill.indexOf("> 阅读需要耐心。"),
  );
  assert.equal(backfill.split("↩").length, 4);
  checkFooters(backfill, 3);
  console.log("DEFAULT AUTO, H2 GROUPS & BACKFILL OK");
  const live = p.locator(".is-live-preview .folio-return:visible").first();
  await p.screenshot({ path: ".test/live.png" });
  assert.equal(await live.getAttribute("aria-label"), "返回原文");
  assert.equal(await live.evaluate((el) => getComputedStyle(el, "::before").content), '""');
  assert.equal(await p.locator(".cm-line:has(.folio-return) .cm-url.external-link:visible").count(), 0);
  await live.click();
  await frame.locator(target).waitFor();
  await sleep(250);
  assert.ok(
    await frame
      .locator(target)
      .evaluate((el) => el.ownerDocument.defaultView.CSS.highlights.has("locate")),
  );
  console.log("LIVE JUMP OK");
  await btn("目录与高亮").click();
  await ui(".folio-items button").first().click();
  await frame.locator("h1").filter({ hasText: "在窗边" }).waitFor();
  await p.evaluate(async () => {
    const a = app.workspace.getLeavesOfType("markdown").find((l) => l.view.file?.name === "随笔.md");
    await a.view.save();
    await a.setViewState({ type: "markdown", state: { file: "随笔.md", mode: "preview" } });
  });
  const backlink = p.locator('a[href^="obsidian://folio-reader"]').first();
  await backlink.waitFor();
  assert.equal(await backlink.getAttribute("aria-label"), "返回原文");
  assert.equal(await backlink.evaluate((a) => a.parentElement.innerText.trim()), "阅读需要耐心。 ↩");
  await backlink.click();
  await frame.locator(target).waitFor();
  await sleep(200);
  const verify = () =>
    frame.locator(target).evaluate((el) => {
      const w = el.ownerDocument.defaultView,
        r = el.getBoundingClientRect();
      return {
        highlight: w.CSS.highlights.has("locate"),
        left: r.left,
        width: w.innerWidth,
        scroll: w.scrollX,
      };
    });
  const pos = await verify();
  console.log("jump", pos);
  assert.ok(pos.highlight && pos.left >= -1 && pos.left < pos.width);
  await p.screenshot({ path: ".test/jump.png" });
  const fs = require("node:fs"),
    path = require("node:path");
  fs.copyFileSync(path.join(dir, name), path.resolve(".test", name));
  fs.copyFileSync(path.join(dir, "随笔.md"), path.resolve(".test", "随笔.md"));
  await p.evaluate(async (name) => {
    const f = app.vault.getAbstractFileByPath(name);
    await app.fileManager.renameFile(f, "已移动.epub");
  }, name);
  await sleep(350);
  assert.equal((await bookState()).path, "已移动.epub");
  await p.evaluate(async () => {
    app.workspace.getLeavesOfType("folio-reader-view")[0].detach();
  });
  await sleep(450);
  await p.locator('a[href^="obsidian://folio-reader"]').first().click();
  await frame.locator(target).waitFor();
  console.log("renamed", await verify());
  assert.ok((await verify()).highlight);
  await btn("自动摘录与笔记绑定").click();
  await p.locator(".menu-item").filter({ hasText: "已绑定" }).first().click();
  await p.locator(".suggestion-item").filter({ hasText: "另一篇" }).first().click();
  await sleep(180);
  assert.equal((await bookState()).note, "另一篇.md");
  await pick(target);
  await btn("蔷薇").click();
  await sleep(550);
  const second = await p.evaluate(() => app.vault.read(app.vault.getFileByPath("另一篇.md")));
  assert.ok(second.startsWith("# 另一篇") && second.includes("↩"));
  await frame.locator(target).click({ position: { x: 30, y: 15 } });
  await btn("切换目标笔记").click();
  await p.locator(".suggestion-item").filter({ hasText: "另一篇" }).first().click();
  await sleep(500);
  console.log(
    "after switch",
    await p.evaluate(() => app.workspace.getLeavesOfType("markdown").map((l) => l.view.file?.path)),
    (await p.locator("body").innerText()).slice(-250),
  );
  await p.screenshot({ path: ".test/switch.png" });
  const edited = await p.evaluate(() =>
    app.workspace
      .getLeavesOfType("markdown")
      .find((l) => l.view.file?.name === "另一篇.md")
      .view.editor.getValue(),
  );
  assert.equal(edited.split("↩").length, 3);
  assert.equal(edited.match(/^## /gm).length, 1);
  assert.ok(edited.includes("^folio-"));
  const visible = await p
    .locator(".markdown-source-view.is-live-preview .cm-content:visible")
    .innerText();
  assert.equal(visible.split("↩").length, 3);
  assert.ok(!visible.includes("^folio-"));
  // Old links must receive the same icon without rewriting the note on open.
  await p.evaluate(() => {
    const ed = app.workspace.getLeavesOfType("markdown").find((l) => l.view.file?.name === "另一篇.md")
      .view.editor;
    ed.setValue(ed.getValue().replace("[↩](", "[返回原文]("));
    ed.setCursor({ line: 0, ch: 0 });
  });
  await sleep(220);
  assert.equal(await p.locator(".is-live-preview .folio-return:visible").count(), 2);
  assert.equal(await p.locator(".cm-line:has(.folio-return) .cm-url.external-link:visible").count(), 0);
  await p.evaluate(async () => {
    const a = app.workspace.getLeavesOfType("markdown").find((l) => l.view.file?.name === "另一篇.md");
    await a.view.save();
    await a.setViewState({ type: "markdown", state: { file: "另一篇.md", mode: "preview" } });
  });
  const links = p.locator('a[href^="obsidian://folio-reader"]:visible');
  await links.nth(1).waitFor();
  assert.deepEqual(
    await links.evaluateAll((list) => list.map((a) => a.parentElement.innerText.trim())),
    ["阅读需要耐心。 返回原文", "阅读需要耐心。 ↩"],
  );
  assert.equal(
    await links.evaluateAll((list) =>
      list.every(
        (a) =>
          a.title === "返回原文" &&
          getComputedStyle(a, "::before").content === '""' &&
          getComputedStyle(a).backgroundImage === "none",
      ),
    ),
    true,
  );
  await p.screenshot({ path: ".test/legacy.png" });
  console.log("BIND & SWITCH OK");
  await p.evaluate(() => app.plugins.plugins["folio-reader"].persist());
  fs.copyFileSync(
    path.join(dir, ".obsidian/plugins/folio-reader/data.json"),
    path.resolve(".test", "data.json"),
  );
  console.log("DESKTOP OK");
};
