module.exports = async (p, name, assert) => {
  p.setDefaultTimeout(6500);
  await p.setViewportSize({ width: 1490, height: 890 });
  await p.evaluate(async (name) => {
    if (navigator.onLine) throw Error("Test requires offline vault");
    const ws = app.workspace;
    ws.leftSplit.collapse();
    window.reader = ws.getLeaf();
    window.plugin = app.plugins.plugins["folio-reader"];
    window.requests = [];
    plugin.cloud.post = async (_url, _key, body) => {
      const text = JSON.parse(body).messages[1].content;
      requests.push(text);
      const content = text.startsWith("Our")
        ? "我们的策略是先自测，再重读。"
        : "策略应该与任务相匹配。";
      return JSON.stringify({ choices: [{ message: { content } }] });
    };
    plugin.cloud.save(
      { provider: "custom", endpoint: "https://api.example.com/v1", model: "demo-model" },
      "synthetic-key-only",
    );
    Object.defineProperty(navigator.clipboard, "writeText", {
      configurable: true,
      value: async (t) => (window.clip = t),
    });
    await reader.openFile(app.vault.getFileByPath(name));
    window.note = ws.createLeafBySplit(reader, "vertical", false);
    await note.openFile(app.vault.getFileByPath("随笔.md"), {
      active: true,
      state: { mode: "source" },
    });
    ws.setActiveLeaf(reader, { focus: true });
  }, name);
  const first = "Our strategy is to test ourselves before rereading.";
  const second = "A strategy should suit the task.";
  const toolbar = p.locator(".folio-actions");
  const btn = (name) => toolbar.getByRole("button", { name, exact: true });
  const passage = p.frameLocator(".folio-stage iframe").first().locator("p").nth(5);
  const text = () => p.evaluate(() => note.view.editor.getValue());
  const select = async (line) => {
    await passage.evaluate((el, line) => {
      el.scrollIntoView({ block: "center" });
      const d = el.ownerDocument,
        r = d.createRange(),
        sel = d.getSelection();
      const start = el.firstChild.textContent.indexOf(line);
      d.defaultView.focus();
      r.setStart(el.firstChild, start);
      r.setEnd(el.firstChild, start + line.length);
      sel.removeAllRanges();
      sel.addRange(r);
    }, line);
    await toolbar.waitFor();
    await p.waitForTimeout(250);
  };
  const translate = async (line) => {
    await select(line);
    await btn("翻译").click();
    await btn("复制双语摘录").waitFor();
  };
  const sort = () =>
    p.evaluate(() => {
      app.workspace.setActiveLeaf(note, { focus: true });
      app.commands.executeCommandById("folio-reader:sort-excerpts");
      return note.view.editor.getValue();
    });
  const display = async (mode, source = false) => {
    await p.evaluate(
      async ({ mode, source }) => {
        await note.view.save();
        await note.setViewState({
          type: "markdown",
          state: { file: "随笔.md", mode, source },
          active: true,
        });
        if (mode === "source") note.view.editor.setCursor({ line: 0, ch: 0 });
        app.workspace.setActiveLeaf(reader, { focus: true });
      },
      { mode, source },
    );
    await p.waitForTimeout(500);
  };
  await passage.waitFor();
  await p.waitForTimeout(550);
  const before = await text();
  await translate(second);
  await btn("复制双语摘录").click();
  const copied = await p.evaluate(() => window.clip);
  assert.equal((copied.match(/\[↩\]/g) || []).length, 1);
  assert.ok(
    copied.startsWith("> " + second) && copied.includes("\n>\n> 策略应该与任务相匹配。"),
  );
  assert.equal(await text(), before);
  await translate(second);
  await btn("插入双语摘录").click();
  await toolbar.waitFor({ state: "hidden" });
  await select(first);
  await btn("插入到 随笔.md").click();
  await toolbar.waitFor({ state: "hidden" });
  const plain = await text();
  assert.ok(plain.startsWith("# 随笔\n\n## "));
  assert.ok(plain.indexOf(first) < plain.indexOf(second));
  await translate(first);
  await p.mouse.move(8, 8);
  await toolbar.screenshot({ path: ".test/bilingual-actions.png" });
  await btn("插入双语摘录").click();
  await toolbar.waitFor({ state: "hidden" });
  const pairs = await text();
  assert.equal((pairs.match(/\[↩\]/g) || []).length, 2);
  assert.equal((pairs.match(/%%folio-tr:/g) || []).length, 2);
  assert.ok(pairs.indexOf("我们的策略") < pairs.indexOf(second));
  const edited = pairs.replace("策略应该与任务相匹配。", "策略要切合任务。");
  await p.evaluate((t) => note.view.editor.setValue(t), edited);
  assert.equal(await sort(), edited);
  assert.equal(await sort(), edited);
  await display("source", true);
  const source = p
    .locator(".markdown-source-view:not(.is-live-preview) .cm-content:visible")
    .first();
  assert.match(await source.innerText(), /%%folio-tr:/);
  assert.match(await source.innerText(), /\^folio-/);
  await display("source");
  const live = p.locator(".is-live-preview .cm-content:visible").first();
  const liveText = await live.innerText();
  console.log("LIVE", liveText);
  await p.waitForFunction(() => !document.querySelector(".notice"), undefined, {
    timeout: 9500,
  });
  await p.screenshot({ path: ".test/bilingual-live.png" });
  assert.doesNotMatch(liveText, /folio-tr:|\^folio-|obsidian:\/\//);
  assert.match(liveText, /策略要切合任务/);
  const jump = async (icon, line) => {
    await icon.click();
    await p.waitForFunction(
      (line) => {
        const d = document.querySelector(".folio-stage iframe")?.contentDocument;
        return (
          d?.defaultView.CSS.highlights.get("locate")?.values().next().value?.toString() ===
          line
        );
      },
      line,
      { timeout: 4500 },
    );
  };
  const icons = live.locator(".folio-return:visible");
  assert.equal(await icons.count(), 2);
  await jump(icons.first(), first);
  await display("preview");
  const quotes = p.locator(".markdown-reading-view blockquote:visible");
  await quotes.first().waitFor();
  const rendered = await quotes.allInnerTexts();
  console.log("READ", rendered);
  await p.screenshot({ path: ".test/bilingual.png" });
  assert.equal(rendered.length, 2);
  for (const [i, line] of [first, second].entries()) {
    const paras = quotes.nth(i).locator("p");
    assert.equal(await paras.count(), 2);
    assert.equal((await paras.first().innerText()).trim(), line + " ↩");
    assert.equal(
      (await paras.last().innerText()).trim(),
      i ? "策略要切合任务。" : "我们的策略是先自测，再重读。",
    );
    assert.equal(await quotes.nth(i).locator("a.folio-return").count(), 1);
  }
  await jump(quotes.last().locator("a.folio-return"), second);
  await display("source");
  await select("A strategy");
  await btn("插入到 随笔.md").click();
  await toolbar.waitFor({ state: "hidden" });
  const command = () =>
    p.evaluate(() => {
      app.workspace.setActiveLeaf(note, { focus: true });
      const ed = note.view.editor;
      ed.setCursor(ed.offsetToPos(ed.getValue().indexOf("> A strategy [") + 4));
      return app.commands.executeCommandById("folio-reader:add-translation");
    });
  await command();
  const input = p.locator("textarea.folio-translation-input");
  await input.fill("一种策略\n\n手写译文。");
  await p.getByRole("button", { name: "添加译文", exact: true }).click();
  await input.waitFor({ state: "hidden" });
  const added = await text();
  assert.ok(added.includes("> 一种策略\n>\n> 手写译文。 ^folio-"));
  assert.equal(await sort(), added);
  assert.deepEqual(await p.evaluate(() => requests), [second, second, first]);
  // The chosen book range is unchanged, but the translation was hand-edited above.
  // A second insert must preserve it, and the same preview can target another note.
  await translate(second);
  await btn("插入双语摘录").click();
  await p.locator(".notice").filter({ hasText: "已有译文" }).first().waitFor();
  assert.equal(await text(), added);
  await btn("切换双语摘录目标笔记").click();
  await p.locator(".suggestion-item").filter({ hasText: "另一篇.md" }).first().click();
  await p.waitForFunction(
    () => {
      const other = plugin.editorFor(app.vault.getFileByPath("另一篇.md"));
      return other?.getValue().includes("> 策略应该与任务相匹配。 ^folio-");
    },
    undefined,
    { timeout: 5000 },
  );
  assert.equal(await text(), added);
  assert.deepEqual(await p.evaluate(() => requests), [second, second, first, second]);
  console.log(
    "BILINGUAL COPY, INSERT, LOCAL TRANSLATION, SORT, SOURCE, LIVE AND READING JUMPS OK",
  );
};
