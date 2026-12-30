import test from "node:test";
import assert from "node:assert/strict";
import {
  decode,
  edit,
  encode,
  initial,
  join,
  observe,
  project,
  syncFolder,
  winners,
} from "../src/highlights.ts";

const book = "a".repeat(64),
  a = "1".repeat(32),
  b = "2".repeat(32),
  c = "3".repeat(32);
const path = "书架/同一本.epub";
const body = "abcdefghijklmnopqrstuvwxyz";
const mark = (start = 0, end = 3, color = "mint") => ({
  book,
  path,
  color,
  check: "cafe",
  offset: start,
  chapter: "Chapter",
  title: "Book",
  text: body.slice(start, end),
  id: "id-" + start + "-" + end,
  cfi: "epubcfi(/6/2!/4/2,/1:" + start + ",/1:" + end + ")",
});
const m = mark(),
  old = initial(book, [m]),
  empty = observe([]),
  view = observe([m]);
function change(device, entries, prev, marks, time = 1) {
  return edit(book, device, entries, prev, marks, time).entries;
}
const win = (entries) => winners(entries).get(m.cfi).value;
test("migration seeds are idempotent and exclude device actions, secrets and bindings", () => {
  const seed = initial(book, [
    { ...m, pending: "never", excerpt: { id: "private", path: "unshared" }, password: "x" },
  ]);
  const str = encode(book, a, seed);
  assert.doesNotMatch(str, /pending|private|unshared|password/);
  assert.deepEqual(join(old, decode(str, book, a), seed), old);
  assert.equal(
    edit(book, a, old, view, [{ ...m, path: "renamed.epub", pending: "" }]),
    undefined,
  );
});
test("separate offline edits to one edition converge after arbitrary delivery", async () => {
  const left = change(a, [], empty, [m]),
    right = change(b, [], empty, [mark(5, 9)]);
  assert.deepEqual(join(left, right), join(right, left, left));
  const result = await project(book, "moved.epub", join(right, left), []);
  assert.deepEqual(
    result.marks.map((x) => x.text),
    ["abc", "fghi"],
  );
  assert.ok(
    result.marks.every((x) => x.path === "moved.epub" && x.excerpt === null && !x.pending),
  );
});
test("concurrent exact ranges dedupe, conflicting colors use deterministic time and actor order", async () => {
  const left = change(a, [], empty, [m], 99),
    right = change(b, [], empty, [mark(0, 3, "sky")], 99);
  assert.equal(win(join(left, right)).color, "sky");
  assert.equal((await project(book, path, join(right, left), [])).marks.length, 1);
  const after = change(
    c,
    join(left, right),
    observe([mark(0, 3, "sky")]),
    [mark(0, 3, "rose")],
    10,
  );
  assert.equal(win(join(after, left, right)).color, "rose");
  assert.equal(join(after, left, right).length, 1);
});
test("delete beats a stale import, offline recoloring and future wall clocks, causal undo wins", () => {
  const red = change(a, old, view, [mark(0, 3, "rose")], 9999);
  const gone = change(b, old, view, [], 2);
  const merged = join(gone, red, old);
  assert.equal(win(merged), null);
  const undo = change(b, merged, empty, [m], 1);
  assert.deepEqual(join(old, red, gone, undo), undo);
  assert.equal(win(undo).color, "mint");
  assert.equal(win(join(gone, initial(book, [mark(0, 3, "honey")]))), null);
});
test("three-way merge is associative including concurrent deletion", () => {
  const x = change(a, old, view, [], 1);
  const y = change(b, old, view, [mark(0, 3, "sky")], 9);
  const z = change(c, y, observe([mark(0, 3, "sky")]), [mark(0, 3, "rose")], 4);
  assert.deepEqual(join(join(x, y), z), join(x, join(y, z)));
  assert.deepEqual(join(z, x, y), join(y, x, z, x));
  assert.equal(win(join(z, x, y)), null);
});
const resolve = async () => ({
  resolve: (clip) => ({ clip, start: clip.offset, end: clip.offset + clip.text.length }),
  union: (left, right) => mark(left.start, right.end),
});
test("overlap projection leaves sources intact, deleting and restoring a union cannot revive its fragments", async () => {
  const pair = [mark(0, 8), mark(4, 12)],
    base = initial(book, pair);
  const { marks, groups } = await project(book, path, base, [], resolve);
  assert.deepEqual(
    marks.map((m) => m.text),
    ["abcdefghijkl"],
  );
  assert.equal(groups[0][1].length, 2);
  const removed = change(a, base, observe(marks, groups), []);
  assert.ok(removed.every((x) => x.value === null));
  const restored = change(a, removed, empty, marks);
  assert.equal((await project(book, path, join(restored, base), [], resolve)).marks.length, 1);
});
test("different colors, pending local jobs and unresolved ranges stay separate", async () => {
  const pending = { ...m, pending: "my.md" };
  const another = mark(2, 5, "sky"),
    both = initial(book, [m, another]);
  const first = await project(book, path, both, [pending], resolve);
  assert.equal(first.marks[0], pending);
  assert.equal(first.marks.length, 2);
  assert.equal((await project(book, path, both, [], resolve)).marks.length, 2);
  const overlap = initial(book, [m, mark(2, 5)]);
  assert.equal(
    (
      await project(book, path, overlap, [], async () => {
        throw Error("no book");
      })
    ).marks.length,
    2,
  );
});
test("reject invalid peer, format, paths, edition, clock and marker fields", () => {
  const str = encode(book, a, old);
  for (const bad of [
    "{",
    "null",
    str.replace("v1", "v2"),
    str.replace("mint", "blue"),
    str.replace("同一本.epub", "../x.epub"),
    str.replace("epubcfi", "file"),
    str.replace('"clock":{}', '"clock":{"bad":99}'),
  ])
    assert.throws(() => decode(bad, book, a));
  assert.throws(() => decode(str, book, b));
  assert.throws(() => decode(str, "b".repeat(64), a));
  assert.throws(() => initial(book, [{ ...m, book: "c".repeat(64) }]));
});
test("deleting a longer mark offline cannot erase an unseen addition on another device", async () => {
  const short = mark(2, 5),
    long = mark(0, 8);
  const unseen = change(a, [], empty, [short]);
  const deletion = change(b, initial(book, [long]), observe([long]), []);
  const result = await project(book, path, join(unseen, deletion), [], resolve);
  assert.deepEqual(
    result.marks.map((m) => m.cfi),
    [short.cfi],
  );
});
test("only ordinary vault-relative sync folders can be selected", () => {
  for (const name of [
    "",
    "..",
    "../abc",
    "C:/path",
    "/root",
    "a/../b",
    "a/.data",
    ".obsidian",
    "a//b",
    "x/nul.txt",
    "a*",
    "x\u0000y",
  ])
    assert.throws(() => syncFolder(name));
  assert.equal(syncFolder("  笔记\\阅读资料/ "), "笔记/阅读资料");
});
