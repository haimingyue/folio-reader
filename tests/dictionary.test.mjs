import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { EcdictReader, matchRows, spelling } from "../src/dictionary.ts";

const parse = (text) => {
  const rows = [];
  const parser = new EcdictReader((row) => rows.push(row));
  for (const c of text) parser.csv.feed(c);
  parser.csv.feed("", true);
  return { rows, count: parser.count, skipped: parser.skipped };
};

test("ECDICT quoted commas, escaped quotes, real and literal newlines survive chunk splits", () => {
  const { rows } = parse(
    '\ufefftranslation,word,phonetic,pos\r\n"n. 反馈,意见\r\n""建议""\\n回应",feedback,"fi,d",n.\r\n',
  );
  assert.deepEqual(rows, [
    {
      word: "feedback",
      phonetic: "fi,d",
      pos: "n.",
      translation: 'n. 反馈,意见\n"建议"\n回应',
      lemma: "",
    },
  ]);
});
test("sample dictionary resolves inflections via exchange without treating lemma tags as words", () => {
  const { rows, count } = parse(
    readFileSync(new URL("../docs/sample-ecdict.csv", import.meta.url), "utf8"),
  );
  assert.equal(count, 9);
  assert.equal(matchRows(rows, "went").alias, "go");
  assert.equal(matchRows(rows, "reading").alias, "read");
  assert.equal(matchRows(rows, "BEST").alias, "good");
  assert.equal(matchRows(rows, "better").entry.lemma, "good");
  assert.equal(matchRows(rows, "r").alias, undefined);
  assert.equal(matchRows(rows, "DON’T").entry.word, "don't");
  assert.equal(matchRows(rows, "well‑known").entry.word, "well-known");
  assert.equal(spelling(" Don’t "), "Don't");
});
test("exact case and independent entries win over normalization and reverse forms", () => {
  const { rows } = parse(
    "word,translation,exchange\nUS,美国,\nus,我们,\nread,阅读,i:reading\nreading,读物,0:read/1:i",
  );
  assert.equal(matchRows(rows, "US").entry.translation, "美国");
  assert.equal(matchRows(rows, "Us").entry.translation, "我们");
  assert.equal(matchRows(rows, "reading").entry.translation, "读物");
  assert.equal(matchRows(rows, "no-match").entry, undefined);
});
test("damaged CSV, invalid columns and truncated quotes fail closed", () => {
  for (const bad of [
    "word,pos\nx,n",
    "word,translation,word\nword,词,x",
    "word,translation\nx",
    "word,translation\n,x",
    "word,translation\nx,x,y",
    'word,translation\nx,"词',
    'word,translation\nx,x"y',
    "word,translation\nx,\0bad",
  ])
    assert.throws(() => parse(bad));
});
test("lack of Chinese glosses is explicit and does not turn an English definition into a gloss", () => {
  const result = parse("word,translation,definition\nread,,to read\nword,单词,a word");
  assert.equal(result.count, 1);
  assert.equal(result.skipped, 1);
  assert.equal(result.rows[0].word, "word");
});
