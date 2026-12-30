import test from "node:test";
import assert from "node:assert/strict";
import { mergeMarks, planMerges, applyMerges, pairDigest } from "../src/merge.ts";
import { quote, extracts, checksum, loadLibrary, defaults } from "../src/core.ts";
import { excerptPath, planDeletion } from "../src/deletion.ts";

const text = "ABCDEF ABCDEF 🌕 中文* & <>__def";
const mark = (a, b, id, props = {}) => ({
  book: "a".repeat(64),
  path: "书名.epub",
  title: "书",
  chapter: "第 1 章",
  cfi: "epubcfi(/6/2!/4/2,/1:" + a + ",/1:" + b + ")",
  offset: a,
  check: checksum(text.slice(a, b)),
  text: text.slice(a, b).trim(),
  color: "mint",
  id,
  ...props,
});
const ranges = {
  resolve(loc) {
    const m = /^epubcfi\(\/6\/2!\/4\/2,\/1:(\d+),\/1:(\d+)\)$/.exec(loc.cfi);
    if (!m || loc.book !== "a".repeat(64)) return;
    const clip = mark(+m[1], +m[2]);
    if (clip.check !== loc.check) return;
    return { clip, start: +m[1], end: +m[2] };
  },
  union: (a, b) => mark(a.start, b.end),
};
const q = (m) => quote(m, m.id);
const opts = { referenced: () => false };
function plan(note, incoming, other = {}) {
  const p = planMerges(note, extracts(note), ranges, { ...opts, incoming, ...other });
  return { ...p, next: applyMerges(note, p.changes) };
}
test("upgrades default on without forcing the toggle back on", () => {
  const { merge, ...old } = defaults();
  assert.equal(merge, true);
  assert.ok(loadLibrary(old).merge);
  assert.equal(loadLibrary({ ...old, merge: false }).merge, false);
});
const short = mark(1, 4, "short"),
  whole = mark(0, 6, "new");
test("same range and nested selections keep complete original unchanged", () => {
  for (const c of [short, whole]) assert.equal(plan(q(whole), c).covered, true);
  assert.equal(plan(q(whole), short).next, q(whole));
});
test("expansion keeps the existing ID, updates the range and converts only this legacy URL", () => {
  const old = q(short).replace("&epub=", "&path=");
  const expected = q({ ...whole, id: short.id });
  const p = plan(old, whole);
  assert.equal(p.next, expected);
  assert.equal(p.changes[0].kind, "包含");
  assert.deepEqual(plan(expected, short).changes, []);
});
test("reverse partial intersection, real position sort and complete union", () => {
  const old = [q(mark(7, 13, "other")), q(mark(3, 6, "later"))].join("\n\n");
  const p = plan(old, mark(0, 4, "first"));
  assert.equal(p.next, q(mark(0, 6, "later")) + "\n\n" + q(mark(7, 13, "other")));
  assert.equal(p.changes[0].kind, "重叠");
});
test("union of multiple ranges follows overlaps transitively", () => {
  const note = [q(mark(0, 2, "a")), q(mark(2, 4, "b")), q(mark(3, 6, "c"))].join("\n\n");
  assert.equal(plan(note, mark(1, 3, "bridge")).next, q(mark(0, 6, "a")));
});
test("no merging adjacent, separated or repeated text at a different location by default", () => {
  const a = mark(0, 3, "a"),
    b = mark(3, 6, "b");
  for (const c of [
    b,
    mark(5, 6, "c"),
    mark(7, 10, "a2"),
    { ...a, book: "b".repeat(64) },
    { ...a, cfi: a.cfi.replace("/6/2!", "/6/4!") },
  ]) {
    const p = plan(q(a), c);
    assert.ok(!p.covered && !p.changes.length);
  }
  const note = q(a) + "\n\n" + q(b);
  assert.equal(plan(note, undefined, { adjacent: true }).next, q(mark(0, 6, "a")));
});
test("same color collapses; other colors and outstanding note writes stay independent", () => {
  const a = mark(0, 3, "yellow"),
    b = mark(3, 6, "red", { color: "rose" }),
    pend = mark(0, 5, "busy", { pending: "new.md" });
  const newer = mark(1, 5, "new");
  const p = mergeMarks([a, b, pend, newer], newer, ranges);
  assert.deepEqual(p.before, [a]);
  assert.equal(p.after.cfi, mark(0, 5).cfi);
  assert.equal(p.after.id, "yellow");
  assert.equal(mergeMarks([b, newer], newer, ranges), undefined);
});
test("skip edited source, comments and conflicting independent references", () => {
  const manual = q(short).replace("BCD", "my edit");
  assert.match(plan(manual, whole).skipped[0], /编辑/);
  const b = q(mark(3, 6, "other"));
  const note = q(short) + "\n\n" + b;
  assert.equal(
    plan(note, whole, { referenced: (id) => id === "other" }).next,
    q(mark(0, 6, "other")),
  );
  assert.match(plan(note, whole, { referenced: () => true }).skipped[0], /引用/);
  const commented = q(short) + "\n\nMy comment\n\n" + b;
  assert.equal(plan(commented, whole).next, commented);
  assert.equal(plan(commented, whole).skipped.length, 1);
});
test("preview dedupes only confirmed runs, keeps headings, comments, Markdown and CRLF", () => {
  const one = q(short),
    two = q({ ...short, id: "other" });
  const prefix = "---\r\na: b\r\n---\r\n~~~\r\n" + one + "\r\n~~~\r\n## 第 1 章\r\n\r\n";
  const note = prefix + one + "\r\n\r\n" + two + "\r\n\r\nMy comment\r\n";
  const p = plan(note);
  assert.equal(p.changes[0].kind, "重复");
  assert.equal(p.next, prefix + one + "\r\n\r\nMy comment\r\n");
  assert.equal(plan(p.next).changes.length, 0);
  assert.equal(plan(one + "\n\n" + one).changes.length, 0);
});
test("never merge manually inserted quotes automatically", () => {
  for (const note of [quote(short), quote(short, undefined, "manual")]) {
    assert.equal(plan(note, whole).changes.length, 0);
  }
});
test("preserve custom translation byte-for-byte and request a review, replace only verified generated translation", () => {
  const old = quote(short, short.id, "old");
  const edited = old.replace("> old", "> **hand edited**\n> new");
  const policy = { translations: { short: pairDigest(old) }, retranslate: () => true };
  const p = plan(edited, whole, policy);
  assert.ok(p.changes[0].reviewTranslation);
  assert.ok(!p.changes[0].translate);
  assert.ok(p.next.includes("> **hand edited**\n> new ^folio-short"));
  assert.equal(plan(old, whole, policy).next, q({ ...whole, id: "short" }));
  assert.ok(plan(old, whole, policy).changes[0].translate);
  assert.ok(plan(old, whole).next.includes("> old"));
  assert.ok(plan(edited + "\n\n" + quote(whole, "two", "two"), undefined).skipped.length);
});
test("broken links, missing edition, ambiguous IDs and manual notes cannot be discarded", () => {
  const base = q(short);
  for (const note of [
    base.replace("v=1", "v=99"),
    base + "\n> personal",
    base.replace(short.check, "f"),
    base + "\n\n" + base,
  ]) {
    assert.equal(plan(note, whole).next, note);
  }
});
test("preview can consolidate literal copies without discarding ambiguous edits", () => {
  const note = q(short) + "\n\n" + q(short);
  const preview = (s) =>
    applyMerges(s, planMerges(s, extracts(s, false, true), ranges, opts).changes);
  assert.equal(preview(note), q(short));
  const changed = note.replace("BCD", "My comment");
  assert.equal(preview(changed), changed);
  for (const eol of ["\n", "\r\n"]) {
    const pair = (id, t) => quote(short, id, t).replace(/\n/g, eol);
    assert.equal(preview(pair("a", "same") + eol + eol + pair("b", "same")), pair("a", "same"));
    const two = pair("a", "翻译一") + eol + eol + pair("b", "翻译二");
    assert.equal(preview(two), two);
  }
});
test("sorted merged output leaves unrelated books and legacy URLs as found", () => {
  const foreign = q({ ...whole, id: "other", book: "b".repeat(64) }).replace(
    "&epub=",
    "&path=",
  );
  const p = plan(q(short) + "\n\n" + foreign, whole);
  assert.ok(p.next.endsWith("\n\n" + foreign));
});

function remove(note, target, marks = [target], opts = {}) {
  const book = { note: "摘录.md", marks };
  return planDeletion(
    note,
    book,
    target,
    ranges,
    opts.referenced ?? (() => false),
    opts.translations,
  );
}
test("synchronized delete defaults on for new and existing installations, respects opt-out", () => {
  const { syncDelete, ...old } = defaults();
  assert.equal(syncDelete, true);
  assert.equal(loadLibrary(old).syncDelete, true);
  assert.equal(loadLibrary({ ...old, syncDelete: false }).syncDelete, false);
});
test("remove only the exact automatic block, preserve manual copies and opposite positions", () => {
  const second = mark(7, 13, "second");
  for (const nl of ["\n", "\r\n"]) {
    const heading = "## 第 1 章" + nl + nl;
    const prose = "# 笔记" + nl + nl;
    const tail = [quote(whole), q(second), "保留评论"].join(nl + nl);
    const note = prose + heading + q(whole) + nl + nl + tail;
    assert.equal(remove(note, whole).next, prose + heading + tail);
    assert.equal(remove(prose + heading + q(whole) + nl, whole).next, prose);
    assert.equal(
      remove(heading + q(whole) + nl + nl + "## 后文" + nl, whole).next,
      "## 后文" + nl,
    );
    assert.equal(
      remove(heading + q(whole) + nl + nl + "评论" + nl, whole).next,
      heading + "评论" + nl,
    );
  }
});
test("manual quotes, edited blocks, referenced IDs, duplicate IDs and pending writes stay untouched", () => {
  for (const note of [
    quote(whole),
    quote(whole, "manual-" + whole.id, "手写"),
    q({ ...whole, book: "c".repeat(64) }),
    q(whole).replace("ABC", "ABC*"),
    q(whole).replace("epub=", "epub=EDIT"),
    q(whole) + "\n> 个人评论",
    q(whole) + "\n\n" + q(whole),
    q(whole) + "\n\n^folio-new",
    "~~~\n" + q(whole) + "\n~~~",
    q({ ...whole, id: "other" }),
    q({ ...whole, chapter: "手改" }),
  ])
    assert.equal(remove(note, whole).next, undefined, note);
  assert.match(
    remove(q(whole), whole, [whole], { referenced: (id) => id === whole.id }).message,
    /引用/,
  );
  assert.equal(remove(q(whole), { ...whole, pending: "notes.md" }).next, undefined);
  assert.equal(remove(q(whole), { ...whole, excerpt: null }).next, undefined);
});
test("only unchanged bilingual automatic pairs can be removed", () => {
  const note = quote(whole, whole.id, "译文\n下一行");
  const translations = { [whole.id]: pairDigest(note) };
  assert.equal(remove(note, whole).next, undefined);
  assert.equal(remove(note, whole, [whole], { translations }).next, "");
  assert.equal(
    remove(note.replace("译文", "我的译文"), whole, [whole], { translations }).next,
    undefined,
  );
});
test("a rebound book only targets the actual file. Old marks use the bound note and exact ID", () => {
  const book = { note: "新.md" };
  assert.equal(
    excerptPath(book, { ...whole, excerpt: { path: "原.md", id: whole.id } }),
    "原.md",
  );
  assert.equal(excerptPath(book, whole), "新.md");
  assert.equal(excerptPath(book, { ...whole, excerpt: null }), undefined);
  const legacy = q(whole).replace("&epub=", "&path=").replace("[↩]", "[返回原文]");
  assert.equal(remove(legacy, whole).next, "");
  assert.equal(remove(legacy.replace("ABCDEF", "ABC"), whole).next, undefined);
});
test("shared quotes shrink to remaining content, retain the anchor and never keep stale automatic translations", () => {
  const link = { path: "摘录.md", id: whole.id };
  const nested = { ...short, excerpt: link };
  const remaining = remove(q(whole), whole, [whole, nested]);
  assert.equal(remaining.next, quote(short, whole.id));
  assert.equal(remaining.owners.get(nested), whole.id);
  assert.equal(remove(q(whole), nested, [whole, nested]).next, undefined);
  const pair = quote(whole, whole.id, "old");
  const opts = { translations: { [whole.id]: pairDigest(pair) } };
  assert.equal(remove(pair, whole, [whole, nested], opts).next, quote(short, whole.id));
  assert.equal(
    remove(pair.replace("old", "edited"), whole, [whole, nested], opts).next,
    undefined,
  );
  assert.equal(remove(q(whole), whole, [whole, { ...nested, excerpt: null }]).next, "");
  assert.equal(
    remove(q(whole), whole, [whole, { ...nested, excerpt: { path: "其他.md", id: whole.id } }])
      .next,
    "",
  );
});
test("removing a bridge splits the excerpt, preserves order and leaves both blocks deletable", () => {
  const left = mark(0, 2, "a"),
    mid = mark(1, 5, "b"),
    right = mark(4, 6, "c");
  const note = quote(whole, left.id);
  const edit = remove(note, mid, [left, mid, right]);
  const items = extracts(edit.next);
  assert.deepEqual(
    items.map((i) => i.loc.cfi),
    [left.cfi, right.cfi],
  );
  assert.equal(items[0].id, left.id);
  assert.notEqual(items[0].id, items[1].id);
  for (const [m, id] of edit.owners) m.excerpt = { path: "摘录.md", id };
  assert.equal(remove(edit.next, left, [left, right]).next, quote(right, right.excerpt.id));
  assert.equal(remove(edit.next, right, [left, right]).next.trim(), q(left));
  assert.equal(remove(note, left, [left, right]).next, undefined);
});
test("without merging, overlapping auto quotes can be removed individually", () => {
  const note = q(short) + "\n\n" + q(whole);
  assert.equal(remove(note, short, [short, whole]).next, q(whole));
  assert.equal(remove(note, whole, [short, whole]).next.trim(), q(short));
});
