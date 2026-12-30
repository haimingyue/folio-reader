import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  appendOnce,
  addTranslation,
  extracts,
  sortExcerpts,
  defaultPath,
  noteTarget,
  matchesNote,
  loadLibrary,
  insertExcerpt,
  quote,
  fingerprint,
  link,
  portableLink,
  repairExcerptLinks,
  parseLink,
  resolvePath,
  moved,
  localPath,
  defaults,
  safeName,
} from "../src/core.ts";
test("1.3.0 settings, progress, binding, colors and links remain readable", async () => {
  const fixture = (name) =>
    readFileSync(new URL("./fixtures/1.3.0/" + encodeURIComponent(name), import.meta.url));
  const original = JSON.parse(fixture("data.json"));
  const data = loadLibrary(structuredClone(original));
  assert.deepEqual(data, { ...original, merge: true, syncDelete: true });
  const hash = await fingerprint(Uint8Array.from(fixture("窗边 + (测试) #1.epub")).buffer);
  const b = data.books[hash];
  assert.equal(b.note, "另一篇.md");
  assert.deepEqual(b.position, { index: 1, ratio: 0.4 });
  assert.deepEqual(
    b.marks.map((m) => m.color),
    ["honey", "sky", "rose"],
  );
  const previous = extracts(fixture("随笔.md").toString());
  const bound = extracts(fixture(b.note).toString());
  assert.equal(previous.length, 1);
  assert.equal(bound.length, 2);
  for (const { loc } of [...previous, ...bound]) {
    assert.equal(loc.book, hash);
    assert.equal(loc.cfi, b.marks[2].cfi);
    assert.equal(loc.check, b.marks[2].check);
    assert.equal(loc.offset, b.marks[2].offset);
  }
  assert.equal(previous[0].loc.path, "窗边 + (测试) #1.epub");
  assert.equal(bound[0].loc.path, b.path);
});
const sample = {
  book: "e".repeat(64),
  path: "Books/书 + %26 (一) #1.epub",
  check: "1a4e",
  cfi: "epubcfi(/6/4!/4/20,/1:0,/1:7)",
  id: "abc",
  text: "one\ntwo [[bad]] ![bad](https://invalid/) <i>",
  chapter: "章节",
  title: "书",
  color: "sky",
};
test("lossless locator without plugin data", () => {
  const url = new URL(link(sample));
  assert.equal(url.searchParams.has("path"), false);
  assert.equal(url.searchParams.get("epub"), sample.path);
  assert.deepEqual(parseLink(Object.fromEntries(url.searchParams)), {
    book: sample.book,
    path: sample.path,
    cfi: sample.cfi,
    check: sample.check,
  });
  assert.ok(!link(sample).includes("("));
});
test("old macOS backlinks and portable URLs resolve to the same vault-relative EPUB", () => {
  const clip = {
    ...sample,
    path: "weave/书籍 (卷一) + #1 50% &path=xx.epub",
    cfi: "epubcfi(/6/12!/4/24,/1:5,/1:18)",
    chapter: "序言 &path=甲",
    offset: 1460,
  };
  const current = link(clip);
  const old = current.replace("&epub=", "&path=");
  const args = (url) => Object.fromEntries(new URL(url).searchParams);
  assert.ok(!current.includes("&path="));
  assert.equal(portableLink(old), current);
  assert.deepEqual(parseLink(args(old)), parseLink(args(current)));
  assert.equal(parseLink(args(current)).path, clip.path);
  assert.equal(portableLink(current), current);
  assert.throws(() => parseLink({ ...args(old), epub: "other.epub" }));
  assert.throws(() => parseLink({ ...args(current), epub: "../other.epub" }));
  for (const bad of [
    old + "&path=bad",
    old + "&epub=bad",
    old.replace("v=1", "v=8"),
    old.replace("weave", ".."),
    old.replace("folio-reader?", "open?"),
  ])
    assert.equal(portableLink(bad), bad);
});
test("one-note repair touches only parsed legacy URLs and keeps bilingual content verbatim", () => {
  const toOld = (s) => s.replace("&epub=", "&path=");
  const pair = quote(sample, sample.id, "第一段\n第二段 &path=正文").replace(
    "[↩]",
    "[返回原文]",
  );
  const single = quote({ ...sample, text: "unchanged &epub=data" });
  const invalid = toOld(single).replace("check=1a4e", "check=wrong");
  const other = [
    "---",
    toOld(single),
    "---",
    "~~~",
    toOld(single),
    "~~~",
    "personal &path=note",
    invalid,
    single,
  ].join("\n\n");
  const note = (a, b) => [other, a, "手写感想", b].join("\n\n").replaceAll("\n", "\r\n");
  const fixed = repairExcerptLinks(note(toOld(pair), toOld(single)));
  assert.equal(fixed.count, 2);
  assert.equal(fixed.text, note(pair, single));
  assert.deepEqual(repairExcerptLinks(fixed.text), { text: fixed.text, count: 0 });
  const duplicate = [toOld(pair), toOld(pair)].join("\n\n");
  assert.deepEqual(repairExcerptLinks(duplicate), { text: duplicate, count: 0 });
});
test("legacy links still support duplicate checks and translation without overwriting edits", () => {
  const single = quote(sample, sample.id).replace("&epub=", "&path=");
  const note = "## 章节\n\n" + single;
  assert.equal(appendOnce(note, sample), note);
  const paired = insertExcerpt(note, sample, sample.id, undefined, "译文");
  assert.equal(extracts(paired).length, 1);
  assert.ok(extracts(paired)[0].bilingual);
  assert.throws(() =>
    insertExcerpt(note.replace("one", "edit"), sample, sample.id, undefined, "译文"),
  );
  assert.throws(() => insertExcerpt(note + "\n> 手写", sample, sample.id, undefined, "译文"));
});
test("manual bindings and failed writes stay pinned when the default folder changes", () => {
  const book = { path: sample.path, marks: [], note: "计划.md" };
  const captured = noteTarget(book, "原文件夹");
  assert.equal(captured.automatic, false);
  book.note = "其他笔记.md";
  assert.equal(noteTarget(book, "新文件夹", captured.path).path, "计划.md");
  assert.equal(noteTarget(book, "新文件夹", "").automatic, true);
  assert.equal(noteTarget({ ...book, automaticFolder: "" }, "").automatic, true);
  assert.equal(
    noteTarget({ ...book, automaticFolder: "" }, "", captured.path).automatic,
    false,
  );
});
test("a matching filename, quoted code or another book cannot establish ownership", () => {
  assert.equal(matchesNote("# 书 - 摘录\n", sample.book), false);
  assert.equal(matchesNote("~~~\n" + quote(sample) + "\n~~~", sample.book), false);
  assert.equal(matchesNote(quote(sample), "a".repeat(64)), false);
  assert.equal(matchesNote(quote(sample), sample.book), true);
});
test("reject truncated, foreign or malformed locators", () => {
  for (const x of [
    { v: "2" },
    { book: "no" },
    { path: "../attacker.epub" },
    { path: "D:/off.epub" },
    { cfi: sample.cfi.slice(0, -2) },
    { path: "test.md" },
  ])
    assert.throws(() => parseLink({ ...sample, v: "1", ...x }));
});
test("quote every line, neutralize active markup", () => {
  const out = quote(sample);
  assert.ok(out.split("\n").every((l) => l.startsWith(">")));
  assert.ok(!out.includes("[[bad]]") && !out.includes("![") && !out.includes("<i>"));
});
test("auto append keeps original notes and skips retries", () => {
  const initial = "original\n# 个人想法";
  const once = appendOnce(initial, sample);
  assert.ok(once.startsWith(initial));
  assert.equal(appendOnce(once, sample), once);
  assert.equal(appendOnce(once, { ...sample, id: "def" }), once);
  assert.equal(defaults().auto, true);
});
test("new and legacy reading preferences support adaptive layout and manual overrides", () => {
  const { adaptive, ...old } = defaults();
  assert.ok(adaptive);
  assert.equal(loadLibrary(old).adaptive, true);
  assert.equal(loadLibrary({ ...old, pages: true }).adaptive, false);
  const manual = { ...old, adaptive: false, pages: false, night: true };
  assert.deepEqual(loadLibrary(manual), manual);
});
test("same folder with book title, nested override, root and upgrades", () => {
  assert.equal(
    defaultPath("A/B/book (1).epub", "Ultralearning"),
    "A/B/Ultralearning - 摘录.md",
  );
  assert.equal(defaultPath("book.epub", ""), "book - 摘录.md");
  assert.equal(defaultPath("A/book.epub", "书", "笔记/读书"), "笔记/读书/书 - 摘录.md");
  assert.throws(() => defaultPath("a.epub", "书", "../outside"));
  const old = loadLibrary({ ...defaults(), version: 1, auto: false, folder: "阅读笔记" });
  assert.equal(old.auto, true);
  assert.equal(old.folder, "");
  assert.equal(loadLibrary({ ...old, auto: false }).auto, false);
  assert.equal(loadLibrary({ ...old, version: 1, folder: "书摘" }).folder, "书摘");
});
const earlier = {
  ...sample,
  id: "early",
  text: "Earlier",
  cfi: "epubcfi(/6/4!/4/2/2,/1:0,/1:7)",
};
const later = {
  ...sample,
  chapter: "下一章",
  id: "last",
  text: "Later",
  cfi: "epubcfi(/6/12!/4/2,/1:0,/1:5)",
};
function legacy(c, chapter = c.chapter, id = "") {
  return (
    quote(c).split(" [↩](")[0] +
    "\n>\n> 书 · " +
    chapter +
    " · [返回原文](" +
    link(c) +
    ")" +
    id
  );
}
test("legacy quotes without ^folio, numeric chapter and paragraph order", () => {
  const note = [legacy(later), legacy(sample), legacy(earlier)].join("\n\n");
  const ordered = ["## 章节", quote(earlier), quote(sample), "## 下一章", quote(later)].join(
    "\n\n",
  );
  assert.equal(sortExcerpts(note), ordered);
  assert.equal(sortExcerpts(ordered), ordered);
  assert.equal(sortExcerpts(note.replaceAll("\n", "\r\n")), ordered.replaceAll("\n", "\r\n"));
  assert.equal(extracts(ordered).length, 3);
});
test("text links from 1.2.2 become inline icons without changing URLs, text or references", () => {
  const c = { ...sample, text: "返回原文 · ↩ [返回原文] (quote)", section: "4-1", offset: 4 };
  const icon = quote(c, c.id);
  const old = icon.replace(" [↩](", " [返回原文](");
  const note = "## 章节\n\n" + old;
  const sorted = sortExcerpts(note);
  assert.equal(sorted, "## 章节\n\n" + icon);
  assert.deepEqual(extracts(note)[0].loc, extracts(sorted)[0].loc);
  assert.equal(appendOnce(note, c), sorted);
  assert.equal(sortExcerpts(sorted), sorted);
  for (const x of [
    old.replace("[返回原文](", "[我的标签]("),
    old.replace("v=1", "v=3"),
    "~~~\n" + old + "\n~~~",
  ])
    assert.equal(sortExcerpts(x), x);
});
test("only the backlink is displayed even in a standalone copied quote", () => {
  const c = { ...sample, chapter: "一 · 例 (A) + 50% & ?#[]", offset: 7, section: "4-1" };
  const footer = quote(c).split("\n").at(-1);
  assert.match(footer, /^> two .*&lt;i&gt; \[↩\]\(obsidian:\/\/folio-reader\?[^()\s]+\)$/);
  const params = new URL(footer.slice(footer.lastIndexOf("(") + 1, -1)).searchParams;
  assert.equal(params.get("chapter"), c.chapter);
  assert.deepEqual(parseLink(Object.fromEntries(params)), extracts(legacy(c))[0].loc);
  assert.equal(sortExcerpts(quote(c)), insertExcerpt("", c).trimEnd());
});
test("old and new footers merge without losing escapes, block references or original URLs", () => {
  const c = { ...sample, chapter: "A · <B> & *C* [D] &lt;" };
  const heading = "A · &lt;B&gt; &amp; \\*C\\* \\[D\\] &amp;lt;";
  const old = "## " + heading + "\n\n" + legacy(c, heading, " ^folio-abc");
  const expected = "## " + heading + "\n\n" + quote(c, "abc");
  assert.equal(sortExcerpts(old), expected);
  assert.equal(appendOnce(old, c), expected);
  assert.ok(expected.includes(link(c) + "&chapter="));
  assert.equal(sortExcerpts(expected), expected);
  const added = appendOnce(old, { ...earlier, chapter: c.chapter });
  assert.equal(added.match(/^## /gm).length, 1);
  assert.equal(added.match(/^> .+ \[↩\]/gm).length, 2);
  assert.ok(added.indexOf("^folio-early") < added.indexOf("^folio-abc"));
});
test("1.2.1 migration joins only the standalone footer and preserves CRLF, URL, ID and prior paragraphs", () => {
  const c = { ...sample, text: "段一。\n\n段二 · 章 ·" };
  const original =
    "## 章节\r\n\r\n> 段一。\r\n>\r\n> 段二 · 章 ·\r\n>\r\n> [返回原文](" +
    link(c) +
    "&chapter=%E7%AB%A0%E8%8A%82) ^folio-abc\r\n";
  const expected = original.replace("\r\n>\r\n> [返回原文]", " [↩]");
  assert.equal(sortExcerpts(original), expected);
  assert.equal(sortExcerpts(expected), expected);
  assert.equal(appendOnce(original, c), expected);
  assert.ok(quote(c).startsWith("> 段一。\n> \n> 段二 · 章 · [↩]("));
});
test("inline links remain sortable beside older separate links and leave personal notes intact", () => {
  const separate = quote(later).replace(" [↩]", "\n>\n> [返回原文]");
  const intro = "个人想法\n\n";
  const mixed = intro + [separate, quote(sample), legacy(earlier)].join("\n\n");
  const result = sortExcerpts(mixed);
  assert.equal(
    result,
    intro + ["## 章节", quote(earlier), quote(sample), "## 下一章", quote(later)].join("\n\n"),
  );
  assert.equal(sortExcerpts(result), result);
  const edited = "> 个人批注 " + separate.split("> ").at(-1) + " 请核对";
  assert.equal(sortExcerpts(edited), edited);
});
test("migration skips code, malformed links, comments and unrelated books", () => {
  const old = legacy(sample);
  const prefix = [
    "~~~",
    old,
    "~~~",
    old.replace("v=1", "v=9"),
    "个人笔记",
    legacy({ ...sample, book: "a".repeat(64) }),
    "",
  ].join("\n\n");
  assert.equal(sortExcerpts(prefix + old, sample.book), prefix + "## 章节\n\n" + quote(sample));
});
test("manual and automatic entries share a list, order by character and spine", () => {
  const first = { ...sample, cfi: "epubcfi(/6/4!/4/20,/1:2,/1:5)", id: "first" };
  const next = { ...sample, cfi: "epubcfi(/6/4!/4/20,/1:12,/1:15)", id: "next" };
  let note = appendOnce("# 原来的想法", later);
  note = appendOnce(note, next);
  note = insertExcerpt(note, first, undefined, note.length);
  assert.deepEqual(
    extracts(note).map((x) => x.loc.cfi),
    [first, next, later].map((x) => x.cfi),
  );
  assert.ok(note.startsWith("# 原来的想法"));
  assert.equal(appendOnce(note, next), note);
});
test("preserve prose, fenced examples and other books", () => {
  const other = quote({ ...sample, book: "a".repeat(64) });
  const mixed = [quote(later), quote(earlier)].join("\n\n");
  const prefix = "~~~\n" + mixed + "\n~~~\n\n" + other + "\n\n自己的评论\n\n";
  const note = prefix + mixed + "\n\n我的备注";
  const expected =
    prefix.replace(other, "## 章节\n\n" + other) +
    "## 章节\n\n" +
    quote(earlier) +
    "\n\n## 下一章\n\n" +
    quote(later) +
    "\n\n我的备注";
  assert.equal(sortExcerpts(note), expected);
  assert.equal(sortExcerpts(expected), expected);
});
test("backfill earlier passages, reuse H2, keep source links and block IDs", () => {
  let s = appendOnce("", later);
  s = appendOnce(s, sample);
  s = appendOnce(s, earlier);
  assert.equal(
    s,
    [
      "## 章节",
      quote(earlier, earlier.id),
      quote(sample, sample.id),
      "## 下一章",
      quote(later, later.id),
    ].join("\n\n") + "\n",
  );
  assert.equal(sortExcerpts(s), s);
  assert.equal(appendOnce(s, sample), s);
  const inserted = insertExcerpt(
    s,
    { ...later, cfi: "epubcfi(/6/12!/4/2,/1:10,/1:15)" },
    undefined,
    1,
  );
  assert.equal((inserted.match(/^## /gm) || []).length, 2);
  assert.equal(extracts(inserted).length, 4);
  assert.equal(sortExcerpts(inserted), inserted);
});
test("reorder whole chapters and collapse duplicate headings without touching comments", () => {
  const a = "## 章节\n\n",
    b = "## 下一章\n\n";
  const source = b + quote(later) + "\n\n" + a + quote(sample) + "\n\n" + a + quote(earlier);
  const prefix = "---\ntags: book\n---\n\n# 书名\n\n## 自己的心得\n\n说明\n\n";
  const result = sortExcerpts(prefix + source);
  assert.equal(
    result,
    prefix + a + quote(earlier) + "\n\n" + quote(sample) + "\n\n" + b + quote(later),
  );
  assert.equal(sortExcerpts(result), result);
});
test("shared spine subsections, split chapter across spines and repeated names", () => {
  const intro = { ...earlier, title: "作品 · 卷一", chapter: "一 · 前言" };
  const second = { ...sample, chapter: "正文" };
  const continued = { ...later, chapter: "正文", section: "4" };
  const text = sortExcerpts([continued, second, intro].map((x) => quote(x)).join("\n\n"));
  assert.deepEqual(text.match(/^## .*$/gm), ["## 一 · 前言", "## 正文"]);
  assert.equal(sortExcerpts(text), text);
  const same = sortExcerpts(
    quote(sample) + "\n\n" + quote({ ...later, chapter: sample.chapter }),
  );
  assert.equal(same.match(/^## 章节$/gm).length, 2);
});
test("manual insert into a note with an existing chapter heading", () => {
  const before = "## 章节\n\n" + quote(sample);
  const merged = insertExcerpt(before, earlier, undefined, before.length);
  assert.equal(merged, "## 章节\n\n" + quote(earlier) + "\n\n" + quote(sample) + "\n");
  assert.equal(sortExcerpts(merged), merged);
});
test("manually opening an existing chapter at cursor zero preserves the title and reuses its H2", () => {
  const original = "# 手动绑定\n\n## 章节\n\n" + quote(sample);
  const next = insertExcerpt(original, earlier, undefined, 0);
  assert.equal(
    next,
    "# 手动绑定\n\n## 章节\n\n" + quote(earlier) + "\n\n" + quote(sample) + "\n",
  );
  assert.equal(insertExcerpt(next, later, undefined, 0).split("\n")[0], "# 手动绑定");
});
test("internal resources only", () => {
  assert.deepEqual(resolvePath("book/x/1.xhtml", "../2.xhtml#hello"), {
    path: "book/2.xhtml",
    anchor: "hello",
  });
  for (const l of [
    "https://example.com",
    "//invalid",
    "javascript:foo",
    "file:///bar",
    "data:abc",
  ])
    assert.equal(resolvePath("x", l), undefined);
  assert.ok(!localPath("..\\x"));
  assert.ok(!safeName("a:?*b").includes("?"));
});
test("moving a containing folder does not change its sibling", () => {
  assert.equal(moved("books/file.epub", "books", "new"), "new/file.epub");
  assert.equal(moved("books-old/file.epub", "books", "new"), "books-old/file.epub");
});
test("changed edition has a different identity", async () => {
  const hash = (s) => fingerprint(new TextEncoder().encode(s).buffer);
  assert.notEqual(await hash("text"), await hash("change"));
});

test("reverse inserts of repeated English, single quotes and legacy footers sort as intact pairs", () => {
  const same = { ...sample, text: earlier.text };
  const multi = { ...later, text: "One paragraph.\n\nAnd another." };
  const original =
    "## 下一章\n\n" +
    legacy(later, later.chapter, " ^folio-book") +
    "\n\n我的笔记：这段话让我想起另一本书。\n\n";
  const edited = "后来一处的译文\n\n第二段";
  for (const eol of ["\n", "\r\n"]) {
    const lines = (s) => s.replace(/\n/g, eol);
    let note = lines(original);
    note += lines(quote(multi, "p3", "跨段原文的译文。") + "\n");
    note = insertExcerpt(note, same, "p2", undefined, edited);
    note = insertExcerpt(note, earlier, "p1", undefined, "前一处的译文");
    const single = {
      ...same,
      id: "single",
      text: "中间的一条单语摘录",
      cfi: "epubcfi(/6/4!/4/6,/1:4,/1:8)",
    };
    note = appendOnce(note, single);
    const expected = lines(
      [
        "## 下一章",
        quote(later, "book"),
        "我的笔记：这段话让我想起另一本书。",
        "## 章节",
        quote(earlier, "p1", "前一处的译文"),
        quote(single, "single"),
        quote(same, "p2", edited),
        "## 下一章",
        quote(multi, "p3", "跨段原文的译文。"),
      ].join("\n\n") + "\n",
    );
    assert.equal(note, expected);
    assert.equal(sortExcerpts(sortExcerpts(note)), expected);
    assert.deepEqual(
      extracts(note).map((i) => i.id),
      ["book", "p1", "single", "p2", "p3"],
    );
    for (const item of extracts(note)) assert.equal(note.slice(item.start, item.end), item.raw);
    assert.equal((note.match(/\[↩\]/g) || []).length, 5);
    assert.equal(appendOnce(note, { ...same, id: "retry" }), note);
  }
});
test("directly sorting mixed reverse-order blocks preserves hand edits and complete old links", () => {
  const old = quote(sample, "old").replace("[↩]", "[返回原文]");
  const one = quote(earlier, "one", "未修改").replace("未修改", "手改 **译文**，保留 [[批注]]");
  const two = quote(later, "two", "另一个位置");
  const before = [two, old, one].join("\n\n");
  const once = sortExcerpts(before);
  assert.equal(once, ["## 章节", one, quote(sample, "old"), "## 下一章", two].join("\n\n"));
  assert.equal(sortExcerpts(once), once);
  assert.deepEqual(extracts(once)[0].loc, extracts(quote(earlier))[0].loc);
});
test("missing, colliding, ambiguous or edited boundaries never detach a source or consume a comment", () => {
  const intact = quote(sample, "pair", "一段中文");
  for (const broken of [
    intact.replace(" %%folio-tr:pair%%", ""),
    intact.replace(" ^folio-pair", ""),
    intact.replace("folio-tr:pair", "folio-tr:bad"),
    intact.replace("^folio-pair", "^folio-other"),
    intact.replace("\n>\n", "\n"),
    intact.replace("一段中文", ""),
    intact.replace("一段中文", "另一处 %%folio-tr:pair%%"),
    intact + "\n> 手写中文批注",
    quote(sample) + "\n>\n> 一段中文",
    intact + "\n" + quote(later),
    intact + "\n\n" + quote(earlier, "pair", "重复标识"),
  ]) {
    assert.deepEqual(extracts(broken), []);
    const mixed = ["## 下一章", quote(later), broken, "## 章节", quote(earlier)].join("\n\n");
    assert.equal(sortExcerpts(mixed), mixed);
    assert.throws(() => insertExcerpt(broken, sample, undefined, 0, "补译"));
  }
});
test("bilingual sort cannot jump over comments, other books, code fences or YAML", () => {
  const a = quote(earlier, "a", "甲"),
    b = quote(later, "b", "乙");
  const yaml = "---\n" + b + "\n---\n";
  for (const barrier of [
    "个人感想。",
    "> 中文手写评论",
    "~~~md\n" + a + "\n~~~",
    quote({ ...sample, book: "a".repeat(64) }, "x", "另一本书的译文"),
  ]) {
    const note = yaml + ["## 下一章", b, barrier, "## 章节", a].join("\n\n");
    assert.equal(sortExcerpts(note, sample.book), note);
  }
});
test("translation escapes active Markdown and spoofed IDs, handles multiple newline styles", () => {
  const translated =
    "中文 100% [[target]] ![image](file) <b> & **text**\r\n\r> 伪造引用\n" +
    "# 标题\n- 列表\n1. 序号\n%%folio-tr:fake%% ^folio-fake\n[↩](" +
    link(sample) +
    ")";
  const formatted = quote(earlier, undefined, translated);
  assert.equal(
    formatted.split("\n").every((l) => l.startsWith(">")),
    true,
  );
  assert.doesNotMatch(
    formatted,
    /\r|\[\[|!\[|<b>|> #|> - |^> 1\. |%%folio-tr:fake%%| \^folio-fake/m,
  );
  assert.equal(formatted.match(/\[↩\]/g).length, 1);
  const [item] = extracts(formatted);
  assert.ok(item.id && item.bilingual);
  assert.equal(item.raw, formatted);
  assert.equal(item.loc.check, earlier.check);
  assert.throws(() => quote(sample, "bad id", "译文"));
  assert.throws(() => quote(sample, "id", " \r\n"));
});
test("manual insertion completes only an intact unique source and never overwrites a translation", () => {
  const plain = appendOnce("# 书摘", earlier);
  const pair = insertExcerpt(plain, earlier, undefined, 0, "中文");
  assert.equal(
    pair,
    plain.replace(quote(earlier, earlier.id), quote(earlier, earlier.id, "中文")),
  );
  assert.equal(appendOnce(pair, earlier), pair);
  assert.throws(() => insertExcerpt(pair, earlier, undefined, 0, "覆盖"), /已有译文/);
  assert.throws(
    () => insertExcerpt(plain.replace("Earlier", "edited"), earlier, undefined, 0, "覆盖"),
    /已修改/,
  );
  assert.throws(
    () => insertExcerpt(plain + "\n\n" + quote(earlier), earlier, undefined, 0, "覆盖"),
    /多条/,
  );
  assert.throws(() => addTranslation(pair, extracts(pair)[0], "覆盖"), /已有译文/);
  const old = legacy(earlier, earlier.chapter, " ^folio-local").replace(/\n/g, "\r\n");
  assert.equal(
    addTranslation(old, extracts(old)[0], "离线译文"),
    "## 章节\r\n\r\n" + quote(earlier, "local", "离线译文").replace(/\n/g, "\r\n"),
  );
});
test("a zero or misplaced caret leaves front matter, title and other books' pairs intact", () => {
  const header = "---\nbook: x\n---\n\n# 笔记\n\n";
  const other = quote({ ...later, book: "a".repeat(64) }, "other", "另一本书的译文");
  const note = header + other;
  for (const pos of [0, 6, note.indexOf("另一本书") + 1]) {
    const inserted = insertExcerpt(note, earlier, "add", pos, "新增译文");
    assert.ok(inserted.startsWith(header));
    assert.ok(inserted.includes(other));
    assert.equal(extracts(inserted).length, 2);
  }
});
