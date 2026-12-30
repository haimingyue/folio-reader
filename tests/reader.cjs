const { chromium } = require("playwright"),
  { buildSync } = require("esbuild"),
  assert = require("node:assert/strict"),
  sample = require("./sample.cjs");
(async () => {
  const js = buildSync({
    stdin: {
      contents:
        'import {Book,chapterOf} from "./src/book"; import * as core from "./src/core"; import {wordContext} from "./src/selection"; window.lib={Book,chapterOf,wordContext,...core}',
      resolveDir: process.cwd(),
    },
    bundle: true,
    write: false,
    alias: { "@xmldom/xmldom": "./src/native.js" },
  }).outputFiles[0].text;
  const b = await chromium.launch({
    channel: process.env.FOLIO_CHROMIUM === "bundled" ? undefined : "chrome",
    headless: true,
  });
  try {
    const p = await b.newPage();
    let requests = [];
    await p.route("**/*", (r) => {
      requests.push(r.request().url());
      return r.fulfill({ body: "<html></html>", contentType: "text/html" });
    });
    await p.goto("https://test.invalid");
    await p.addScriptTag({ content: js });
    const context = await p.evaluate(() => {
      const p = document.createElement("p");
      document.body.append(p);
      p.innerHTML = "Private<br>They <i>record</i> a re<b>cord</b>.<br>Private";
      const r = document.createRange();
      const end = p.querySelector("b");
      r.setStart(end.previousSibling, 3);
      r.setEnd(end.firstChild, 4);
      const result = window.lib.wordContext(r, "record");
      p.remove();
      return result;
    });
    assert.deepEqual(context, { before: "They record a ", word: "record", after: "." });
    for (const lang of ["zh", "en"]) {
      const data = await sample(lang, lang === "en");
      let result = await p.evaluate(async (bytes) => {
        const lib = window.lib;
        const open = () =>
          lib.Book.open(Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0)).buffer, "book");
        const frame = document.createElement("iframe");
        frame.setAttribute("sandbox", "allow-same-origin");
        document.body.append(frame);
        const doc = frame.contentDocument;
        const book = await open();
        doc.body.replaceChildren(await book.chapter(0, doc));
        const safe = !doc.querySelector("script,style,[src^=http]") && !window.bad;
        await doc.images[0].decode();
        const img = doc.images[0].naturalWidth;
        let r = doc.createRange(),
          ps = doc.querySelectorAll("p");
        r.setStart(ps[1].firstChild, 2);
        r.setEnd(ps[2].lastChild, 3);
        const cross = book.selection(0, r);
        const positions = book.ranges(0, doc, "example.epub");
        const head=r.cloneRange();
        head.setEnd(ps[2].firstChild,3);
        const tail=r.cloneRange();
        tail.setStart(ps[2].firstChild,1);
        const left=positions.resolve(book.selection(0,head));
        const right=positions.resolve(book.selection(0,tail));
        const merged=positions.union(left,right);
        const unionCorrect=merged.cfi===cross.cfi && merged.check===cross.check &&
          merged.text===cross.text && merged.offset===cross.offset &&
          book.range(doc,merged,0).toString()===r.toString();
        doc.body.replaceChildren(await book.chapter(1, doc));
        const target = doc.querySelector("[data-anchor=second]");
        r.selectNodeContents(target);
        const clip = { ...book.selection(1, r), path: "文 库/甲 + (乙).epub" };
        const loc = lib.parseLink(Object.fromEntries(new URL(lib.link(clip)).searchParams));
        book.toc.find((t) => t.index === 1).anchor = "second";
        book.toc.unshift({ index: 1, anchor: "", label: "First section", path: book.spine[1] });
        const secondName = book.selection(1, r).chapter;
        const front = doc.createRange();
        front.selectNodeContents(doc.querySelector("p"));
        const splitCorrect =
          book.selection(1, front).chapter === "First section" && secondName === clip.chapter;
        const restored = await open();
        doc.body.replaceChildren(await restored.chapter(lib.chapterOf(loc.cfi), doc));
        doc.body.style.fontSize = "28px";
        const range = restored.range(doc, loc, 1);
        return {
          splitCorrect,
          unionCorrect,
          safe,
          img,
          correct: range.startContainer.parentElement.dataset.anchor,
          cfi: clip.cfi,
          nav: restored.toc.length,
          cross: cross.text.includes("two"),
          path: loc.path,
        };
      }, data.toString("base64"));
      console.log(result);
      assert.equal(result.correct, "second");
      assert.ok(result.unionCorrect,"Cross-paragraph range must preserve the exact CFI, checksum, offset and text");
      assert.equal(result.path, "文 库/甲 + (乙).epub");
      assert.ok(
        result.splitCorrect && result.safe && result.img && result.cross && result.nav === 2,
      );
    }
    const notes = await p.evaluate(async (bytes) => {
      const book = await lib.Book.open(
        Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0)).buffer, "notes",
      );
      const frame = document.createElement("iframe");
      frame.setAttribute("sandbox", "allow-same-origin");
      document.body.append(frame);
      const d = frame.contentDocument;
      d.body.replaceChildren(await book.chapter(0, d));
      const refs = Array.from(d.querySelectorAll("[data-note-ref]"));
      const texts = await Promise.all(refs.map((ref) => book.footnote(0, ref)));
      const r = d.createRange();
      r.setStart(d.querySelector("[data-anchor=first]").firstChild, 0);
      r.setEnd(d.querySelector("[data-anchor=last]").firstChild, 5);
      const clip = book.selection(0, r);
      const exact = r.toString() === book.range(d, clip, 0).toString();
      const hidden = d.querySelectorAll("aside[hidden]").length;
      d.body.replaceChildren(await book.chapter(1, d));
      const waves = d.querySelector("p").firstChild;
      r.setStart(waves, 0);
      r.setEnd(waves, 5);
      const sentence = lib.wordContext(r, "Waves");
      r.setEnd(waves.parentElement.lastChild, 1);
      const includingMarker = lib.wordContext(r, "Waves");
      const safe = !d.querySelector("[src^=http], [style*=url], [style*=position]");
      const orphan = !d.querySelector("[data-anchor=unused]").hidden;
      frame.remove();
      return { texts, hidden, exact, excerpt: clip.text, sentence, includingMarker, safe, orphan };
    }, (await sample("footnotes")).toString("base64"));
    assert.deepEqual(notes.texts, [
      "第一条注释，指早期的港口灯塔。", "第二条注释，指海图中的标记。",
      "An endnote in another chapter.", "A quiet evening.\nSecond line",
    ]);
    assert.equal(notes.hidden, 3);
    assert.ok(notes.exact && notes.safe && notes.orphan);
    assert.ok(notes.excerpt.includes("灯光") && !notes.excerpt.includes("注释"));
    assert.equal(notes.sentence.after.trim(), "broke against the rocks.");
    assert.equal(notes.includingMarker.after.trim(), "broke against the rocks.");
    console.log("FOOTNOTE MATCHING, CONTEXT, EXCERPT AND CFI OK");
    if (process.argv.includes("--published")) {
      const file = process.env.FOLIO_EPUB;
      if (!file || !file.toLowerCase().endsWith(".epub"))
        throw Error("Set FOLIO_EPUB to an authorized reflowable EPUB.");
      // Use memory only: no local book names, excerpts or screenshots in test artifacts.
      const checks = await p.evaluate(async (data) => {
        const lib = window.lib;
        const open = () =>
          lib.Book.open(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)).buffer, "book");
        const book = await open(),
          again = await open();
        const frame = document.createElement("iframe");
        frame.setAttribute("sandbox", "allow-same-origin");
        document.body.append(frame);
        const doc = frame.contentDocument;
        const hits = [];
        for (let i = 0; i < book.spine.length; i++) {
          doc.body.replaceChildren(await book.chapter(i, doc));
          if (
            doc.querySelector(
              "script,form,object,iframe,embed,link,[src^=http],[onclick],[onerror]",
            )
          )
            throw Error("Unexpected active content");
          // Published books also use divs, lists and inline wrappers for body text.
          const text = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
          let el;
          while (
            (el = text.nextNode()) &&
            (el.textContent.trim().length < 80 || el.parentElement.closest("[hidden],[data-note-ref]"))
          ) continue;
          if (!el) continue;
          const r = doc.createRange();
          r.setStart(el, 0);
          r.setEnd(el, Math.min(74, el.length));
          const clip = { ...book.selection(i, r), path: "sample.epub" };
          const note = lib.quote(clip);
          const item = lib.extracts(note)[0];
          if (!item || !note.includes(lib.link(clip))) throw Error("Missing excerpt");
          const loc = item.loc;
          const expected = r.toString();
          doc.body.replaceChildren(await again.chapter(i, doc));
          doc.body.style.fontSize = "27px";
          const restored = again.range(doc, loc, i);
          if (
            !expected.trim() ||
            restored.toString() !== expected ||
            !restored.getClientRects().length
          )
            throw Error("Published EPUB range mismatch");
          hits.push(i);
        }
        return { chapters: book.spine.length, matched: hits.length };
      }, require("node:fs").readFileSync(file).toString("base64"));
      assert.ok(checks.matched > 0);
      console.log("PUBLISHED EPUB OK", checks);
    }
    assert.equal(requests.length, 1);
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
