const { createServer } = require("node:http");
module.exports = async (p, name, assert) => {
  p.setDefaultTimeout(6000);
  const requests = [],
    notes = [];
  const extra = [],
    old = {
      Word: "strategy",
      Example: "Keep this example.",
      Meaning: "Keep this meaning",
      IPA: "keep IPA",
      Times: "3",
      Image: "",
    };
  let offline = false,
    drop = false;
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const { action, params, version } = JSON.parse(Buffer.concat(chunks));
    assert.equal(version, 6);
    requests.push(action);
    if (offline) {
      res.destroy();
      return;
    }
    const reply = (result) => res.end(JSON.stringify({ result, error: null }));
    switch (action) {
      case "version":
        return reply(6);
      case "deckNames":
        return reply(["Default", "生词本", "句子", "短语", ...extra]);
      case "modelNames":
        return reply(["Basic", "生词本", "短语", ...extra]);
      case "modelFieldNames":
        return reply(
          {
            COCA30000: Object.keys(old),
            Basic: ["Front", "Back"],
            生词本: ["word", "phonetic", "pos", "translation", "example", "source"],
            短语: ["Phrase", "Meaning", "Examples"],
          }[params.modelName],
        );
      case "findNotes":
        return reply(params.query.includes("Word:strategy") ? [125] : []);
      case "notesInfo":
        return reply([
          {
            noteId: 125,
            modelName: "COCA30000",
            fields: Object.fromEntries(Object.entries(old).map(([k, value]) => [k, { value }])),
            cards: [126],
            tags: [],
          },
        ]);
      case "cardsInfo":
        return reply([{ cardId: 126, note: 125, deckName: "COCA30000" }]);
      case "updateNoteFields":
        assert.equal(params.note.id, 125);
        Object.assign(old, params.note.fields);
        return reply(null);
      case "canAddNotesWithErrorDetail": {
        const n = params.notes[0];
        const dupe = notes.some(
          (m) =>
            m.modelName === n.modelName &&
            (m.fields.word ?? m.fields.Front ?? m.fields.Phrase) ===
              (n.fields.word ?? n.fields.Front ?? n.fields.Phrase),
        );
        return reply([dupe ? { canAdd: false, error: "duplicate" } : { canAdd: true }]);
      }
      case "addNote":
        assert.equal(params.note.options.allowDuplicate, false);
        notes.push(params.note);
        if (drop) return res.destroy();
        return reply(notes.length);
      default:
        throw Error("Unexpected action " + action);
    }
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    const endpoint = "http://127.0.0.1:" + server.address().port;
    await p.setViewportSize({ width: 1380, height: 900 });
    await p.evaluate(
      async ({ name, endpoint }) => {
        if (navigator.onLine) throw Error("Expected offline vault");
        app.saveLocalStorage("folio-reader.anki.v1", { endpoint });
        window.plugin = app.plugins.plugins["folio-reader"];
        window.clubLog = [];
        window.currentTier = null;
        plugin.club.transport = async (route, signal, payload, token) => {
          window.clubLog.push({
            route,
            fields: Object.keys(payload ?? {}),
            authenticated: !!token,
          });
          if (route === "/auth/captcha")
            return {
              status: 200,
              data: {
                captcha_id: "fixture",
                image:
                  "data:image/svg+xml;base64," +
                  btoa(
                    '<svg xmlns="http://www.w3.org/2000/svg" width="180" height="56"><text x="10" y="36">TEST</text></svg>',
                  ),
              },
            };
          if (
            route === "/auth/login" &&
            payload.email === "demo@example.com" &&
            payload.captcha_code === "TEST"
          )
            return {
              status: 200,
              data: {
                token_type: "bearer",
                access_token: "fixture-session",
                expires_in: 3600,
                user: { name: "测试账号", membership: { active: false } },
              },
            };
          if (route === "/auth/sms/start" && payload.purpose === "access")
            return { status: 200, data: { attempt_id: "a".repeat(48), resend_after: 60 } };
          if (
            route === "/auth/sms/complete" &&
            payload.attempt_id === "a".repeat(48) &&
            payload.code === "123456"
          )
            return {
              status: 200,
              data: {
                state: "authenticated",
                token_type: "bearer",
                access_token: "fixture-session",
                expires_in: 3600,
                user: { name: "测试账号", membership: { active: false } },
              },
            };
          if (route === "/membership/status" && token === "fixture-session") {
            if (window.clubUnavailable) throw Error("transport error must stay hidden");
            return {
              status: 200,
              data: window.currentTier
                ? { active: true, tier: window.currentTier, expires_at: null }
                : { active: false },
            };
          }
          throw Error("unexpected login call");
        };
        window.reader = app.workspace.getLeaf();
        window.translations = 0;
        window.sentenceRequests = [];
        plugin.cloud.post = async (endpoint, key, body, signal) => {
          window.translations++;
          const request = JSON.parse(body);
          const text = request.messages[1].content;
          const glossary = text.startsWith("{");
          if (!glossary) window.sentenceRequests.push(text);
          if (window.holdExample) {
            await new Promise((resolve) => {
              window.finishExample = resolve;
              signal.addEventListener(
                "abort",
                () => {
                  window.interrupted = true;
                },
                { once: true },
              );
            });
          }
          if (window.failExample) throw Error("do not show transport error");
          return JSON.stringify({
            choices: [
              {
                message: {
                  content: glossary ? "语境中的策略" : "我们的策略是先自测，再重读。",
                },
              },
            ],
          });
        };
        Object.defineProperty(navigator.clipboard, "writeText", {
          configurable: true,
          value: async (text) => (window.copied = text),
        });
        app.workspace.leftSplit.collapse();
        await reader.openFile(app.vault.getFileByPath(name));
      },
      { name, endpoint },
    );
    const one = "Our strategy is to test ourselves before rereading.";
    const passage = p.frameLocator(".folio-stage iframe").first().locator("p").nth(5);
    const toolbar = p.locator(".folio-actions");
    const btn = (name) => toolbar.getByRole("button", { name, exact: true });
    const modal = p.locator(".folio-anki");
    const click = (name) => modal.getByRole("button", { name, exact: true }).click();
    const field = (name) => modal.getByLabel(name, { exact: true });
    const wait = (text) => modal.locator(".folio-anki-connect").getByText(text).waitFor();
    const select = async (line) => {
      await passage.evaluate((el, line) => {
        el.scrollIntoView({ block: "center" });
        const doc = el.ownerDocument,
          sel = doc.getSelection(),
          r = doc.createRange();
        doc.defaultView.focus();
        const start = el.firstChild.textContent.indexOf(line);
        r.setStart(el.firstChild, start);
        r.setEnd(el.firstChild, start + line.length);
        sel.removeAllRanges();
        sel.addRange(r);
      }, line);
      await toolbar.waitFor();
      await p.waitForTimeout(200);
      if (!(await btn("制卡").isVisible())) await btn("更多").click();
    };
    const preview = async (line) => {
      await select(line);
      await btn("制卡").click();
      await wait(offline ? /无法连接/ : /已连接/);
    };
    const closed = async () => {
      await modal.waitFor({ state: "hidden" });
      await p.waitForTimeout(200);
    };
    await passage.waitFor();
    assert.equal(requests.length, 0);
    await p.evaluate(() => app.commands.executeCommandById("folio-reader:manage-anki"));
    await wait(/已连接/);
    await modal.screenshot({ path: ".test/anki-settings.png" });
    await click("生词本");
    await wait(/已连接/);
    assert.equal(await field("单词字段").inputValue(), "word");
    assert.equal(await field("释义字段").inputValue(), "translation");
    await field("附加标签").fill("阅读 Test");
    await field("书名").check();
    await field("章节").check();
    await click("保存配置");
    await wait(/已保存生词本/);
    await click("句子卡");
    await wait(/已连接/);
    assert.equal(await field("背面字段").inputValue(), "Back");
    assert.equal(await field("书名").isChecked(), false);
    await click("保存配置");
    await wait(/已保存句子卡/);

    await click("关闭");
    await closed();
    await preview("test ourselves");
    assert.equal(await field("所在句").inputValue(), one);
    await field("笔记类型").selectOption("短语");
    await wait(/已连接/);
    assert.equal(await field("Examples字段").inputValue(), "Examples");
    await click("取消");
    await closed();
    await preview("strategy");
    assert.equal(await field("所在句").inputValue(), one);
    assert.equal(await field("释义").inputValue(), "");
    await click("取消");
    await closed();
    assert(!requests.includes("canAddNotesWithErrorDetail"));
    assert.equal(notes.length, 0);
    offline = true;
    await preview("strategy");
    await field("释义").fill("策略与方法");
    await click("复制草稿");
    assert.match(await p.evaluate(() => window.copied), /strategy\n策略与方法\nOur strategy/);
    offline = false;
    await click("重新连接");
    await wait(/已连接/);
    assert.equal(await field("释义").inputValue(), "策略与方法");
    await click("查重");
    await wait(/未发现重复/);
    assert.deepEqual(await p.evaluate(() => window.clubLog), []);
    await click("登录后发送");
    const account = p.locator(".folio-club");
    const accountButton = (name) => account.getByRole("button", { name, exact: true }).click();
    await account.screenshot({ path: ".test/club-login.png" });
    await account.getByLabel("邮箱", { exact: true }).fill("demo@example.com");
    await account.getByLabel("密码", { exact: true }).fill("fake-pass");
    await accountButton("获取验证码");
    await account.locator("img").waitFor();
    await account.getByLabel("图形验证码", { exact: true }).fill("TEST");
    await accountButton("登录");
    await account.getByText(/无有效会员/).waitFor();
    await accountButton("完成");
    await account.waitFor({ state: "hidden" });
    assert.equal(await field("释义").inputValue(), "策略与方法");
    assert.equal(notes.length, 0);
    await click("确认发送到 Anki");
    await wait(/需要有效的 VIP 或 SVIP/);
    assert(!requests.includes("addNote"));
    await p.evaluate(() => {
      window.currentTier = "vip";
      window.clubUnavailable = true;
    });
    await click("确认发送到 Anki");
    await wait(/无法连接 Books-Club/);
    assert.equal(await field("释义").inputValue(), "策略与方法");
    assert(!requests.includes("addNote"));
    await p.evaluate(() => {
      window.clubUnavailable = false;
    });
    await click("Books-Club · 待验证");
    await accountButton("重新验证");
    await account.getByText(/VIP · 永久有效/).waitFor();
    await account.screenshot({ path: ".test/club-vip.png" });
    await accountButton("完成");
    await account.waitFor({ state: "hidden" });
    console.log(
      "CLUB NO LOGOUT TRAFFIC, READ ONLY, LOGIN, FREE, OFFLINE DENIAL, VIP REFRESH OK",
    );
    await modal.getByText(/字段映射 ·/).click();
    await field("释义字段").selectOption("word");
    await click("确认发送到 Anki");
    await wait(/同一个字段/);
    assert.equal(notes.length, 0);
    await field("释义字段").selectOption("translation");
    await modal.getByText(/字段映射 ·/).click();
    await click("确认发送到 Anki");
    await closed();
    assert.equal(notes.length, 1);
    assert.equal(notes[0].deckName, "生词本");
    assert.equal(notes[0].fields.translation, "策略与方法");
    assert.match(notes[0].fields.example, /Our <b>strategy<\/b>/);
    assert(notes[0].fields.source && !JSON.stringify(notes[0]).includes("obsidian://"));
    assert.deepEqual(notes[0].tags, ["阅读", "Test"]);
    await p.evaluate(
      () =>
        (plugin.dictionary.lookup = async () => ({
          entry: {
            word: "strategy",
            phonetic: "ˈstrætədʒi",
            pos: "n:100",
            translation: "n. 策略，计策",
          },
        })),
    );
    await preview("strategy");
    assert.equal(await field("释义").inputValue(), "n. 策略，计策");
    await modal.screenshot({ path: ".test/anki-word.png" });
    await click("确认发送到 Anki");
    await wait(/已跳过/);
    assert.equal(notes.length, 1);
    await click("取消");
    await closed();
    await preview(one);
    assert.equal(await field("原文").inputValue(), one);
    await field("译文或个人解释").fill("先自测，再重读。");
    await field("本机回链").check();
    await modal.screenshot({ path: ".test/anki-sentence.png" });
    drop = true;
    await click("确认发送到 Anki");
    await wait(/结果未确认/);
    assert.equal(notes.length, 2);
    assert.match(
      notes[1].fields.Back,
      /先自测，再重读。<br><a href="obsidian:\/\/folio-reader/,
    );
    assert.equal(notes[1].deckName, "句子");
    await field("原文").fill("New draft");
    await click("核验上次发送");
    await wait(/已查到/);
    assert.equal(notes.length, 2);
    assert.equal(await field("原文").inputValue(), "New draft");
    await click("取消");
    await closed();
    assert.equal(await p.evaluate(() => window.translations), 0);
    await p.evaluate(() =>
      plugin.cloud.save(
        { provider: "custom", endpoint: "https://api.example.com/v1", model: "test" },
        "synthetic-key",
      ),
    );
    const example = field("例句译文（可选）");
    const translated = "我们的策略是先自测，再重读。";
    const status = modal.locator(".folio-anki-translation");
    await p.evaluate(() => {
      window.holdExample = true;
      window.interrupted = false;
    });
    await preview("strategy");
    await status.getByText(/翻译所在句/).waitFor();
    assert(await modal.getByRole("button", { name: "确认发送到 Anki" }).isDisabled());
    await example.fill("我要保留的译文");
    await p.evaluate(() => {
      window.finishExample();
      window.holdExample = false;
    });
    await p.waitForTimeout(120);
    assert(await p.evaluate(() => window.interrupted));
    assert.equal(await example.inputValue(), "我要保留的译文");
    await click("取消");
    await closed();
    await p.evaluate(() => {
      window.failExample = true;
    });
    await preview("test ourselves");
    await status.getByText(/可手填或重试/).waitFor();
    assert.equal(await example.inputValue(), "");
    assert(!(await modal.innerText()).includes("transport error"));
    await p.evaluate(() => {
      window.failExample = false;
    });
    await click("翻译例句");
    await status.getByText(/已翻译所在句/).waitFor();
    assert.equal(await example.inputValue(), translated);
    await field("所在句").fill("I edited this.");
    assert.equal(await example.inputValue(), "");
    await click("取消");
    await closed();
    assert.deepEqual(await p.evaluate(() => window.sentenceRequests), [one, one, one]);
    await p.evaluate(() => {
      window.translations = 0;
      window.sentenceRequests = [];
      plugin.examples.recent.clear();
    });
    for (const line of ["strategy", one]) {
      await select(line);
      await btn("翻译").click();
      await btn("复制双语摘录").waitFor();
      await btn("制卡").click();
      await wait(/已连接/);
      assert.equal(
        await field(line === one ? "译文或个人解释" : "释义").inputValue(),
        line === one ? translated : "语境中的策略",
      );
      if (line === "strategy") {
        await status.getByText(/已翻译所在句/).waitFor();
        assert.equal(await example.inputValue(), translated);
        await modal.screenshot({ path: ".test/anki-example-word.png" });
      }
      await click("取消");
      await closed();
    }
    assert.equal(await p.evaluate(() => window.translations), 3);
    assert.deepEqual(await p.evaluate(() => window.sentenceRequests), [one, one]);
    extra.push("COCA30000");
    drop = false;
    await preview("strategy");
    await status.getByText(/已带入已有译文/).waitFor();
    assert.equal(await example.inputValue(), translated);
    await p.evaluate(() => {
      window.currentTier = null;
      plugin.club.logout();
    });
    await click("查找主卡片");
    await wait(/请核对下方/);
    await click("登录后发送");
    await accountButton("关闭");
    await account.waitFor({ state: "hidden" });
    assert(!requests.includes("updateNoteFields"));
    await click("登录 Books-Club");
    await accountButton("手机号登录");
    await account.getByLabel("已绑定手机号").fill("13800000000");
    await accountButton("发送验证码");
    await account.getByText(/验证码已发送/).waitFor();
    await account.getByLabel("短信验证码").fill("123456");
    const persistent = await p.evaluate(() => plugin.club.persistent);
    if (persistent) await account.getByLabel(/在本机记住登录/).check();
    await accountButton("登录");
    await accountButton("完成");
    await account.waitFor({ state: "hidden" });
    if (persistent)
      assert(
        await p.evaluate(
          () => !!app.secretStorage.getSecret("folio-reader-books-club-session"),
        ),
      );
    await click("确认发送到 Anki");
    await wait(/需要有效的 VIP 或 SVIP/);
    assert(!requests.includes("updateNoteFields"));
    assert.equal(old.Times, "3");
    await p.evaluate(() => {
      window.currentTier = "svip";
    });
    await click("Books-Club · 无有效会员");
    await accountButton("重新验证");
    await account.getByText(/SVIP · 永久有效/).waitFor();
    await accountButton("完成");
    await account.waitFor({ state: "hidden" });
    await wait(/会员验证通过/);
    await modal.screenshot({ path: ".test/anki-example-main.png" });
    assert.equal(await field("遗忘并重新激活").isChecked(), false);
    await click("查找主卡片");
    await wait(/请核对下方/);
    await field("遗忘并重新激活").check();
    await click("查找主卡片");
    await wait(/请核对下方/);
    assert(await modal.getByRole("button", { name: "确认更新并重置复习" }).isVisible());
    await click("取消");
    await closed();
    assert(!requests.includes("updateNoteFields"));
    await preview("strategy");
    await click("查找主卡片");
    await wait(/请核对下方/);
    await field("例句译文（可选）").fill("先自测，再重读。");
    await click("查找主卡片");
    await wait(/请核对下方/);
    await click("确认发送到 Anki");
    await closed();
    assert.equal(old.Times, "4");
    assert.equal(old.Meaning, "Keep this meaning");
    assert.match(old.Example, /Keep this example.*<b>strategy<\/b>.*先自测.*obsidian:/);
    await preview("strategy");
    await click("查找主卡片");
    await wait(/已跳过/);
    assert.equal(old.Times, "4");
    await click("生词本");
    await wait(/已连接/);
    assert.equal(await field("单词").inputValue(), "strategy");
    await click("取消");
    await closed();
    await preview("test ourselves");
    assert.equal(await example.inputValue(), "先自测，再重读。");
    await field("释义").fill("自测");
    await click("检查短语");
    await wait(/请核对下方/);
    await click("确认发送到 Anki");
    await closed();
    assert.equal(notes[2].fields.Phrase, "test ourselves");
    assert.equal(notes[2].fields.Meaning, "自测");
    const clubLog = await p.evaluate(() => window.clubLog);
    const checks = clubLog.filter((r) => r.route === "/membership/status");
    assert(checks.length >= 7 && checks.every((c) => c.authenticated && c.fields.length === 0));
    assert(!JSON.stringify(notes).includes("fixture-session"));
    console.log("CLUB DOWNGRADE DENIED, SVIP MAIN AND PHRASE OK");
    assert.match(notes[2].fields.Examples, /先自测，再重读/);
    assert.equal(await p.evaluate(() => window.translations), 3);
    console.log("ANKI EXAMPLE REUSE, TRANSLATION, RETRY, MANUAL OVERRIDE AND CANCELLATION OK");
    await p.evaluate(() => app.commands.executeCommandById("folio-reader:manage-anki"));
    await wait(/已连接/);
    await field("制卡时自动翻译例句").uncheck();
    assert.equal(await p.evaluate(() => plugin.autoExamples), false);
    await click("关闭");
    await closed();
    await p.evaluate(() => plugin.examples.recent.clear());
    await preview("strategy");
    await status.getByText(/自动翻译已关闭/).waitFor();
    assert.equal(await example.inputValue(), "");
    assert.equal(await p.evaluate(() => window.translations), 3);
    await click("取消");
    await closed();
    await select(one);
    await btn("翻译").click();
    await btn("复制双语摘录").click();
    await toolbar.waitFor({ state: "hidden" });
    await p.evaluate(async (translated) => {
      const note = await app.vault.create(
        "例句验证.md",
        window.copied.replace(translated, "手工修改的整句译文。"),
      );
      const book =
        Object.values(plugin.data.books)[0] ??
        (plugin.data.books[
          new URL(window.copied.match(/obsidian:\/\/[^)]+/)[0]).searchParams.get("book")
        ] = { marks: [] });
      book.note = note.path;
      plugin.autoExamples = true;
    }, translated);
    await preview("strategy");
    await status.getByText(/已带入双语摘录/).waitFor();
    assert.equal(await example.inputValue(), "手工修改的整句译文。");
    assert.equal(await p.evaluate(() => window.translations), 4);
    await example.fill("");
    await click("生词本");
    await wait(/已连接/);
    assert.equal(await example.inputValue(), "");
    await click("取消");
    await closed();
    await p.evaluate(async () => {
      delete Object.values(plugin.data.books)[0].note;
      await app.vault.delete(app.vault.getFileByPath("例句验证.md"));
    });
    console.log("ANKI OPT OUT AND SAVED CORRECTION BEFORE MEMORY AND API OK");
    assert(!requests.includes("forgetCards") && !requests.includes("unsuspend"));
    console.log("ANKI MAIN PREVIEW, CANCEL, RECHECK, UPDATE, DUPLICATE AND PHRASE OK");
    assert.equal(
      await p.evaluate(() => Object.values(plugin.data.books).flatMap((b) => b.marks).length),
      0,
    );
    const n = requests.length;
    await select("strategy");
    await btn("琥珀").click();
    await p.waitForTimeout(750);
    assert.equal(requests.length, n);
    assert.equal(await p.evaluate(() => app.vault.getMarkdownFiles().length), 3);
    await p.evaluate(() => app.commands.executeCommandById("folio-reader:manage-books-club"));
    await accountButton("退出登录");
    await accountButton("关闭");
    await account.waitFor({ state: "hidden" });
    assert(
      await p.evaluate(
        () =>
          !plugin.club.signedIn &&
          !app.secretStorage?.getSecret("folio-reader-books-club-session"),
      ),
    );
    console.log("CLUB SMS, SESSION AND LOGOUT OK");
    console.log(
      "ANKI OFFLINE SETTINGS, EDIT, SEND, PREFILL, CANCEL, RETRY, DUPLICATE, UNKNOWN RESPONSE AND HIGHLIGHT ISOLATION OK",
    );
  } finally {
    server.closeAllConnections();
    server.close();
  }
};
