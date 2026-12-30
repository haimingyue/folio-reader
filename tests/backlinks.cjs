// Use a real pre-upgrade note and EPUB without data.json. Guard the document
// so that a failing test never sends an obsidian:// URI to the daily vault.
module.exports = async (p, assert) => {
  p.setDefaultTimeout(9000);
  const original = await p.evaluate(async () => {
    const file = app.vault.getFileByPath("随笔.md");
    const note = await app.vault.read(file);
    const leaf = app.workspace.getLeaf();
    await leaf.openFile(file);
    window.eventsAtDocument = [];
    for (const event of ["mousedown", "mouseup", "click", "keydown"]) {
      document.addEventListener(
        event,
        (e) => {
          if (!e.target.closest?.(".folio-return")) return;
          window.eventsAtDocument.push(event);
          e.preventDefault();
          e.stopImmediatePropagation();
        },
        true,
      );
    }
    window.testLeaf = leaf;
    window.jumps = 0;
    const plugin = app.plugins.plugins["folio-reader"];
    const jump = plugin.jump.bind(plugin);
    plugin.jump = (loc) => {
      window.jumps++;
      return (window.jumped = jump(loc));
    };
    return note;
  });
  assert.ok(original.includes("&path="));
  const live = p.locator(".is-live-preview .folio-return").first();
  await live.waitFor();
  assert.ok((await live.getAttribute("data-folio-href")).includes("&epub="));
  // Start with only a legacy excerpt and its EPUB. Do not prime the book
  // index by following the link or opening the reader before recovery.
  assert.deepEqual(
    await p.evaluate(() => Object.keys(app.plugins.plugins["folio-reader"].data.books)),
    [],
  );
  await p.evaluate(() => app.commands.executeCommandById("folio-reader:restore-highlights"));
  const modal = p.locator(".modal").filter({ hasText: "从 Markdown 摘录恢复高亮" });
  await modal.getByText("恢复所选高亮").click();
  await p.waitForFunction(
    () => Object.values(app.plugins.plugins["folio-reader"].data.books)[0]?.marks.length === 1,
  );
  const recovered = await p.evaluate(async () => {
    const plugin = app.plugins.plugins["folio-reader"];
    await plugin.writing;
    return Object.values(plugin.data.books)[0].marks[0];
  });
  const params = new URL(original.match(/obsidian:\/\/[^)]+/)[0]).searchParams;
  assert.equal(recovered.cfi, params.get("cfi"));
  assert.equal(recovered.book, params.get("book"));
  assert.equal(recovered.excerpt, null);
  assert.equal(await p.evaluate(() => testLeaf.view.editor.getValue()), original);
  console.log("LEGACY MARKDOWN RECOVERY WITHOUT DATA.JSON OR AN OPEN READER OK");
  // Simulate a theme / editor with no .cm-link wrapper.
  await live.evaluate((el) => el.closest(".cm-link")?.classList.remove("cm-link"));
  await live.click({ modifiers: ["Meta"] });
  await p.evaluate(() => window.jumped);
  const target = p.frameLocator(".folio-stage iframe").locator('[data-anchor="second"]');
  await target.waitFor();
  assert.ok(
    await target.evaluate((el) => el.ownerDocument.defaultView.CSS.highlights.has("locate")),
  );
  assert.deepEqual(await p.evaluate(() => [jumps, eventsAtDocument]), [1, []]);
  await p.evaluate(() => app.workspace.revealLeaf(testLeaf));
  // Inside contenteditable, Playwright's press() targets the editor itself.
  // Test the icon's key event separately from editing text at the cursor.
  await live.dispatchEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
  await p.waitForFunction(() => jumps === 2);
  await p.evaluate(() => window.jumped);
  assert.equal(await p.evaluate(() => testLeaf.view.editor.getValue()), original);
  await p.evaluate(async () => {
    await app.workspace.revealLeaf(testLeaf);
    app.workspace.setActiveLeaf(testLeaf, { focus: true });
    await app.commands.executeCommandById("folio-reader:repair-excerpt-links");
  });
  assert.equal(
    await p.evaluate(() => testLeaf.view.editor.getValue()),
    original.replace("&path=", "&epub="),
  );
  await p.evaluate(() => testLeaf.view.editor.undo());
  assert.equal(await p.evaluate(() => testLeaf.view.editor.getValue()), original);
  await p.evaluate(async () => {
    await testLeaf.view.save();
    await testLeaf.setViewState({
      type: "markdown",
      state: { file: "随笔.md", mode: "preview" },
    });
    await app.workspace.revealLeaf(testLeaf);
  });
  const anchor = p.locator("a.folio-return").first();
  await anchor.waitFor();
  const href = new URL(await anchor.getAttribute("href"));
  assert.equal(href.searchParams.has("path"), false);
  assert.equal(href.searchParams.get("epub"), "窗边 + (测试) #1.epub");
  await anchor.click();
  await p.waitForFunction(() => jumps === 3);
  await p.evaluate(() => window.jumped);
  await p.evaluate(() => app.workspace.revealLeaf(testLeaf));
  await anchor.press("Enter");
  await p.waitForFunction(() => jumps === 4);
  await p.evaluate(() => window.jumped);
  assert.deepEqual(await p.evaluate(() => eventsAtDocument), []);
  console.log("LEGACY LIVE, META CLICK, ENTER, REPAIR, UNDO AND READING VIEW OK");
  await p.evaluate(async () => {
    await app.workspace.revealLeaf(testLeaf);
    const win = app.workspace.moveLeafToPopout(testLeaf).win;
    window.testWin = win;
    win.document.addEventListener(
      "click",
      (e) => {
        if (!e.target.closest?.("a.folio-return")) return;
        window.eventsAtDocument.push("popout");
        e.preventDefault();
        e.stopImmediatePropagation();
      },
      true,
    );
  });
  await p.waitForFunction(() => testWin.document.querySelector("a.folio-return"));
  await p.evaluate(() => testWin.document.querySelector("a.folio-return").click());
  await p.waitForFunction(() => jumps === 5);
  await p.evaluate(() => window.jumped);
  assert.deepEqual(await p.evaluate(() => eventsAtDocument), []);
  assert.equal(
    await p.evaluate(() => app.vault.read(app.vault.getFileByPath("随笔.md"))),
    original,
  );
  console.log("POPOUT LOCAL JUMP, NO NOTE REWRITE OK");
};
