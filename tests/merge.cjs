module.exports = async (p, name, assert) => {
  p.setDefaultTimeout(6500);
  await p.setViewportSize({ width: 1580, height: 960 });
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await p.evaluate(async (name) => {
    const ws = app.workspace;
    ws.leftSplit.collapse();
    window.plugin = app.plugins.plugins["folio-reader"];
    window.leaf = ws.getLeaf();
    await leaf.openFile(app.vault.getFileByPath(name));
    window.bookData = leaf.view.record;
    bookData.note = "随笔.md";
    window.noteFile = app.vault.getFileByPath(bookData.note);
    window.readNote = () => plugin.editorFor(noteFile)?.getValue() ?? app.vault.read(noteFile);
    window.openNote = async () => {
      const l = ws.getLeaf("split");
      await l.openFile(noteFile, { active: true, state: { mode: "source" } });
      window.editor = l.view.editor;
    };
    window.runCmd = (id) => app.commands.executeCommandById("folio-reader:" + id);
  }, name);
  const toolbar = p.locator(".folio-actions");
  const frame = p.frameLocator(".folio-sheets iframe").first();
  await frame.locator("p").first().waitFor();
  await p.waitForTimeout(450);
  const pick = async (i, start, end, color = "薄荷") => {
    await frame
      .locator("p")
      .nth(i)
      .evaluate(
        (el, [a, b]) => {
          const d = el.ownerDocument;
          const w = d.createTreeWalker(el, 4);
          const range = d.createRange();
          let pos = 0,
            node,
            started = false;
          while ((node = w.nextNode())) {
            const last = pos + node.length;
            if (!started && a < last) {
              range.setStart(node, a - pos);
              started = true;
            }
            if (b <= last) {
              range.setEnd(node, b - pos);
              break;
            }
            pos = last;
          }
          if (!node || range.collapsed) throw Error("bad fixture range " + el.textContent);
          d.defaultView.focus();
          const s = d.getSelection();
          s.removeAllRanges();
          s.addRange(range);
        },
        [start, end],
      );
    await toolbar.waitFor();
    await p.waitForTimeout(200);
    await toolbar.getByRole("button", { name: color, exact: true }).click();
    await toolbar.waitFor({ state: "hidden" });
    await p.evaluate(() => plugin.writing);
  };
  const note = () => p.evaluate(() => readNote());
  const marks = () => p.evaluate(() => bookData.marks);
  const count = async () => ((await note()).match(/\[↩\]/g) || []).length;
  const cmd = async (key) => {
    assert.ok(await p.evaluate((key) => runCmd(key), key));
    await p.evaluate(() => plugin.writing);
  };
  const notices = () => p.locator(".notice").allTextContents();
  const text = await frame.locator("p").first().textContent();
  const erase = "删除高亮和对应摘录";
  assert.equal(await p.evaluate(() => plugin.data.syncDelete), true);
  assert.equal(await p.evaluate(() => plugin.data.merge), true);
  await pick(0, 4, 15);
  const orig = await note();
  const first = (await marks())[0];
  assert.equal(await count(), 1);
  await pick(0, 0, 28);
  assert.equal(await count(), 1, JSON.stringify(await notices()));
  assert.equal((await marks()).length, 1);
  const expanded = await note();
  assert.ok(expanded.includes(text.slice(0, 28)) && expanded.includes("^folio-" + first.id));
  const newMark = (await marks())[0];
  assert.equal(newMark.id, first.id);
  assert.notEqual(newMark.cfi, first.cfi);
  assert.equal(
    new URL(expanded.match(/\[↩\]\((.+?)\)/)[1]).searchParams.get("cfi"),
    newMark.cfi,
  );
  await p.locator(".folio-undo").last().click();
  await p.evaluate(() => plugin.writing);
  assert.equal(await note(), orig);
  assert.deepEqual(await marks(), [first]);
  console.log("EXPAND, STABLE BLOCK ID, BACKLINK, CLOSED NOTE UNDO OK");
  await p.evaluate(async () => {
    await app.fileManager.renameFile(noteFile, "原摘录.md");
    bookData.note = "另一篇.md";
  });
  await pick(0, 4, 15, erase);
  assert.equal(await count(), 0, JSON.stringify(await notices()));
  assert.equal((await marks()).length, 0);
  await cmd("undo-delete");
  assert.equal(await note(), orig);
  assert.equal((await marks())[0].excerpt.path, "原摘录.md");
  await p.evaluate(async () => {
    await app.fileManager.renameFile(noteFile, "随笔.md");
    bookData.note = noteFile.path;
  });
  await pick(0, 12, 22);
  assert.ok((await note()).includes(text.slice(4, 22)));
  await pick(0, 6, 10, "蔷薇");
  assert.equal(await count(), 1);
  assert.equal((await marks()).length, 2);
  const shared = await note();
  const sharedMarks = await marks();
  await pick(0, 4, 22, erase);
  assert.equal((await marks()).length, 1);
  assert.ok(
    (await note()).includes("> " + text.slice(6, 10).trim() + " [↩]"),
    JSON.stringify(await notices()),
  );
  assert.equal(
    new URL((await note()).match(/\[↩\]\((.+?)\)/)[1]).searchParams.get("cfi"),
    (await marks())[0].cfi,
  );
  await cmd("undo-delete");
  assert.equal(await note(), shared);
  assert.deepEqual(await marks(), sharedMarks);
  console.log("RENAME AND REBIND, SHRINK SHARED EXCERPT AND UNDO OK");
  await pick(0, 0, 12, "蔷薇");
  assert.equal(await count(), 1);
  assert.ok((await note()).includes(text.slice(0, 22)));
  assert.deepEqual(
    (await marks()).map((m) => [m.text, m.color]),
    [
      [text.slice(0, 12), "rose"],
      [text.slice(4, 22), "mint"],
    ],
  );
  await pick(0, 22, 26);
  assert.equal(await count(), 2);
  await pick(0, 17, 32);
  assert.equal(await count(), 1, JSON.stringify(await notices()));
  assert.ok((await note()).includes(text.slice(0, 32)));
  assert.equal((await marks()).length, 2);
  console.log("PARTIAL OVERLAP, NESTED COLOR, ADJACENCY AND BRIDGE OK");
  const cross = await frame.locator("p").nth(2).textContent();
  await pick(2, 1, 17);
  await pick(2, 10, cross.length);
  assert.equal(await count(), 2);
  assert.ok((await note()).includes(cross.slice(1)));
  await p.evaluate(async () => {
    await openNote();
    await app.workspace.revealLeaf(leaf);
  });
  await p.waitForTimeout(500);
  const hidden = await note();
  await pick(0, 0, text.length);
  assert.equal(await count(), 2);
  assert.ok((await note()).includes(text));
  await cmd("undo-merge");
  assert.equal(await note(), hidden);
  await p.evaluate(() => editor.setCursor({ line: 0, ch: 0 }));
  const href = p.locator(".markdown-source-view .folio-return").first();
  await href.waitFor();
  await href.click();
  await p.waitForFunction(
    (expected) =>
      leaf.view.left.win.CSS.highlights.get("locate")?.values().next().value?.toString() ===
      expected,
    text.slice(0, 32),
    { timeout: 4000 },
  );
  console.log("ACROSS EMPHASIS AND OPEN EDITOR UNDO OK");
  await p.evaluate(() => {
    plugin.data.merge = false;
  });
  await pick(1, 2, 8);
  await pick(1, 0, 12);
  assert.equal(await count(), 4);
  await p.evaluate(async () => {
    plugin.data.merge = true;
    app.workspace.setActiveLeaf(plugin.viewFor(noteFile).leaf, { focus: true });
  });
  await p.waitForTimeout(230);
  const old = await note();
  const dialog = p.locator(".folio-organize");
  const open = async () => {
    await cmd("organize-excerpts");
    await dialog.waitFor({ timeout: 3000 }).catch(async (e) => {
      console.log(
        await notices(),
        await p.evaluate(() => [
          app.workspace.activeLeaf?.view.getViewType(),
          !!plugin.organizeModal,
          document.querySelector(".modal")?.textContent,
        ]),
      );
      throw e;
    });
  };
  const confirm = () => dialog.getByRole("button", { name: "确认整理" }).click();
  await open();
  const preview = await dialog.innerText();
  assert.ok(preview.includes("整理后 3 条"), preview);
  await dialog.getByText("取消", { exact: true }).click();
  assert.equal(await note(), old);
  await open();
  await confirm();
  await p.evaluate(() => plugin.writing);
  assert.equal(await count(), 3);
  await cmd("undo-merge");
  assert.equal(await note(), old);
  await open();
  await p.evaluate(() => editor.replaceRange("MY EDIT\n", { line: 0, ch: 0 }));
  await confirm();
  await p.evaluate(() => plugin.writing);
  assert.equal(await note(), "MY EDIT\n" + old);
  console.log("PREVIEW, CANCEL, ORGANIZE, STALE PREVIEW, HISTORY UNDO OK");
  await p.evaluate(async () => {
    const ids = Array.from(editor.getValue().matchAll(/\^folio-([\w-]+)/g), (m) => m[1]);
    const links = ids.map((id) => "[[随笔#^folio-" + id + "]]").join("\n");
    await app.vault.modify(app.vault.getFileByPath("另一篇.md"), links);
  });
  await p.waitForFunction(
    () =>
      app.metadataCache.getFileCache(app.vault.getFileByPath("另一篇.md"))?.links?.length >= 4,
  );
  await open();
  assert.match(await dialog.innerText(), /各有块引用/);
  assert.ok(await dialog.getByRole("button", { name: "确认整理" }).isDisabled());
  await dialog.getByText("取消", { exact: true }).click();
  console.log("PROTECTED EXTERNAL BLOCK REFERENCES OK");
  await p.evaluate(async () => {
    await app.workspace.revealLeaf(leaf);
    window.calls = [];
    plugin.cloud.post = async (url, key, body, signal) =>
      new Promise((resolve) =>
        calls.push({
          text: JSON.parse(body).messages[1].content,
          signal,
          finish: (t) => resolve(JSON.stringify({ choices: [{ message: { content: t } }] })),
        }),
      );
    const profile = {
      provider: "custom",
      endpoint: "https://api.example.com/v1",
      model: "example",
    };
    plugin.cloud.save(profile, "local-mock");
    plugin.automatic.enable(plugin.cloud.current());
  });
  await p.waitForTimeout(300);
  const cited = await note();
  await pick(1, 2, 8, erase);
  assert.equal(await note(), cited);
  assert.ok((await notices()).some((t) => t.includes("块引用")));
  await cmd("undo-delete");
  const english = await frame.locator("p").nth(5).textContent();
  const waitCount = (n) => p.waitForFunction((n) => calls.length === n, n, { timeout: 5500 });
  const answer = async (i, t) => {
    await p.evaluate(([i, t]) => calls[i].finish(t), [i, t]);
    await p.waitForFunction((t) => editor.getValue().includes(t), t, { timeout: 5000 });
    await p.evaluate(() => plugin.writing);
  };
  await pick(5, 0, 23);
  await waitCount(1);
  const pending = await note();
  await pick(5, 0, 23, erase);
  assert.ok(!(await note()).includes(english.slice(0, 23).trim()));
  assert.ok(await p.evaluate(() => calls[0].signal.aborted));
  await cmd("undo-delete");
  await p.evaluate(() => calls.shift().finish("取消后不应回填"));
  await p.evaluate(() => plugin.writing);
  assert.equal(await note(), pending);
  assert.equal(await p.evaluate(() => calls.length), 0);
  await pick(5, 0, 23, erase);
  console.log("DELETE ABORTS IN-FLIGHT TRANSLATION AND UNDO IGNORES LATE RESPONSE OK");
  await pick(5, 4, 12);
  await waitCount(1);
  await pick(5, 0, 23);
  await waitCount(2);
  assert.ok(await p.evaluate(() => calls[0].signal.aborted));
  await p.evaluate(() => calls[0].finish("不应出现"));
  await answer(1, "译文甲");
  assert.ok(!(await note()).includes("不应出现"));
  const prior = await note();
  await pick(5, 0, 23, erase);
  assert.ok(!(await note()).includes("译文甲"));
  assert.ok(!(await note()).includes(english.slice(0, 23).trim()));
  await cmd("undo-delete");
  assert.equal(await note(), prior);
  assert.equal(await p.evaluate(() => calls.length), 2);
  console.log("BLOCK REFERENCE PROTECTED, BILINGUAL DELETE AND UNDO WITHOUT RESEND OK");
  await pick(5, 15, 41);
  await waitCount(3);
  assert.equal(await p.evaluate(() => calls[2].text), english.slice(0, 41).trim());
  await answer(2, "译文乙");
  assert.ok(!(await note()).includes("译文甲"));
  await cmd("undo-merge");
  assert.equal(await note(), prior);
  await p.evaluate(() => editor.setValue(editor.getValue().replace("译文甲", "自己写的翻译")));
  const translated = await note();
  await pick(5, 0, 23, erase);
  assert.equal(await note(), translated);
  await cmd("undo-delete");
  await pick(5, 0, english.length);
  assert.ok((await note()).includes("自己写的翻译"));
  assert.equal(await p.evaluate(() => calls.length), 3);
  assert.ok((await note()).includes(english));
  await p.evaluate(() => editor.replaceRange("保留我的批注\n", { line: 0, ch: 0 }));
  const protectedNote = await note();
  await cmd("undo-merge");
  assert.equal(await note(), protectedNote);
  await p.evaluate(() => {
    plugin.automatic.disable();
    bookData.mergeAdjacent = true;
  });
  await pick(3, 0, 2);
  await pick(3, 2, 4);
  assert.ok((await note()).includes("> 2026 [↩]("));
  assert.ok((await marks()).some((m) => m.text === "2026"));
  await p.evaluate(() => {
    bookData.mergeAdjacent = false;
  });
  // Edited original stays put when a larger selection requests a merge.
  await pick(4, 0, 4);
  await p.evaluate(() =>
    editor.setValue(editor.getValue().replace("> 练习时要", "> 我的批注")),
  );
  const keep = await note();
  await pick(4, 0, 4, erase);
  assert.equal(await note(), keep);
  await cmd("undo-delete");
  await pick(4, 0, 8);
  assert.equal(await note(), keep);
  await p.getByRole("button", { name: "单独摘录", exact: true }).click();
  await p.evaluate(() => plugin.writing);
  assert.ok((await note()).includes("我的批注"));
  assert.ok((await note()).includes("练习时要辨认"));
  assert.equal((await marks()).filter((m) => m.pending !== undefined).length, 0);
  await p.evaluate(() => {
    plugin.automatic.setAuto(false);
    bookData.mergeAdjacent = false;
  });
  const disabled = await note();
  await pick(0, 32, 39);
  await pick(0, 36, 43);
  assert.equal(await note(), disabled);
  assert.ok((await marks()).some((m) => m.text === text.slice(32, 43)));
  await pick(3, 0, 4, erase);
  assert.ok(!(await note()).includes("> 2026 [↩]("));
  await p.evaluate(() => editor.replaceRange("新评论\n", { line: 0, ch: 0 }));
  const stale = await note();
  await cmd("undo-delete");
  assert.equal(await note(), stale);
  assert.ok(!(await marks()).some((m) => m.text === "2026"));
  console.log("MANUAL EDIT PROTECTION AND STALE DELETION UNDO OK");
  console.log(
    "LIVE UNION BACKLINK, STALE UNDO, OPTIONAL ADJACENCY, EDITED SOURCE CONFIRMATION AND HIGHLIGHT ONLY OK",
  );
  assert.deepEqual(errors, []);
  console.log(
    "CANCEL STALE RESPONSE, RETRANSLATE VERIFIED FULL UNION, UNDO AFTER FILL AND PROTECT EDITED TRANSLATION OK",
  );
};
