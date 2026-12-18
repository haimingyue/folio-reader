module.exports = async (p, name, assert) => {
  const pause = (ms = 230) => p.waitForTimeout(ms);
  const resize = async (width, height = 920) => {
    await p.setViewportSize({ width, height });
    await pause(420);
  };
  await resize(1700);
  await p.evaluate(async (name) => {
    app.workspace.leftSplit.collapse();
    await app.workspace.getLeaf().openFile(app.vault.getFileByPath(name));
  }, name);
  await pause(850);
  const root = p.locator(".folio-root");
  const sheets = root.locator(".folio-sheets iframe");
  const snap = async (n) => {
    await p.mouse.move(5, 5);
    await pause(300);
    await root.screenshot({ path: ".test/" + n + ".png" });
  };
  const click = async (n) => {
    await root.locator('button[aria-label="' + n + '"]').click();
    await pause();
  };
  const state = () =>
    sheets.evaluateAll((els) =>
      els.map((el) => {
        const d = el.contentDocument,
          w = d.defaultView;
        return {
          title: d.querySelector("h1")?.innerText,
          w: w.innerWidth,
          x: w.scrollX,
          y: w.scrollY,
          max: d.documentElement.scrollWidth,
          visible: getComputedStyle(el).visibility,
          marks: w.CSS.highlights.get("mint")?.size,
        };
      }),
    );
  console.log("initial", await state());
  await snap("spread");
  await root.locator('button[aria-label="上下滚动阅读"]').hover();
  await pause(600);
  await root.screenshot({ path: ".test/mode.png" });
  assert.deepEqual(
    (await state()).map((x) => x.title),
    ["版权信息", "楔子"],
  );
  assert.equal(await root.locator(".folio-tools button svg").count(), 7);
  await click("夜间模式");
  await snap("night");
  await click("日间模式");
  await click("下一页");
  const next = await state();
  console.log("after spread", next);
  await snap("interior");
  assert.deepEqual(
    next.map((x) => x.x),
    [next[0].w, next[1].w * 2],
  );
  await click("上一页");
  assert.deepEqual(
    (await state()).map((x) => x.title),
    ["版权信息", "楔子"],
  );
  const right = p.frameLocator(".folio-sheets iframe").nth(1);
  await right
    .locator("p")
    .first()
    .evaluate((el) => {
      const d = el.ownerDocument,
        r = d.createRange(),
        s = d.getSelection();
      r.setStart(el.firstChild, 0);
      r.setEnd(el.firstChild, el.textContent.indexOf("。") + 1);
      s.removeAllRanges();
      s.addRange(r);
    });
  await pause(300);
  await snap("right-select");
  await click("薄荷");
  const note = await p.evaluate(async () =>
    app.vault.read(app.vault.getFileByPath("候潮记 - 摘录.md")),
  );
  assert.ok(note.includes("## 楔子") && note.includes("[↩]("));
  assert.equal((await state())[1].marks, 1);
  await click("隐藏书中高亮");
  assert.ok(!(await state())[1].marks);
  await click("显示书中高亮");
  assert.equal((await state())[1].marks, 1);
  await click("下一页");
  await click("下一页");
  const later = await state();
  assert.equal(later[0].x, later[0].w * 3);
  await click("上下滚动阅读");
  assert.equal(await sheets.count(), 1);
  assert.ok((await state())[0].y > 0);
  await snap("scroll");
  await click("左右翻页阅读");
  console.log("after switch", await state());
  assert.equal((await state())[0].x, later[0].x);
  await resize(650, 850);
  assert.equal(await sheets.count(), 1);
  await snap("narrow");
  const single = (await state())[0];
  assert.equal(single.x % single.w, 0);
  await resize(1700);
  assert.equal(await sheets.count(), 2);
  for (const item of await state()) assert.equal(item.x % item.w, 0);
  await click("查看本书高亮");
  await root.locator(".folio-items button").first().click();
  await pause();
  const pos = await state();
  assert.equal(pos[0].title, "楔子");
  assert.equal(pos[0].x, 0);
  assert.ok(await sheets.first().evaluate((e) => e.contentWindow.CSS.highlights.has("locate")));
  console.log("SPREAD, TURN, SELECTION, TOGGLE, RESIZE, JUMP OK");
  await click("阅读设置");
  await p.locator(".menu-item").filter({ hasText: "自动适应窗口" }).click();
  await pause();
  await p
    .frameLocator(".folio-sheets iframe")
    .first()
    .locator("p")
    .nth(2)
    .evaluate((el) => {
      const d = el.ownerDocument,
        r = d.createRange(),
        s = d.getSelection();
      r.selectNodeContents(el);
      s.removeAllRanges();
      s.addRange(r);
    });
  await root.locator(".folio-actions").waitFor({ timeout: 3500 });
  await click("琥珀");
  await click("在旁边打开本书摘录");
  await p.waitForFunction(
    () => document.querySelectorAll(".is-live-preview .folio-return").length === 2,
    undefined,
    { timeout: 4500 },
  );
  assert.equal(await sheets.count(), 1);
  assert.equal(await root.locator(".folio-title").innerText(), "楔子");
  assert.equal(await root.evaluate((el) => el.classList.contains("folio-paged")), false);
  await p.evaluate(() => {
    const ed = app.workspace.getLeavesOfType("markdown")[0].view.editor;
    ed.setCursor({ line: ed.lastLine(), ch: 0 });
  });
  await p.mouse.move(1300, 700);
  await p.locator(".notice:visible").first().waitFor({ state: "hidden", timeout: 8500 });
  await pause(500);
  await p.screenshot({ path: ".test/side-by-side.png" });
  await p.evaluate(() => app.workspace.getLeavesOfType("markdown")[0].detach());
  await pause(600);
  assert.equal(await sheets.count(), 2);
  assert.equal((await state())[0].title, "楔子");
  console.log("ADAPTIVE READING WITH NOTES OK");
};
