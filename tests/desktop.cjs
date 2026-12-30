const { chromium } = require("playwright");
const fs = require("node:fs"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const sample = require("./sample.cjs");
const restore = process.argv.includes("--restore"),
  restart = process.argv.includes("--restart");
const spread = process.argv.includes("--spread");
const notes = process.argv.includes("--notes");
const tools = process.argv.includes("--tools");
const dictionary = process.argv.includes("--dictionary");
const cloud = process.argv.includes("--cloud");
const bilingual = process.argv.includes("--bilingual");
const automatic = process.argv.includes("--automatic");
const anki = process.argv.includes("--anki");
const backup = process.argv.includes("--backup");
const backlinks = process.argv.includes("--backlinks");
const merge = process.argv.includes("--merge");
const footnotes = process.argv.includes("--footnotes");
const sync = process.argv.includes("--sync");
const progress = process.argv.includes("--progress");
const practice = tools || dictionary || cloud || bilingual || automatic || anki || merge;
const root = path.resolve(".test", "run-" + Date.now());
const dir = path.join(root, "vault"),
  profile = path.join(root, "obsidian"),
  plugins = path.join(dir, ".obsidian"),
  plug = path.join(plugins, "plugins", "folio-reader");
const name = practice ? "阅读与练习.epub" : spread ? "候潮记.epub" : "窗边 + (测试) #1.epub";
const json = (p, v) => fs.writeFileSync(p, JSON.stringify(v));
const launch = async (resumeDictionary = false, phase = "", peer, verify) => {
  const testRoot = peer ?? root;
  const dir = path.join(testRoot, "vault"),
    profile = path.join(testRoot, "obsidian");
  const started = Date.now();
  const proc = require("node:child_process").spawn(
    process.env.OBSIDIAN_EXE || "C:\\Program Files\\Obsidian\\Obsidian.exe",
    [
      "--remote-debugging-port=0",
      "--user-data-dir=" + profile,
      "--disable-gpu",
      "--disable-background-networking",
      "--disable-updates",
    ],
    {
      env: { ...process.env, APPDATA: testRoot, LOCALAPPDATA: testRoot },
      windowsHide: true,
      stdio: "ignore",
    },
  );
  let app;
  try {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const active = path.join(profile, "DevToolsActivePort");
    // Electron can briefly hold this file exclusively on Windows during startup.
    let port;
    for (let i = 0; i < 300 && !port; i++) {
      try {
        if (fs.statSync(active).mtimeMs >= started - 100)
          port = fs.readFileSync(active, "utf8").match(/^(\d+)\r?\n/)?.[1];
      } catch (e) {
        if (!["ENOENT", "EBUSY"].includes(e.code)) throw e;
      }
      if (!port) await sleep(100);
    }
    if (!port) throw Error("Test instance did not expose its port");
    app = await chromium.connectOverCDP("http://127.0.0.1:" + port, { timeout: 20000 });
    const ctx = app.contexts()[0];
    for (let i = 0; i < 100 && !ctx.pages().length; i++) await sleep(100);
    const p = ctx.pages()[0];
    await ctx.setOffline(true);
    p.on("pageerror", (e) => console.log("pageerror", e.stack?.slice(0, 800)));
    const startupFailures = [];
    p.on("console", (m) => {
      if (m.text().includes("Plugin failure: folio-reader"))
        startupFailures.push(m.text().slice(0, 420));
      if (!m.text().includes("Blocked script")) console.log("console", m.text().slice(0, 420));
    });
    await p.waitForFunction(
      () =>
        window.app?.vault?.adapter?.basePath && /Obsidian v?\d+\.\d+\.\d+/.test(document.title),
      null,
      { timeout: 30000 },
    );
    const title = await p.title();
    const actual = /Obsidian v?(\d+\.\d+\.\d+)/.exec(title)?.[1];
    console.log("Obsidian", actual, phase || process.argv[2] || "--fresh");
    if (process.env.FOLIO_EXPECT_OBSIDIAN)
      assert.equal(actual, process.env.FOLIO_EXPECT_OBSIDIAN, "Wrong Obsidian runtime");
    if (!(await p.evaluate((dir) => window.app?.vault?.adapter?.basePath === dir, dir)))
      throw Error("Not the isolated test vault");
    const trust = p.getByRole("button", { name: /trust author|trust.*vault/i }).first();
    await p
      .waitForFunction(
        () =>
          window.app?.plugins?.plugins?.["folio-reader"] ||
          Array.from(document.querySelectorAll("button")).some(
            (el) => el.offsetWidth && /trust author|trust.*vault/i.test(el.innerText),
          ),
        null,
        { timeout: 6000 },
      )
      .catch((error) => {
        // In restricted mode there is no prompt. Enable only inside our test vault below.
        if (error.name !== "TimeoutError") throw error;
      });
    if (await trust.isVisible()) {
      await trust.click();
      await p.waitForTimeout(1500);
      await p.keyboard.press("Escape");
      await p.waitForTimeout(300);
    }
    const valid = await p.evaluate((dir) => window.app?.vault?.adapter?.basePath === dir, dir);
    if (!valid) throw Error("Not the isolated test vault");
    await p.evaluate(async () => {
      const plugins = window.app.plugins;
      if (!plugins.manifests["folio-reader"]) await plugins.loadManifests();
      console.log("Test plugin manifests", Object.keys(plugins.manifests).join(","));
      if (!plugins.plugins["folio-reader"]) await plugins.enablePlugin("folio-reader");
    });
    await p.waitForFunction(() => Boolean(window.app.plugins.plugins["folio-reader"]), null, {
      timeout: 10000,
    });
    await p.evaluate(() => new Promise((resolve) => app.workspace.onLayoutReady(resolve)));
    {
      // Updated Obsidian builds can replace the initial renderer during launch.
      // Apply network emulation directly to the active vault target as well.
      const client = await ctx.newCDPSession(p);
      await client.send("Network.enable");
      await client.send("Network.emulateNetworkConditions", {
        offline: true,
        latency: 0,
        downloadThroughput: -1,
        uploadThroughput: -1,
      });
    }
    assert.equal(await p.evaluate(() => navigator.onLine), false);
    assert.deepEqual(startupFailures, [], "Folio Reader failed during startup");
    const outgoing = [];
    p.on("request", (r) => {
      if (/^https?:/.test(r.url())) outgoing.push(new URL(r.url()).origin);
    });
    try {
      if (process.argv.includes("--settings")) {
        await p.evaluate(() => {
          app.setting.open();
          app.setting.openTabById("folio-reader");
        });
        let panel;
        for (let attempt = 0; attempt < 50 && !panel; attempt++) {
          for (const window of ctx.pages()) {
            if (
              await window
                .getByText("备份与恢复", { exact: true })
                .first()
                .isVisible()
                .catch(() => false)
            )
              panel = window;
          }
          if (!panel) await p.waitForTimeout(150);
        }
        if (!panel)
          throw Error(
            "Settings not found in " + (await Promise.all(ctx.pages().map((w) => w.title()))),
          );
        for (const label of [
          "离线英汉词典",
          "手动翻译",
          "Anki 制卡",
          "双语自动摘录",
          "高亮即摘录",
          "删除高亮时同步删除摘录",
          "自动合并重叠摘录",
          "默认摘录文件夹",
          "跨设备高亮同步与阅读进度",
          "备份与恢复",
        ])
          assert(await panel.getByText(label, { exact: true }).first().isVisible(), label);
        const toggle = panel
          .locator(".setting-item")
          .filter({ hasText: "删除高亮时同步删除摘录" })
          .locator(".checkbox-container")
          .first();
        for (const value of [false, true]) {
          await toggle.click();
          await p.waitForFunction(
            (value) => app.plugins.plugins["folio-reader"].data.syncDelete === value,
            value,
            { timeout: 4000 },
          );
          await p.evaluate(() => app.plugins.plugins["folio-reader"].saving);
          assert.equal(
            JSON.parse(fs.readFileSync(path.join(plug, "data.json"), "utf8")).syncDelete,
            value,
          );
        }
        console.log("DELETE SYNC TOGGLE PERSISTED OK");
        await panel.getByRole("button", { name: "查看说明", exact: true }).first().click();
        await p.waitForTimeout(400);
        let guide = false;
        for (const window of ctx.pages())
          if (
            await window
              .getByText(/不要用旧版整理工具/)
              .first()
              .isVisible()
          )
            guide = true;
        assert(guide, "Backup guide did not open");
        console.log("SETTINGS AND BACKUP GUIDE OK");
        return;
      }
      if (backup) {
        await require("./recovery.cjs").verify(p, phase, assert);
        return;
      }
      if (anki) {
        await require("./anki.cjs")(p, name, assert);
        return;
      }
      if (backlinks) {
        await require("./backlinks.cjs")(p, assert);
        return;
      }
      if (sync || progress) {
        if (verify) await verify(p);
        else
          await require("./sync.cjs")(
            p,
            name,
            assert,
            (other, fn) => launch(false, "sync-peer", other, fn),
            root,
          );
        return;
      }
      if (footnotes) {
        await require("./footnotes.cjs")(p, name, assert);
        return;
      }
      if (merge) {
        await require("./merge.cjs")(p, name, assert);
        return;
      }
      if (automatic) {
        await require("./automatic.cjs")(p, name, assert);
        return;
      }
      if (bilingual) {
        await require("./bilingual.cjs")(p, name, assert);
        return;
      }
      if (cloud) {
        await require("./cloud.cjs")(p, name, assert, plug);
        return;
      }
      if (dictionary) {
        await require("./dictionary.cjs")(p, name, assert, resumeDictionary);
        return;
      }
      if (tools) {
        await require("./tools.cjs")(p, name, assert);
        return;
      }
      if (notes) {
        await require("./notes.cjs")(p, assert);
        return;
      }
      if (spread) {
        await require("./spread.cjs")(p, name, assert);
        return;
      }
      if (restart) {
        await p.evaluate(async () => {
          const a = window.app;
          await a.workspace.getLeaf(true).openFile(a.vault.getFileByPath("已移动.epub"));
        });
        const target = p.frameLocator(".folio-stage iframe").locator('[data-anchor="second"]');
        await target.waitFor({ timeout: 5000 });
        await p.waitForTimeout(300);
        const state = await target.evaluate((el) => {
          const w = el.ownerDocument.defaultView;
          return {
            scroll: w.scrollX,
            rose: w.CSS.highlights.get("rose")?.size,
            chapter: el.ownerDocument.querySelector("h1").textContent,
          };
        });
        console.log("RESTART", state);
        assert.ok(state.rose === 1 && state.scroll > 0 && state.chapter.includes("重读"));
        await p.evaluate(async () => {
          const a = window.app.plugins;
          await a.disablePlugin("folio-reader");
          await a.enablePlugin("folio-reader");
          if (!a.plugins["folio-reader"]) throw Error("reenable failed");
        });
        console.log("RESTART + REENABLE OK");
        return;
      }
      if (restore) {
        await p.evaluate(async () => {
          const a = window.app;
          if (Object.keys(a.plugins.plugins["folio-reader"].data.books).length)
            throw Error("not a clean profile");
          await a.workspace.getLeaf(true).setViewState({
            type: "markdown",
            state: { file: "随笔.md", mode: "preview" },
            active: true,
          });
        });
        await p.locator('a[href^="obsidian://folio-reader"]').first().click({ timeout: 5000 });
        const target = p.frameLocator(".folio-stage iframe").locator('[data-anchor="second"]');
        await target.waitFor({ timeout: 5000 });
        const result = await target.evaluate((el) => {
          const w = el.ownerDocument.defaultView,
            r = el.getBoundingClientRect();
          return w.CSS.highlights.has("locate") && r.top >= 0 && r.top < w.innerHeight;
        });
        assert.ok(result);
        console.log("RESTORE WITHOUT PLUGIN DATA OK");
        return;
      }
      await p.evaluate(async (name) => {
        const a = window.app;
        await a.workspace.getLeaf(true).openFile(a.vault.getAbstractFileByPath("随笔.md"));
        await a.workspace.getLeaf("split").openFile(a.vault.getAbstractFileByPath(name));
      }, name);
      await p.waitForTimeout(1000);
      console.log("loaded", (await p.locator("body").innerText()).slice(-350));
      await p.screenshot({ path: path.resolve(".test/screen.png") });
      await p.locator(".folio-stage iframe").waitFor({ timeout: 3000 });
      await require("./flow.cjs")(p, dir, name, assert);
    } finally {
      assert.deepEqual(outgoing, [], "Unexpected HTTP(S) from the test page");
    }
  } finally {
    if (app) {
      for (const p of app.contexts()[0].pages()) await p.close().catch(() => {});
      await app.close();
    }
    if (peer && proc.exitCode === null && proc.signalCode === null)
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 3000);
        proc.once("exit", () => {
          clearTimeout(timer);
          resolve();
        });
      });
    proc.kill();
    if ((peer || dictionary || backup) && proc.exitCode === null && proc.signalCode === null)
      await new Promise((resolve) => proc.once("exit", resolve));
  }
};
(async () => {
  fs.mkdirSync(profile, { recursive: true });
  if (process.env.FOLIO_OBSIDIAN_ASAR) {
    const asar = process.env.FOLIO_OBSIDIAN_ASAR;
    fs.copyFileSync(asar, path.join(profile, path.basename(asar)));
  }
  fs.mkdirSync(plug, { recursive: true });
  for (const f of ["main.js", "manifest.json", "styles.css"])
    fs.copyFileSync(f, path.join(plug, f));
  json(path.join(profile, "obsidian.json"), {
    vaults: { ab1234567890abcd: { path: dir, ts: Date.now(), open: true } },
    updateDisabled: true,
  });
  json(path.join(plugins, "community-plugins.json"), ["folio-reader"]);
  json(path.join(plugins, "app.json"), {
    showUnsupportedFiles: true,
    showInlineTitle: !bilingual,
  });
  if (backup) {
    await require("./recovery.cjs").run({ dir, root, launch, plug, assert });
    return;
  }
  if (backlinks) {
    const fixture = path.resolve("tests", "fixtures", "1.3.0");
    for (const f of [name, "随笔.md"])
      fs.copyFileSync(path.join(fixture, f), path.join(dir, f));
  } else if (notes) {
    const fixture = path.resolve("tests", "fixtures", "1.3.0");
    fs.copyFileSync(path.join(fixture, name), path.join(dir, "已移动.epub"));
    fs.copyFileSync(path.join(fixture, "data.json"), path.join(plug, "data.json"));
    for (const f of ["随笔.md", "另一篇.md"])
      fs.copyFileSync(path.join(fixture, f), path.join(dir, f));
    fs.mkdirSync(path.join(dir, "书架"));
    for (const lang of ["zh", "en", "mixed"])
      fs.writeFileSync(
        path.join(dir, "书架", lang + ".epub"),
        await sample(lang, lang === "en"),
      );
    fs.writeFileSync(path.join(dir, "手记.md"), "# 手记\n");
    fs.writeFileSync(path.join(dir, "备选.md"), "# 备选\n");
  } else if (restart) {
    fs.copyFileSync(path.resolve(".test", name), path.join(dir, "已移动.epub"));
    fs.copyFileSync(path.resolve(".test", "data.json"), path.join(plug, "data.json"));
  } else if (restore) {
    for (const f of [name, "随笔.md"])
      fs.copyFileSync(path.resolve(".test", f), path.join(dir, f));
  } else {
    fs.writeFileSync(
      path.join(dir, name),
      await sample(
        footnotes ? "footnotes" : practice || sync ? "tools" : "zh",
        false,
        spread || progress,
      ),
    );
    fs.writeFileSync(path.join(dir, "随笔.md"), "# 随笔\n\n");
  }
  if (!notes) fs.writeFileSync(path.join(dir, "另一篇.md"), "# 另一篇\n\n");
  console.log(root);
  await launch();
  if (dictionary) await launch(true);
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
