const path = require("node:path");
const fs = require("node:fs");

module.exports = async (p, name, assert, resume) => {
  p.setDefaultTimeout(6000);
  const network = [];
  p.on("request", (r) => {
    if (/^https?:/i.test(r.url())) network.push(r.url());
  });
  const modal = p.locator(".folio-dictionary");
  const root = p.locator(".folio-root");
  const word = (label) => root.locator('button[aria-label="' + label + '"]');
  const info = () => p.evaluate(() => window.dict().info());
  const lookup = (text) => p.evaluate((text) => window.dict().lookup(text), text);
  const manage = async () => {
    await p.evaluate(() => app.commands.executeCommandById("folio-reader:manage-dictionary"));
    await modal.locator('input[type="file"]').waitFor({ state: "attached" });
  };
  const close = async () => {
    await p.keyboard.press("Escape");
    await modal.waitFor({ state: "hidden" });
  };
  const upload = async (file) => {
    const start = Date.now();
    // The isolated Electron process and this runner share a filesystem. Pass
    // the path to the native input, avoiding Playwright's 50 MiB transfer cap.
    const client = await p.context().newCDPSession(p);
    try {
      const doc = await client.send("DOM.getDocument");
      const { nodeId } = await client.send("DOM.querySelector", {
        nodeId: doc.root.nodeId,
        selector: '.folio-dictionary input[type="file"]',
      });
      await client.send("DOM.setFileInputFiles", { nodeId, files: [file] });
    } finally {
      await client.detach();
    }
    await modal
      .locator(".folio-dict-status")
      .filter({ hasText: /导入完成|导入失败/ })
      .waitFor({ timeout: 180000 });
    const status = await modal.locator(".folio-dict-status").innerText();
    console.log("IMPORT", Date.now() - start, status);
    assert.match(status, /导入完成/);
  };
  const real = process.env.FOLIO_ECDICT;
  const sample = path.resolve("docs/sample-ecdict.csv");
  await p.setViewportSize({ width: 1570, height: 910 });
  if (resume) {
    await p.evaluate(() => {
      if (navigator.onLine) throw Error("Restart expected to be offline");
      window.dict = () => app.plugins.plugins["folio-reader"].dictionary;
    });
    assert.equal((await lookup("FEEDBACK")).entry.word, "feedback");
    assert.ok(real ? (await info()).count > 700000 : (await info()).count === 9);
    console.log("NEW PROCESS LOADED INDEX WITHOUT CSV");
    await manage();
    await modal
      .locator('input[type="file"]')
      .setInputFiles({
        name: "new.csv",
        mimeType: "text/csv",
        buffer: Buffer.from("word,translation\nfeedback,新词典"),
      });
    const outcome = modal.locator(".folio-dict-status").filter({hasText:/导入完成|导入失败/});
    await outcome.waitFor({timeout:90000});
    assert.match(await outcome.innerText(), /导入完成/);
    assert.equal((await lookup("feedback")).entry.translation, "新词典");
    assert.equal(await lookup("deliberate"), null);
    await modal.getByText("移除词典", { exact: true }).click();
    await modal.getByText("确认移除", { exact: true }).click();
    await modal.getByText(/已移除本机索引/).waitFor({timeout:90000});
    assert.equal(await info(), undefined);
    assert.ok(fs.existsSync(sample) && (!real || fs.existsSync(real)));
    assert.equal(await p.evaluate(() => app.vault.getMarkdownFiles().length), 2);
    assert.deepEqual(network, []);
    console.log("OFFLINE REPLACEMENT AND REMOVAL OK");
    return;
  }
  await p.evaluate(async (name) => {
    if (navigator.onLine) throw Error("Offline test expected");
    window.dict = () => app.plugins.plugins["folio-reader"].dictionary;
    Object.defineProperty(navigator.clipboard, "writeText", {
      configurable: true,
      value: async (text) => {
        window.copied = text;
      },
    });
    app.workspace.leftSplit.collapse();
    await app.workspace.getLeaf().openFile(app.vault.getFileByPath(name));
  }, name);
  const pick = async () => {
    const frame = p.frameLocator(".folio-sheets iframe").nth(1);
    await frame
      .locator("p")
      .nth(2)
      .evaluate((el) => {
        const d = el.ownerDocument,
          r = d.createRange(),
          s = d.getSelection();
        const at = el.textContent.indexOf("“deliberate,”");
        r.setStart(el.firstChild, at);
        r.setEnd(el.firstChild, at + "“deliberate,”".length);
        s.removeAllRanges();
        s.addRange(r);
      });
    await word("查词").click();
  };
  await p.waitForTimeout(500);
  await pick();
  await root.getByText("导入词典", { exact: true }).click();
  await upload(sample);
  assert.equal((await info()).count, 9);
  assert.equal((await lookup("DON’T")).entry.word, "don't");
  assert.equal((await lookup("WENT")).entry.word, "go");
  assert.equal((await lookup("better")).base.word, "good");
  assert.equal(await lookup("no-such-headword"), null);
  assert.equal((await lookup("BOOKS")).entry.word, "book");
  const original = await info();
  for (const [name, content] of [
    ["bad.csv", "word,phonetic\nwrong,x"],
    ["truncated.csv", 'word,translation\nwrong,"xxx'],
    ["bad-utf8.csv", Buffer.from([255, 255, 254])],
  ]) {
    await modal
      .locator('input[type="file"]')
      .setInputFiles({ name, mimeType: "text/csv", buffer: Buffer.from(content) });
    await modal.getByText(/导入失败/).waitFor();
    await modal.locator('input[type="file"]').waitFor({ state: "attached" });
    assert.deepEqual(await info(), original);
  }
  await modal
    .locator('input[type="file"]')
    .setInputFiles({
      name: "cancel.csv",
      mimeType: "text/csv",
      buffer: Buffer.from("word,translation\n" + "wrong,不可生效\n".repeat(250000)),
    });
  await modal.getByText("取消导入", { exact: true }).click();
  await modal.getByText(/已取消导入/).waitFor();
  assert.deepEqual(await info(), original);
  assert.equal((await lookup("WENT")).entry.word, "go");
  console.log("FAILED REPLACEMENT AND CANCELLATION OK");
  if (real) {
    await upload(path.resolve(real));
    assert.ok((await info()).count > 700000);
    assert.equal((await lookup("went")).base.word, "go");
    assert.ok((await lookup("feedback")).entry.translation.includes("反馈"));
    assert.equal((await lookup("well-known")).entry.word, "well-known");
    assert.equal((await lookup("don’t")).entry.word, "don't");
    console.log("REAL INDEX", await info());
  }
  await modal.locator('input[type="text"]').fill("feedback");
  await modal.getByText("查询", { exact: true }).click();
  await modal.locator(".folio-meanings").first().waitFor();
  await close();
  await pick();
  await root.locator(".folio-meanings").waitFor();
  assert.ok((await root.locator(".folio-headword").innerText()).includes("deliberate"));
  assert.ok(await root.locator(".folio-phonetic").isVisible());
  assert.ok(await root.locator(".folio-pos").first().isVisible());
  await p.mouse.move(800, 60);
  await root.screenshot({ path: real ? ".test/real-lookup.png" : ".test/lookup.png" });
  await word("复制释义").click();
  assert.match(await p.evaluate(() => window.copied), /deliberate.*\n[\s\S]*[\u4e00-\u9fff]/);
  await word("复制摘录").click();
  assert.ok((await p.evaluate(() => window.copied)).startsWith("> “deliberate,” [↩]("));
  const prior = await info();
  await p.evaluate(async () => {
    const plugins = app.plugins;
    await plugins.disablePlugin("folio-reader");
    await plugins.enablePlugin("folio-reader");
  });
  assert.deepEqual(await info(), prior);
  assert.equal((await lookup("DELIBERATE")).entry.word, "deliberate");
  const timing = await p.evaluate(async () => {
    const start = performance.now();
    for (let i = 0; i < 20; i++)
      await window.dict().lookup(["feedback", "deliberate", "went", "absent-in-dictionary"][i % 4]);
    return (performance.now() - start) / 20;
  });
  console.log("AFTER RELOAD MEAN MS", timing);
  assert.equal(await p.evaluate(() => app.vault.getMarkdownFiles().length), 2);
  assert.deepEqual(network, []);
  console.log("OFFLINE LOOKUP AND COPY OK");
};
