const path = require("node:path"),
  fs = require("node:fs");
module.exports = async (p, name, assert, plug) => {
  p.setDefaultTimeout(6500);
  const root = p.locator(".folio-root");
  const modal = p.locator(".folio-cloud");
  const toolbar = root.locator(".folio-actions");
  const button = (label) => toolbar.getByRole("button", { name: label, exact: true });
  const command = () =>
    p.evaluate(() => app.commands.executeCommandById("folio-reader:manage-cloud"));
  const control = (label) => modal.getByLabel(label, { exact: true });
  const action = (label) => modal.getByRole("button", { name: label, exact: true });
  const status = modal.locator(".folio-cloud-status");
  const close = async () => {
    await p.keyboard.press("Escape");
    await modal.waitFor({ state: "hidden" });
  };
  const key = "folio-synthetic-only-";
  const calls = () => p.evaluate(() => window.cloudCalls);
  const messages = [];
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("console", (m) => messages.push(m.text()));
  const requests = [];
  p.on("request", (req) => {
    if (/^https?:/i.test(req.url())) requests.push(req.url());
  });
  const persistent = await p.evaluate(async (name) => {
    if (navigator.onLine) throw Error("Offline test expected");
    window.folio = () => app.plugins.plugins["folio-reader"];
    const cloud = folio().cloud;
    window.cloudCalls = [];
    // Replace the only outbound transport before touching any settings or opening a book.
    window.fakeTransport = async (url, k, body, signal) => {
      const data = JSON.parse(body);
      const text = data.messages[1].content;
      const item = {
        url,
        model: data.model,
        text,
        aborted: false,
        provider: k.replace("folio-synthetic-only-", ""),
      };
      window.cloudCalls.push(item);
      signal.addEventListener("abort", () => {
        item.aborted = true;
      });
      if (window.failOnce) {
        window.failOnce = false;
        throw Error("Not connected " + k);
      }
      const term = text.startsWith("{") ? JSON.parse(text).word : "";
      const result =
        term === "strategy"
          ? "学习策略。这里指先自测再重读的具体做法。"
          : term === "well-known"
            ? "常见的。这里用来形容许多读者都熟悉的阅读习惯。"
            : text.startsWith("A quiet")
              ? "安静的午后很适合阅读。"
              : text === "deliberate practice"
                ? "刻意练习"
                : text.startsWith("Start with")
                  ? "先看“刻意”这个词，再看它后面的词。刻意练习和重复有什么不同？"
                  : "模拟译文";
      if (window.hold) {
        window.hold = false;
        await new Promise((resolve) => (window.release = resolve));
      }
      return JSON.stringify({ choices: [{ message: { content: result } }] });
    };
    cloud.post = window.fakeTransport;
    Object.defineProperty(navigator.clipboard, "writeText", {
      configurable: true,
      value: async (t) => (window.copied = t),
    });
    app.workspace.leftSplit.collapse();
    await app.workspace.getLeaf().openFile(app.vault.getFileByPath(name));
    return cloud.persistent;
  }, name);
  console.log("SECRET STORAGE", persistent);
  // The installation method does not establish API availability.
  const expected = process.env.FOLIO_EXPECT_OBSIDIAN;
  if (expected) {
    const [major, minor, patch] = expected.split(".").map(Number);
    assert.equal(
      persistent,
      major > 1 || (major === 1 && (minor > 11 || (minor === 11 && patch >= 4))),
    );
  }
  await p.setViewportSize({ width: 1570, height: 910 });
  const pick = async (page, n, text) => {
    const frame = p.frameLocator(".folio-sheets iframe").nth(page);
    await frame
      .locator("p")
      .nth(n)
      .evaluate((el, text) => {
        const d = el.ownerDocument;
        d.defaultView.focus();
        const range = d.createRange(),
          sel = d.getSelection();
        if (text) {
          const index = el.firstChild.textContent.indexOf(text);
          if (index < 0) throw Error("Text missing");
          range.setStart(el.firstChild, index);
          range.setEnd(el.firstChild, index + text.length);
        } else range.selectNodeContents(el);
        sel.removeAllRanges();
        sel.addRange(range);
      }, text);
    await p.waitForTimeout(260);
    await toolbar.waitFor();
  };
  await root.locator(".folio-sheets iframe").nth(1).waitFor();
  await p.waitForTimeout(450);
  await pick(0, 5, "strategy");
  await button("翻译").click();
  await modal.waitFor();
  assert.deepEqual(await calls(), []);
  await close();
  await pick(1, 2, "deliberate practice");
  await button("配置翻译").click();
  await modal.waitFor();
  assert.deepEqual(await calls(), []);
  const profiles = [
    ["deepseek", "deepseek-flash", "https://api.deepseek.com/chat/completions"],
    [
      "qwen",
      "qwen-flash",
      "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions",
    ],
    ["custom", "demo-model", "https://api.example.com/v1/chat/completions"],
  ];
  for (const [provider, model, url] of profiles) {
    const count = (await calls()).length;
    await control("云端服务").selectOption(provider);
    if (provider === "custom") {
      await control("HTTPS 地址").fill("https://api.example.com/v1");
      await control("模型").fill(model);
    }
    assert.equal(await control("模型").inputValue(), model);
    await control("API 密钥").fill(key + provider);
    await action("测试连接").click();
    await status.filter({ hasText: "连接成功" }).waitFor();
    assert.equal((await calls()).at(-1).text, "A quiet afternoon is perfect for reading.");
    await action("保存并使用").click();
    await status.filter({ hasText: /已保存|已启用/ }).waitFor();
    assert.equal(await control("API 密钥").inputValue(), "");
    assert.equal((await calls()).length, count + 1);
    if (provider === "deepseek") {
      await p.mouse.move(10, 15);
      await p
        .locator(".modal")
        .filter({ has: modal })
        .screenshot({ path: ".test/cloud-settings.png" });
    }
    await close();
    await pick(1, 2, "deliberate practice");
    assert.ok(
      (await toolbar.locator(".folio-recipient").innerText()).includes(new URL(url).host),
    );
    assert.equal((await calls()).length, count + 1);
    await button("翻译").click();
    await button("复制译文").waitFor();
    assert.equal(await toolbar.locator(".folio-answer").innerText(), "刻意练习");
    assert.deepEqual((await calls()).at(-1), {
      url,
      model,
      provider,
      text: "deliberate practice",
      aborted: false,
    });
    assert.equal((await calls()).length, count + 2);
    await button("关闭选区工具栏").click();
    await command();
  }
  assert.equal(await control("云端服务").inputValue(), "custom");
  await control("API 密钥").fill(key + "old");
  await control("HTTPS 地址").fill("https://new.example.com/v1");
  assert.equal(await control("API 密钥").inputValue(), "");
  await action("测试连接").click();
  await status.filter({ hasText: "填写 API 密钥" }).waitFor();
  assert.equal((await calls()).length, 6);
  await control("云端服务").selectOption("deepseek");
  await action("保存并使用").click();
  await close();
  await pick(1, 2);
  await button("翻译").click();
  await button("复制译文").waitFor();
  const source = await toolbar.locator(".folio-source").innerText();
  assert.ok(source.startsWith("Start with"));
  assert.equal((await calls()).at(-1).text, source);
  await p.mouse.move(810, 80);
  await root.screenshot({ path: ".test/translation.png" });
  await button("复制译文").click();
  assert.equal(
    await p.evaluate(() => window.copied),
    await toolbar.locator(".folio-answer").innerText(),
  );
  await button("关闭选区工具栏").click();
  await pick(0, 2);
  assert.ok(!(await button("翻译").isVisible()));
  await button("更多").click();
  assert.equal((await calls()).length, 7);
  await button("翻译").click();
  await button("复制译文").waitFor();
  assert.ok((await calls()).at(-1).text.includes("写下了 feedback"));
  console.log("ALL THREE PRESETS, COPY, FIXED TEST TEXT, EXACT SELECTION AND MIXED OK");
  await p.evaluate(() => (window.hold = true));
  await pick(1, 2, "deliberate practice");
  await button("翻译").click();
  await button("取消翻译").waitFor();
  await pick(1, 2);
  await button("翻译").click();
  await button("复制译文").waitFor();
  await p.evaluate(() => window.release());
  await p.waitForTimeout(150);
  assert.equal((await calls()).at(-2).aborted, true);
  assert.match(await toolbar.locator(".folio-answer").innerText(), /先看/);
  await p.evaluate(() => (window.hold = true));
  await pick(1, 2, "deliberate practice");
  await button("翻译").click();
  await button("取消翻译").click();
  await p.evaluate(() => window.release());
  await button("重试").click();
  await button("复制译文").waitFor();
  assert.equal((await calls()).at(-2).aborted, true);
  await p.evaluate(() => (window.failOnce = true));
  await pick(1, 1);
  await button("翻译").click();
  await button("重试").waitFor();
  assert.match(await toolbar.locator(".folio-answer").innerText(), /检查网络/);
  assert.ok(!(await toolbar.innerText()).includes(key));
  const before = (await calls()).length;
  assert.equal(await p.evaluate(() => Object.values(folio().data.books)[0].marks.length), 0);
  assert.equal(await p.evaluate(() => app.vault.getMarkdownFiles().length), 2);
  await button("琥珀").click();
  await p.evaluate(() => folio().writing);
  const excerpts = await p.evaluate(async () => {
    const file = app.vault.getMarkdownFiles().find((f) => f.basename.endsWith("摘录"));
    return app.vault.read(file);
  });
  assert.match(excerpts, /It is a well-known habit/);
  assert.match(excerpts, /obsidian:\/\/folio-reader/);
  assert.doesNotMatch(excerpts, /模拟译文|刻意练习|folio-synthetic|连接|重试/);
  await p.evaluate(async () => {
    const d = folio().dictionary;
    await d.importFile(
      new File(["word,translation\nfeedback,反馈\nstrategy,战略，策略"], "tiny.csv"),
      () => {},
    );
    if (!(await d.lookup("feedback")) || (await d.lookup("missingword")))
      throw Error("dictionary");
  });
  assert.equal((await calls()).length, before);
  console.log("CANCEL, LATE RESULTS, RETRY, OFFLINE EXCERPT AND DICTIONARY OK");
  await pick(0, 5, "strategy");
  assert.match(
    await toolbar.locator(".folio-recipient").innerText(),
    /所在句.*api.deepseek.com/,
  );
  await button("查词").click();
  await toolbar.locator(".folio-meanings").waitFor();
  assert.equal((await calls()).length, before);
  await button("翻译").click();
  await button("复制译文").waitFor();
  assert.equal(await button("查词").getAttribute("aria-expanded"), "false");
  assert.equal(await button("翻译").getAttribute("aria-expanded"), "true");
  assert.equal(await toolbar.locator(".folio-context-word").innerText(), "strategy");
  assert.equal(
    await toolbar.locator(".folio-source").innerText(),
    "Our strategy is to test ourselves before rereading.",
  );
  assert.deepEqual(JSON.parse((await calls()).at(-1).text), {
    before: "Our ",
    word: "strategy",
    after: " is to test ourselves before rereading.",
  });
  await p.mouse.move(810, 80);
  await p.waitForFunction(() => !document.querySelector(".notice"), undefined, {
    timeout: 9500,
  });
  await root.screenshot({ path: ".test/context-word.png" });
  await button("复制译文").click();
  assert.match(await p.evaluate(() => window.copied), /^学习策略/);
  await button("查词").click();
  await toolbar.locator(".folio-meanings").waitFor();
  assert.equal((await calls()).length, before + 1);
  await p.evaluate(() => (window.hold = true));
  await button("翻译").click();
  await button("取消翻译").waitFor();
  await button("查词").click();
  await p.evaluate(() => window.release());
  await toolbar.locator(".folio-meanings").waitFor();
  assert.equal((await calls()).at(-1).aborted, true);
  assert.equal(await toolbar.locator(".folio-answer").count(), 0);
  await pick(1, 2, "“deliberate,”");
  await button("翻译").click();
  await button("复制译文").waitFor();
  assert.deepEqual(JSON.parse((await calls()).at(-1).text), {
    before: "Start with “",
    word: "deliberate",
    after: ",” then look at the word that follows it.",
  });
  await p.frameLocator(".folio-sheets iframe").nth(0).locator("em").dblclick();
  await button("翻译").click();
  await button("复制译文").waitFor();
  assert.deepEqual(JSON.parse((await calls()).at(-1).text), {
    before: "老师在我的笔记旁写下了 ",
    word: "feedback",
    after: " 这个词。",
  });
  assert.equal(await p.evaluate(() => Object.values(folio().data.books)[0].marks.length), 1);
  assert.equal(
    await p.evaluate(async () =>
      app.vault.read(app.vault.getMarkdownFiles().find((f) => f.basename.endsWith("摘录"))),
    ),
    excerpts,
  );
  console.log("CONTEXT WORD, OFFLINE SWITCH, CANCELLATION, INLINE MIXED AND QUOTES OK");
  await root.locator('[aria-label="查看本书高亮"]').click();
  await root.locator(".folio-items button").first().click();
  await p.waitForTimeout(450);
  await p.setViewportSize({ width: 410, height: 800 });
  await p.waitForTimeout(600);
  await root.locator('[aria-label="夜间模式"]').click();
  await p.waitForTimeout(400);
  await pick(0, 2, "deliberate practice");
  await button("更多").click();
  await button("翻译").click();
  await button("复制译文").waitFor();
  assert.ok(
    await toolbar.evaluate(
      (el) =>
        el.scrollWidth <= el.clientWidth &&
        el.getBoundingClientRect().right <= el.parentElement.getBoundingClientRect().right,
    ),
  );
  await root.screenshot({ path: ".test/translation-narrow.png" });
  await pick(0, 1, "well-known");
  await button("更多").click();
  await button("翻译").click();
  await button("复制译文").waitFor();
  assert.equal(JSON.parse((await calls()).at(-1).text).word, "well-known");
  assert.ok(
    await toolbar.evaluate(
      (el) =>
        el.scrollWidth <= el.clientWidth && el.querySelector(".folio-word").clientWidth > 0,
    ),
  );
  await root.screenshot({ path: ".test/context-narrow.png" });
  const previousCalls = (await calls()).length;
  await button("复制双语摘录").click();
  const pair = await p.evaluate(() => window.copied);
  assert.match(pair, /^> well-known \[↩\]/);
  assert.match(pair, /\n>\n> 常见的。/);
  assert.doesNotMatch(pair, /It is a well-known habit/);
  assert.equal((await calls()).length, previousCalls);
  await p.keyboard.press("Escape");
  const saved = await p.evaluate(async () => {
    const a = app.plugins;
    const raw = JSON.stringify([folio().data, app.loadLocalStorage?.("folio-reader.cloud.v1")]);
    await a.disablePlugin("folio-reader");
    await a.enablePlugin("folio-reader");
    const cloud = folio().cloud;
    cloud.post = window.fakeTransport;
    return { raw, hasKey: cloud.hasKey(cloud.profile("deepseek")) };
  });
  assert.equal(saved.hasKey, persistent);
  assert.ok(!saved.raw.includes(key));
  assert.ok(!fs.readFileSync(path.join(plug, "data.json"), "utf8").includes(key));
  if (persistent) {
    await p.setViewportSize({ width: 1200, height: 820 });
    await command();
    const ref = await p.evaluate(() => folio().cloud.current().ref);
    await action("停用翻译").click();
    assert.ok(await p.evaluate(() => !folio().cloud.current()));
    await action("清除密钥").click();
    await action("确认清除").click();
    await status.filter({ hasText: "已清除" }).waitFor();
    assert.ok(await p.evaluate(() => !folio().cloud.hasKey(folio().cloud.profile("deepseek"))));
    assert.ok(await p.evaluate((ref) => !app.secretStorage.getSecret(ref), ref));
    await close();
  }
  assert.ok(!messages.some((m) => m.includes(key)));
  assert.deepEqual(errors, []);
  assert.deepEqual(requests, []);
  console.log("NARROW NIGHT MODE, RELOAD, NO CREDENTIAL LEAKS OR EXTERNAL REQUESTS OK");
};
