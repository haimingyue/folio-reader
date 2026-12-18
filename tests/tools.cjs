module.exports = async (p, name, assert) => {
  p.setDefaultTimeout(4500);
  const network = [];
  p.on("request", (req) => {
    if (/^https?:/i.test(req.url())) network.push(req.url());
  });
  const resize = async (width, height = 920) => {
    await p.setViewportSize({ width, height });
    await p.waitForTimeout(420);
  };
  const root = p.locator(".folio-root");
  const popup = root.locator(".folio-actions");
  const pages = root.locator(".folio-sheets iframe");
  const btn = (label) => root.locator('button[aria-label="' + label + '"]');
  const snapshot = async (file) => {
    await p.mouse.move(810, 65);
    await p.waitForFunction(() => !document.querySelector(".notice"), undefined, {
      timeout: 8500,
    });
    await p.waitForTimeout(180);
    await root.screenshot({ path: ".test/" + file + ".png" });
  };
  const marks = () =>
    p.evaluate(() => Object.values(app.plugins.plugins["folio-reader"].data.books)[0].marks);
  const checkBounds = async () => {
    assert.ok(
      await popup.evaluate((pop) => {
        const box = pop.getBoundingClientRect(),
          stage = pop.parentElement.getBoundingClientRect();
        return (
          box.left >= stage.left &&
          box.top >= stage.top &&
          box.right <= stage.right &&
          box.bottom <= stage.bottom &&
          pop.scrollWidth <= pop.clientWidth &&
          [...pop.querySelectorAll("button")]
            .filter((b) => b.offsetWidth)
            .every((b) => {
              const r = b.getBoundingClientRect();
              return (
                !!b.getAttribute("aria-label") &&
                r.left >= box.left &&
                r.right <= box.right &&
                r.top >= box.top &&
                r.bottom <= box.bottom
              );
            })
        );
      }),
      "toolbar out of bounds",
    );
  };
  const pick = async (page, paragraph, text, expected, endParagraph = paragraph) => {
    await pages.nth(page).evaluate(
      async (frame, { paragraph, text, endParagraph }) => {
        frame.focus({ preventScroll: true });
        const d = frame.contentDocument,
          paras = d.querySelectorAll("p"),
          start = paras[paragraph];
        if (!d.documentElement.classList.contains("pages")) {
          start.scrollIntoView({ block: "center" });
          await new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          );
        }
        const r = d.createRange(),
          sel = d.getSelection();
        if (!text) {
          r.setStart(start.firstChild, 0);
          const end = paras[endParagraph].lastChild;
          r.setEnd(end, end.textContent.length);
        } else {
          const walker = d.createTreeWalker(start, 4);
          let found = false;
          for (let n = walker.nextNode(); n; n = walker.nextNode()) {
            const at = n.nodeValue.indexOf(text);
            if (at < 0) continue;
            r.setStart(n, at);
            r.setEnd(n, at + text.length);
            found = true;
            break;
          }
          if (!found) throw Error("Cannot select " + text);
        }
        sel.removeAllRanges();
        sel.addRange(r);
      },
      { paragraph, text, endParagraph },
    );
    await p.waitForTimeout(240);
    await popup.waitFor();
    assert.equal(
      await popup.getAttribute("data-kind"),
      expected,
      text || "paragraph " + paragraph,
    );
    assert.equal(await popup.getAttribute("role"), "toolbar");
    assert.equal(await popup.locator("[data-tone]:visible").count(), 4);
    assert.ok(await btn("复制摘录").isVisible());
    assert.ok(await btn("切换目标笔记").isVisible());
    assert.ok(await popup.locator(".folio-insertion button").first().isVisible());
    assert.equal(
      await popup.locator('[aria-label="制卡"]').count(),
      ["word", "phrase", "passage", "mixed"].includes(expected) ? 1 : 0,
    );
    assert.equal(await btn("翻译").count(), expected === "word" ? 1 : 0);
    assert.equal(
      await btn("配置翻译").count(),
      ["phrase", "passage", "mixed"].includes(expected) ? 1 : 0,
    );
    assert.equal(
      await popup.locator('[aria-label="查词"]').count(),
      expected === "word" ? 1 : 0,
    );
    await checkBounds();
  };
  const copy = async (label) => {
    await btn(label).click();
    await popup.waitFor({ state: "hidden" });
    return p.evaluate(() => window.copied);
  };
  const close = async () => {
    await btn("关闭选区工具栏").click();
    await popup.waitFor({ state: "hidden" });
  };
  await resize(1660);
  await p.evaluate(async (name) => {
    if (navigator.onLine) throw Error("Expected an offline test session");
    Object.defineProperty(navigator.clipboard, "writeText", {
      configurable: true,
      value: async (text) => {
        window.copied = text;
      },
    });
    app.workspace.leftSplit.collapse();
    await app.workspace.getLeaf().openFile(app.vault.getFileByPath(name));
  }, name);
  await pages.nth(1).waitFor();
  await p.waitForTimeout(550);
  await pick(1, 2, "“deliberate,”", "word");
  assert.equal(await popup.locator(".folio-word").innerText(), "deliberate");
  await snapshot("word");
  assert.equal(await copy("复制单词"), "deliberate");
  await pick(1, 2, "“deliberate,”", "word");
  const quoted = await copy("复制摘录");
  assert.ok(quoted.startsWith("> “deliberate,” [↩](obsidian://folio-reader?"));
  assert.equal(
    new URL(quoted.split("](")[1].slice(0, -1)).searchParams.get("chapter"),
    "Practice and feedback",
  );
  await pick(0, 0, null, "zh");
  assert.equal(await popup.locator(".folio-secondary").count(), 0);
  await close();
  await pick(0, 1, null, "zh");
  await close();
  await p.frameLocator(".folio-sheets iframe").first().locator("em").dblclick();
  await p.waitForTimeout(300);
  await popup.waitFor();
  assert.equal(await popup.getAttribute("data-kind"), "word");
  await p.keyboard.press("Escape");
  await popup.waitFor({ state: "hidden" });
  await p.waitForTimeout(220);
  assert.ok(!(await popup.isVisible()));
  await pick(0, 2, "feedback", "word");
  assert.equal(await copy("复制单词"), "feedback");
  await pick(0, 2, null, "mixed");
  assert.equal(await btn("更多").getAttribute("aria-expanded"), "false");
  assert.ok(!(await btn("仅复制原文").isVisible()));
  await btn("更多").click();
  await checkBounds();
  assert.match(await copy("仅复制原文"), /写下了 feedback 这个词。/);
  await pick(0, 3, null, "unknown");
  assert.equal(await popup.locator(".folio-secondary").count(), 0);
  await close();
  for (const partial of ["feed", "back"]) {
    await pick(0, 4, partial, "unknown");
    await close();
  }
  await pick(1, 0, "don’t", "word");
  assert.equal(await copy("复制单词"), "don’t");
  await pick(1, 1, "well-known", "word");
  assert.equal(await copy("复制单词"), "well-known");
  await pick(1, 2, "deliberate practice", "phrase");
  assert.equal(await copy("仅复制原文"), "deliberate practice");
  console.log("BOTH PAGES, SMART SELECTION, BOUNDARIES AND COPIES OK");

  await pick(1, 1, "well-known", "word");
  await p.keyboard.press("Tab");
  const focused = () => p.evaluate(() => document.activeElement.getAttribute("aria-label"));
  assert.equal(await focused(), "琥珀");
  await p.keyboard.press("ArrowRight");
  assert.equal(await focused(), "薄荷");
  await p.keyboard.press("End");
  assert.equal(await focused(), "复制单词");
  await p.keyboard.press("Escape");
  await popup.waitFor({ state: "hidden" });
  await p.waitForTimeout(260);
  assert.equal((await marks()).length, 0);
  assert.equal(await p.evaluate(() => app.vault.getMarkdownFiles().length), 2);
  assert.deepEqual(network, []);
  console.log("KEYBOARD AND DISMISSAL OK, NO NETWORK OR NOTE WRITES");

  await pick(1, 2, "“deliberate,”", "word");
  await btn("薄荷").click();
  await p.evaluate(() => app.plugins.plugins["folio-reader"].writing);
  const [saved] = await marks();
  assert.equal(saved.text, "“deliberate,”");
  assert.equal(saved.cfi, new URL(quoted.split("](")[1].slice(0, -1)).searchParams.get("cfi"));
  assert.ok(!("word" in saved || "kind" in saved));
  await btn("查看本书高亮").click();
  await root.locator(".folio-items button").first().click();
  await p.waitForTimeout(380);
  assert.equal(
    await pages
      .first()
      .evaluate((el) =>
        el.contentWindow.CSS.highlights.get("locate").values().next().value.toString(),
      ),
    saved.text,
  );
  await btn("上下滚动阅读").click();
  await p.waitForTimeout(360);
  assert.equal(await pages.count(), 1);
  await pick(0, 3, null, "passage", 4);
  const plain = "Keep  the Original wording.\nDon’t change the writer’s punctuation.";
  assert.equal(await copy("仅复制原文"), plain);
  await pick(0, 3, null, "passage", 4);
  assert.ok((await copy("复制摘录")).startsWith("> " + plain.replace("\n", "\n> ") + " [↩]("));
  await resize(505, 850);
  await btn("夜间模式").click();
  await pick(0, 1, "well-known", "word");
  assert.ok(!(await btn("复制单词").isVisible()));
  await p.keyboard.press("Tab");
  await p.keyboard.press("End");
  await p.keyboard.press("ArrowLeft");
  assert.equal(await focused(), "更多");
  await p.keyboard.press("Enter");
  await btn("查词").waitFor();
  assert.equal(await focused(), "查词");
  await p.keyboard.press("ArrowRight");
  assert.equal(await focused(), "翻译");
  await p.keyboard.press("ArrowRight");
  assert.equal(await focused(), "制卡");
  await p.keyboard.press("ArrowRight");
  await btn("复制单词").waitFor();
  assert.equal(await focused(), "复制单词");
  await checkBounds();
  await snapshot("compact-tools");
  await p.keyboard.press("Enter");
  await popup.waitFor({ state: "hidden" });
  assert.equal(await p.evaluate(() => window.copied), "well-known");
  await resize(370, 750);
  await pick(0, 2, "“deliberate,”", "word");
  await btn("更多").click();
  await checkBounds();
  await close();
  await p.waitForTimeout(260);
  assert.equal((await marks()).length, 1);
  assert.deepEqual(network, []);
  console.log("CFI, CROSS-PARAGRAPH FIDELITY, NARROW MORE AND NIGHT OK");
};
