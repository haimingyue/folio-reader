module.exports = async (p, name, assert) => {
  p.setDefaultTimeout(6000);
  await p.setViewportSize({ width: 1580, height: 950 });
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await p.evaluate(async (name) => {
    if (navigator.onLine) throw Error("Offline test expected");
    const ws = app.workspace;
    ws.leftSplit.collapse();
    window.host = () => app.plugins.plugins["folio-reader"];
    window.requests = [];
    window.getNote = async (path) => {
      const file = app.vault.getFileByPath(path);
      return host().editorFor(file)?.getValue() ?? app.vault.read(file);
    };
    window.mock = () => {
      host().cloud.post = async (url, key, body, signal) => {
        const request = JSON.parse(body);
        const selection = request.messages[1].content;
        const job = host().automatic.jobs.find((j) => j.source.text === selection);
        const saved = job && (await app.vault.read(app.vault.getFileByPath(job.path)));
        return new Promise((resolve, reject) => {
          requests.push({
            url,
            model: request.model,
            selection,
            signal,
            durable:
              !!saved &&
              saved.includes(selection + " [↩](") &&
              saved.includes("^folio-" + job.source.id),
            resolve: (answer) =>
              resolve(JSON.stringify({ choices: [{ message: { content: answer } }] })),
            reject: () => reject(Error("do not copy this error to a note")),
          });
        });
      };
    };
    mock();
    if (host().automatic.enabled) throw Error("Must start off");
    window.customProfile = {
      provider: "custom",
      endpoint: "https://api.example.com/v1",
      model: "test-en-zh",
    };
    host().cloud.save(customProfile, "synthetic-api-key");
    Object.defineProperty(navigator.clipboard, "writeText", {
      configurable: true,
      value: async (t) => (window.copied = t),
    });
    window.reader = ws.getLeaf();
    await reader.openFile(app.vault.getFileByPath(name));
    reader.view.record.note = "随笔.md";
  }, name);
  const toolbar = p.locator(".folio-actions");
  const tasks = p.locator(".folio-tasks");
  const approval = p.locator(".folio-autoconfirm");
  const panel = async () => {
    await p.evaluate(() => app.commands.executeCommandById("folio-reader:translation-tasks"));
    await tasks.waitFor();
  };
  const close = async () => {
    await p.waitForTimeout(280);
    await p.keyboard.press("Escape");
    await tasks.waitFor({ state: "hidden" });
  };
  const enabled = () => p.evaluate(() => host().automatic.enabled);
  const toggle = () => tasks.locator(".checkbox-container").click();
  const btn = (label) => toolbar.getByRole("button", { name: label, exact: true });
  const waitCalls = async (count) =>
    p.waitForFunction((n) => requests.length === n, count, { timeout: 5500 });
  const note = (path) => p.evaluate((x) => getNote(x), path || "随笔.md");
  const waitState = async (index, state) =>
    p.waitForFunction(
      ([n, s]) =>
        host().automatic.jobs.find((j) => j.source.text === requests[n].selection)?.state === s,
      [index, state],
      { timeout: 5500 },
    );
  const answer = async (index, text, state = "done") => {
    await p.evaluate(
      ([n, t]) => (t ? requests[n].resolve(t) : requests[n].reject()),
      [index, text],
    );
    await waitState(index, state);
  };
  const pick = async (page, i, part) => {
    const el = p.frameLocator(".folio-sheets iframe").nth(page).locator("p").nth(i);
    await el.evaluate((el, part) => {
      const d = el.ownerDocument,
        r = d.createRange(),
        sel = d.getSelection();
      d.defaultView.focus();
      if (part) {
        const at = el.firstChild.textContent.indexOf(part);
        if (at < 0) throw Error("Missing selection");
        r.setStart(el.firstChild, at);
        r.setEnd(el.firstChild, at + part.length);
      } else r.selectNodeContents(el);
      sel.removeAllRanges();
      sel.addRange(r);
    }, part);
    await toolbar.waitFor();
    await p.waitForTimeout(235);
  };
  const highlight = async (...args) => {
    await pick(...args);
    await btn("薄荷").click();
    await toolbar.waitFor({ state: "hidden" });
    await p.evaluate(() => host().writing);
  };
  const stats = () =>
    p.evaluate(() =>
      requests.map((r) => ({
        text: r.selection,
        model: r.model,
        url: r.url,
        durable: r.durable,
      })),
    );
  await p.locator(".folio-sheets iframe").nth(1).waitFor();
  await p.waitForTimeout(420);
  await highlight(0, 5, "A strategy should suit the task.");
  assert.equal(await enabled(), false);
  await panel();
  await toggle();
  await approval.waitFor();
  const warning = await approval.innerText();
  assert.match(warning, /api.example.com\/v1\/chat\/completions/);
  assert.ok(
    warning.includes("test-en-zh") && warning.includes("费用") && warning.includes("英文"),
  );
  await approval.getByText("取消", { exact: true }).click();
  await approval.waitFor({ state: "hidden" });
  assert.equal(await enabled(), false);
  await toggle();
  await p.mouse.move(8, 10);
  await p
    .locator(".modal")
    .filter({ has: approval })
    .screenshot({ path: ".test/auto-consent.png" });
  await approval.getByText("确认开启").click();
  await approval.waitFor({ state: "hidden" });
  if (!(await enabled())) console.log("CONSENT", await p.locator(".notice").allTextContents());
  assert.ok(await enabled());
  await close();
  await highlight(0, 0);
  await highlight(0, 2);
  await highlight(0, 5, "A strategy should suit the task.");
  await pick(1, 1);
  await btn("复制摘录").click();
  await p.evaluate(() => (reader.view.record.note = "缺失.md"));
  await highlight(1, 3);
  assert.ok(
    await p.evaluate(() => reader.view.record.marks.some((m) => m.pending === "缺失.md")),
  );
  await p.evaluate(() => (reader.view.record.note = "随笔.md"));
  assert.deepEqual(await stats(), []);
  console.log("DEFAULT OFF, APPROVAL, CHINESE, MIXED, RECOLOR, COPY, MISSING NOTE OK");
  await highlight(1, 2);
  await highlight(1, 5);
  await highlight(1, 1);
  await waitCalls(3);
  await highlight(1, 0);
  assert.equal(await p.evaluate(() => host().automatic.jobs[0].state), "waiting");
  const source = await note();
  assert.equal((source.match(/ \[↩\]/g) || []).length, 7);
  assert.doesNotMatch(source, /folio-tr:|正在翻译|失败/);
  await p.evaluate(() => (reader.view.record.note = "另一篇.md"));
  await p.locator('.folio-root [aria-label="目录与高亮"]').click();
  await p.locator(".folio-items button").nth(1).click();
  await p
    .frameLocator(".folio-sheets iframe")
    .first()
    .locator("h1")
    .filter({ hasText: "Practice" })
    .waitFor();
  await p.waitForTimeout(380);
  await answer(2, "划出第一句是一种常见习惯。");
  await waitCalls(4);
  await answer(0, "先看这个词。");
  await answer(1, "再读一遍这段文字。");
  await answer(3, "我们靠记住要点来学习。");
  const original = await note();
  const sent = await stats();
  assert.ok(
    sent.every(
      (r) =>
        r.durable &&
        r.url === "https://api.example.com/v1/chat/completions" &&
        r.model === "test-en-zh",
    ),
  );
  const fragments = original.split("\n\n").filter((s) => s.includes("%%folio-tr:"));
  assert.equal(fragments.length, 4);
  const translations = [
    "我们靠记住要点来学习。",
    "划出第一句是一种常见习惯。",
    "先看这个词。",
    "再读一遍这段文字。",
  ];
  for (const [i, n] of [3, 2, 0, 1].entries()) {
    assert.ok(fragments[i].startsWith("> " + sent[n].text));
    assert.ok(fragments[i].includes("\n>\n> " + translations[i] + " ^folio-"));
    assert.equal(fragments[i].match(/\[↩\]/g).length, 1);
  }
  assert.equal(await note("另一篇.md"), "# 另一篇\n\n");
  console.log("DISK BEFORE SEND, THREE CONCURRENT, BACKFILL EARLIER, TURN, REBIND, C-A-B OK");
  await p.evaluate(async () => {
    window.other = app.workspace.createLeafBySplit(reader, "vertical", false);
    await other.openFile(app.vault.getFileByPath("另一篇.md"), {
      active: true,
      state: { mode: "source" },
    });
    app.workspace.setActiveLeaf(reader, { focus: true });
  });
  await p.waitForTimeout(600);
  await p.locator('.folio-root [aria-label="目录与高亮"]').click();
  await p.locator(".folio-items button").first().click();
  await p.waitForTimeout(450);
  await highlight(0, 5, "Our strategy is to test ourselves before rereading.");
  await waitCalls(5);
  await p.evaluate(() => {
    const ed = other.view.editor;
    ed.setValue(
      ed.getValue().replace("Our strategy", "My edited strategy") + "\n我自己的评论。\n",
    );
  });
  await answer(4, "我们的策略是先自测，再重读。", "conflict");
  assert.ok(!(await note("另一篇.md")).includes("我们的策略"));
  // The following cases deliberately create independent word and phrase
  // excerpts inside an edited sentence. Exercise the opt-out path for these.
  await p.evaluate(()=>{host().data.merge=false;});
  await highlight(0, 5, "strategy");
  await waitCalls(6);
  await answer(5, null, "failed");
  const single = await note("另一篇.md");
  assert.ok(single.includes("My edited strategy") && single.includes("我自己的评论。"));
  assert.doesNotMatch(single, /do not copy|翻译失败|synthetic-api-key/);
  assert.equal((await stats())[5].text, "strategy");
  assert.ok((await stats())[5].durable);
  await p.locator(".folio-progress").click();
  await tasks.waitFor();
  await tasks.locator('[data-state="conflict"] button').filter({ hasText: "复制译文" }).click();
  assert.equal(await p.evaluate(() => window.copied), "我们的策略是先自测，再重读。");
  await p.mouse.move(8, 8);
  await p.locator(".modal").filter({ has: tasks }).screenshot({ path: ".test/auto-tasks.png" });
  await tasks.getByText("重试翻译", { exact: true }).evaluate((el) => {
    el.click();
    el.click();
  });
  await waitCalls(7);
  await answer(6, "策略");
  await close();
  const filled = await note("另一篇.md");
  assert.ok(filled.includes("My edited strategy") && filled.includes("我自己的评论。"));
  assert.equal(filled.match(/%%folio-tr:/g).length, 1);
  assert.equal((await stats()).length, 7);
  assert.equal(await note(), original);
  await panel();
  await toggle();
  assert.equal(await enabled(), false);
  await close();
  assert.equal(await note("另一篇.md"), filled);
  assert.deepEqual(errors, []);
  console.log(
    "LIVE EDIT PROTECTED, CONFLICT PREVIEW/COPY, WORD, FAILURE, DOUBLE RETRY, DISABLE OK",
  );
  // Simulate interrupted work in a real vault, with no automatic startup retry.
  await p.evaluate(() => host().automatic.enable(host().cloud.current()));
  await pick(0, 5, "before rereading");
  await btn("插入到 另一篇.md").click();
  await toolbar.waitFor({ state: "hidden" });
  await p.evaluate(async () => {
    app.workspace.setActiveLeaf(other, { focus: true });
    app.commands.executeCommandById("folio-reader:sort-excerpts");
    await other.view.save();
    app.workspace.setActiveLeaf(reader, { focus: true });
  });
  assert.ok((await note("另一篇.md")).includes("> before rereading [↩]("));
  await highlight(0, 5, "before rereading");
  assert.equal((await stats()).length, 7);
  await highlight(0, 5, "test ourselves");
  await waitCalls(8);
  await p.evaluate(async () => {
    await app.vault.rename(app.vault.getFileByPath("另一篇.md"), "移动后的摘录.md");
    await app.vault.create("另一篇.md", "# 保留这篇同名文件\n");
  });
  const interrupted = await note("移动后的摘录.md");
  assert.ok(interrupted.includes("> test ourselves [↩]("));
  await p.evaluate(async () => {
    const a = app.plugins;
    await host().saving;
    await a.disablePlugin("folio-reader");
    await a.enablePlugin("folio-reader");
    mock();
    if (!host().cloud.persistent) host().cloud.save(customProfile, "synthetic-api-key");
  });
  await p.waitForTimeout(380);
  assert.equal((await stats()).length, 8);
  assert.equal(await note("移动后的摘录.md"), interrupted);
  assert.deepEqual(await p.evaluate(() => host().automatic.jobs.map((j) => j.state)), [
    "paused",
  ]);
  await panel();
  await tasks.getByText("重试翻译", { exact: true }).click();
  await waitCalls(9);
  await answer(8, "自测");
  await close();
  const recovered = await note("移动后的摘录.md");
  assert.equal(await note("另一篇.md"), "# 保留这篇同名文件\n");
  assert.ok(recovered.includes("> 自测 ^folio-"));
  assert.equal(recovered.match(/%%folio-tr:/g).length, 2);
  assert.deepEqual(errors, []);
  console.log("RELOAD, NO SILENT RESEND, RETRY AFTER INTERRUPTION OK");
};
