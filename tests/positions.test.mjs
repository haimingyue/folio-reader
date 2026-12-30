import test from "node:test";
import assert from "node:assert/strict";
import {
  latestVisit,
  samePosition,
  readVisits,
  writeVisits,
  newerVisits,
  displayName,
} from "../src/positions.ts";
import { defaults, quote, legacySourceQuote } from "../src/core.ts";
import { review, restoreSelected } from "../src/recover.ts";
import { initial, observe, edit } from "../src/highlights.ts";

const a = "a".repeat(32),
  b = "b".repeat(32),
  c = "c".repeat(32);
const book = "2".repeat(64),
  other = "4".repeat(64);
const cfi = "epubcfi(/6/4!/4/2,/1:0,/1:7)";
const v = { index: 1, ratio: 0.4, time: 200, chapter: "Chapter 2", cfi, check: "cafe" };
const pos = (device, time, hash = book) => ({
  device,
  name: device,
  books: { [hash]: { ...v, time } },
});
const clip = {
  book,
  path: "A.epub",
  title: "Reading",
  chapter: v.chapter,
  cfi,
  offset: 0,
  check: v.check,
  text: "Silence",
};
const mark = { ...clip, id: "old", color: "mint" };
const q = quote(clip, "block");
const source = async (loc) =>
  loc.book === book
    ? {
        ranges: async (i) => ({
          resolve: (m) =>
            i === 1 && m.check === clip.check && m.cfi === cfi
              ? { start: 0, end: 7, clip }
              : undefined,
        }),
      }
    : undefined;
test("remote resume uses freshness per edition, never largest percentage, excludes self, stale and invalid chapters", () => {
  const files = [pos(a, 999), pos(b, 210), pos(c, 230), pos(b, 500, other)];
  files[2].books[book].ratio = 0.03;
  assert.equal(latestVisit(files, a, book, 2, 0).device, c);
  assert.equal(latestVisit(files, a, book, 2, 230), undefined);
  assert.equal(latestVisit(files, a, book, 1, 0), undefined);
  assert.equal(latestVisit([pos(a, 10)], a, book, 2, 0), undefined);
  assert.equal(latestVisit([pos(b, 400001)], a, book, 2, 0, 10), undefined);
});
test("an explicit check and equal timestamps are deterministic", () => {
  const first = [pos(b, 90), pos(c, 90)];
  assert.equal(latestVisit(first, a, book, 3, 0).device, c);
  assert.equal(latestVisit(first.reverse(), a, book, 3, 0).device, c);
  assert.ok(samePosition(v, { ...v, ratio: 0.1 }));
  assert.ok(!samePosition(v, { ...v, check: "fade" }));
  assert.ok(samePosition(v, { index: 1, ratio: 0.4001 }));
});
test("progress files have no user text or device settings and preserve other books", () => {
  const raw = writeVisits(a, "  台式  电脑 ", {
    [book]: { ...v, text: "secret", apiKey: "private", path: "book.epub" },
  });
  assert.doesNotMatch(raw, /secret|private|book\.epub/);
  const parsed = readVisits(raw, a);
  assert.equal(parsed.name, "台式 电脑");
  assert.deepEqual(parsed.books[book], v);
  assert.deepEqual(newerVisits(parsed.books, { [book]: { ...v, time: 15 }, [other]: v }), {
    [book]: v,
    [other]: v,
  });
  assert.match(displayName("", a), /aaaaaa/);
});
test("invalid progress never becomes an instruction to open arbitrary books", () => {
  const raw = writeVisits(a, "Desk", { [book]: v });
  for (const bad of [
    "{",
    raw.replace("0.4", "1.2"),
    raw.replace("/6/4", "/6/2"),
    raw.replace("cafe", "bad value"),
    raw.replace("progress/v1", "unknown"),
  ])
    assert.throws(() => readVisits(bad, a));
  assert.throws(() => readVisits(raw, b));
  assert.throws(() => writeVisits(a, "Desk", { ["invalid"]: { ...v } }));
  assert.throws(() => writeVisits(a, "Desk", { [book]: { ...v, index: -1 } }));
});
test("recovery recognizes legacy, bilingual and manual excerpts and skips duplicate ranges", async () => {
  const note = [
    q,
    legacySourceQuote(clip, "old"),
    quote(clip, "paired", "沉默"),
    quote(clip),
  ].join("\n\n");
  const plan = await review(note, defaults(), source);
  assert.equal(plan.items.length, 1);
  assert.equal(plan.skipped.get("重复摘录"), 3);
  assert.equal(
    (await review(quote(clip, "paired", "沉默"), defaults(), source)).items.length,
    1,
  );
});
test("recovery rejects edited originals, damaged links, code samples, wrong editions and invalid ranges", async () => {
  const note = [
    q.replace("Silence", "Changed"),
    quote({ ...clip, book: other }, "wrong"),
    quote({ ...clip, check: "bad" }, "bad"),
    q.replace("epubcfi", "wrong"),
    "~~~\n" + quote(clip, "fence") + "\n~~~",
  ].join("\n\n");
  const result = await review(note, defaults(), source);
  assert.equal(result.items.length, 0);
  assert.equal(result.skipped.get("缺少相同版本的 EPUB"), 1);
  assert.equal(result.skipped.get("摘录正文已修改"), 1);
  assert.equal(result.skipped.get("原文位置无法核对"), 1);
});
test("preview retains deleted status, color is chosen explicitly and recovered highlights never own a note", async () => {
  const data = defaults();
  const deletion = edit(book, a, initial(book, [mark]), observe([mark]), []);
  data.books[book] = {
    path: clip.path,
    marks: [],
    highlightCache: { folder: "Folio Reader", entries: deletion.entries },
  };
  const result = await review(q, data, source);
  assert.ok(result.items[0].deleted);
  assert.ok(result.unchanged());
  const added = restoreSelected(data, result.items, "sky").get(book)[0];
  assert.equal(added.color, "sky");
  assert.equal(added.excerpt, null);
  assert.equal(added.pending, undefined);
  assert.notEqual(added.id, "block");
  assert.ok(!result.unchanged());
  assert.equal((await review(q, data, source)).items.length, 0);
});
test("existing wider highlights and a reader filter protect other selections", async () => {
  const d = defaults();
  d.books[book] = { path: "A.epub", marks: [{ ...mark, cfi: cfi.replace(":7)", ":19)") }] };
  const resolve = async () => ({
    ranges: async () => ({ resolve: (m) => ({ clip, start: 0, end: m.cfi === cfi ? 7 : 19 }) }),
  });
  const r = await review(q, d, resolve);
  assert.equal(r.skipped.get("已有高亮覆盖"), 1);
  assert.equal((await review(q, defaults(), source, other)).items.length, 0);
});
