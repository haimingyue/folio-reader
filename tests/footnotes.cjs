module.exports = async (p, name, assert) => {
  p.setDefaultTimeout(6500);
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await p.setViewportSize({ width: 1600, height: 995 });
  await p.evaluate(async (name) => {
    app.workspace.leftSplit.collapse();
    const leaf = app.workspace.getLeaf();
    await leaf.openFile(app.vault.getFileByPath(name));
    window.reader = leaf.view;
    window.clipboardTest = "";
    Object.defineProperty(navigator.clipboard, "writeText", {
      configurable: true,
      value: async (s) => {
        window.clipboardTest = s;
      },
    });
  }, name);
  const root = p.locator(".folio-root");
  const page = (i) => p.frameLocator(".folio-sheets iframe").nth(i);
  const left = page(0),
    right = page(1);
  const popup = root.getByRole("dialog", { name: "脚注" });
  const button = (t) => root.locator('button[aria-label="' + t + '"]');
  const text = async (expected) => {
    await popup.waitFor();
    assert.equal(await popup.locator(".folio-footnote-text").innerText(), expected);
    assert.ok(
      await popup.evaluate((el) => {
        const a = el.getBoundingClientRect(),
          b = el.parentElement.getBoundingClientRect();
        return (
          a.left >= b.left &&
          a.right <= b.right + 1 &&
          a.top >= b.top &&
          a.bottom <= b.bottom + 1
        );
      }),
    );
  };
  const closed = () => popup.waitFor({ state: "hidden" });
  const icons = left.locator("img.note-icon");
  await right.locator('[data-anchor="second"]').waitFor();
  await p.waitForTimeout(350);
  assert.deepEqual(await icons.evaluateAll((imgs) => imgs.map((i) => i.offsetWidth)), [10, 11]);
  assert.equal(await left.locator("aside[hidden]").count(), 3);
  assert.equal(await right.locator("aside[hidden]").count(), 3);
  assert.ok(await right.locator("[data-anchor=unused]").isVisible());
  assert.equal(await left.locator('img[alt="标尺"]').evaluate((el) => el.offsetHeight), 36);
  assert.equal(await left.locator('img[alt="示意"]').evaluate((el) => el.offsetWidth), 38);
  assert.equal(await right.locator('img[alt="测试图"]').getAttribute("style"), null);
  assert.ok(
    await right
      .locator('img[alt="插图甲"]')
      .evaluate((el) => el.offsetWidth <= el.ownerDocument.defaultView.innerWidth),
  );
  await icons.first().click();
  await text("第一条注释，指早期的港口灯塔。");
  await button("复制脚注").click();
  assert.equal(await p.evaluate(() => clipboardTest), "第一条注释，指早期的港口灯塔。");
  await button("关闭脚注").click();
  await closed();
  await icons.last().click();
  await text("第二条注释，指海图中的标记。");
  await p.mouse.move(0, 0);
  await root.screenshot({ path: ".test/footnotes-wide.png" });
  await p.keyboard.press("Escape");
  await closed();
  await left.locator('[data-note-ref="chapter"]').click();
  await text("An endnote in another chapter.");
  assert.equal(await p.evaluate(() => reader.index), 0);
  await right.locator("h1").click();
  await closed();
  await right.locator("sup [data-note-ref]").press("Enter");
  await text("The tide was coming in.");
  await p.keyboard.press("Escape");
  await closed();
  await right.locator("sup [data-note-ref]").press("Space");
  await text("The tide was coming in.");
  await button("关闭脚注").click();
  const fallback = right.locator('img[alt="注释备用文字"]');
  assert.ok((await fallback.evaluate((im) => im.offsetWidth)) < 22);
  await fallback.click();
  await text("注释备用文字");
  await button("关闭脚注").click();
  for (const [anchor, value] of [
    ["tide", "潮汐观测记录"],
    ["missing", "另一条说明"],
  ]) {
    const marker = right.locator('.note-missing[data-ref="#' + anchor + '"]');
    assert.ok(await marker.evaluate((el) => el.offsetWidth > 0 && !el.textContent));
    await marker.click();
    await text(value);
    await button("关闭脚注").click();
  }
  await left.getByText("②", { exact: true }).click();
  await text("A quiet evening.\nSecond line");
  await button("关闭脚注").click();
  console.log("BOTH PAGES, DUPLICATE IDS, ALT, CROSS-CHAPTER, KEYBOARD, COPY AND IMAGES OK");

  const sample = await p.evaluate(() => {
    const d = reader.left.doc,
      r = d.createRange();
    r.setStart(d.querySelector("[data-anchor=first]").firstChild, 0);
    r.setEnd(d.querySelector("[data-anchor=last]").firstChild, 5);
    const c = reader.book.selection(0, r);
    const restored = reader.book.range(d, c, 0);
    const ref = d.querySelector("aside").firstChild;
    const a = d.createRange();
    a.setStart(ref, 0);
    a.setEnd(ref, 4);
    window.legacy = reader.book.selection(0, a);
    return [c.text, r.toString() === restored.toString(), r.toString().includes("第二条注释")];
  });
  assert.ok(
    !sample[0].includes("注释") && sample[0].includes("灯光") && sample[1] && sample[2],
    JSON.stringify(sample),
  );
  await p.evaluate(async () => reader.jump(legacy));
  assert.ok(await left.locator("aside").first().isVisible());
  assert.ok(await p.evaluate(() => reader.left.win.CSS.highlights.get("locate").size === 1));
  await p.evaluate(async () => reader.render(0, 0));
  await icons.first().click();
  await popup.waitFor();
  await p.setViewportSize({ width: 780, height: 795 });
  await closed();
  await p.waitForFunction(() => !reader.right && !reader.left.pages);
  await button("夜间模式").click();
  await icons.first().click();
  await text("第一条注释，指早期的港口灯塔。");
  assert.ok(await popup.evaluate((el) => el.closest(".folio-night") !== null));
  await p.mouse.move(0, 0);
  await root.screenshot({ path: ".test/footnotes-narrow.png" });
  await button("关闭脚注").click();
  await left.getByText("regular link").click();
  await left.locator("[data-anchor=second]").waitFor();
  await left.getByText("长注", { exact: true }).click();
  await popup.waitFor();
  assert.ok(
    await popup
      .locator(".folio-footnote-text")
      .evaluate((el) => el.scrollHeight > el.clientHeight),
  );
  await button("上一页").click();
  await closed();
  assert.deepEqual(errors, []);
  console.log(
    "HIDDEN NOTES EXCLUDED FROM CLIPS, LEGACY JUMP, NARROW NIGHT, LONG NOTE AND LINK OK",
  );
};
