import test from "node:test";
import assert from "node:assert/strict";
import { classify, identify, toolbarTools, sentenceAround } from "../src/selection.ts";
import { quote, checksum } from "../src/core.ts";

test("simplified and traditional Chinese stay local, even around embedded English", () => {
  for (const text of [
    "简体中文，保留标点。",
    "讀書需要耐心。",
    "第 2 章「回聲」",
    "漢字\n汉字",
  ])
    assert.equal(classify(text).kind, "zh");
  for (const text of ["要保留 feedback 與原文。", "理解API的邊界。", "中文\nEnglish"])
    assert.equal(classify(text).kind, "mixed");
  assert.deepEqual(classify("feedback", "收集", "再用"), { kind: "word", word: "feedback" });
});
test("only the lookup copy drops surrounding punctuation", () => {
  for (const word of [
    "deliberate",
    "don’t",
    "isn't",
    "well-known",
    "non‑fiction",
    "Feedback",
  ]) {
    const text = "“" + word + "，”";
    assert.deepEqual(classify(text), { kind: "word", word });
    assert.deepEqual(classify("（" + word + "）"), { kind: "word", word });
    const clip = Object.freeze({
      book: "a".repeat(64),
      title: "Example",
      path: "原文.epub",
      chapter: "One",
      text,
      check: checksum(text),
      cfi: "epubcfi(/6/2!/4/2,/1:0,/1:7)",
    });
    classify(clip.text);
    assert.ok(quote(clip).startsWith("> " + text + " [↩]("));
    assert.ok(quote(clip).includes("check=" + checksum(text)));
  }
});
test("word boundaries include apostrophes, digits, underscores and internal hyphens", () => {
  for (const [text, left, right] of [
    ["feed", "", "ba"],
    ["back", "ed", ""],
    ["don", "", "’t"],
    ["known", "l-", ""],
    ["well", "", "-k"],
    ["book", "2", ""],
    ["abc", "_", ""],
    ["don’", "", "t"],
  ])
    assert.equal(classify(text, left, right).kind, "unknown");
  assert.equal(classify("book", "‘", "’ ").kind, "word");
  assert.equal(classify("well-known", "（", "）").kind, "word");
});
test("phrases, short sentences and multi-paragraph passages get distinct labels", () => {
  assert.equal(classify("deliberate  practice").kind, "phrase");
  assert.equal(classify("We don’t stop.").kind, "passage");
  assert.equal(classify("First paragraph\nSecond paragraph").kind, "passage");
  assert.equal(classify("One two three four five six seven").kind, "passage");
});
test("ambiguous selections and unavailable range context fall back to basic actions", () => {
  for (const text of [
    "",
    "  ",
    "2026",
    "１２３",
    "——",
    "👋",
    "A12",
    "汉字かな",
    "123.4%",
    "C++",
    "Привет",
  ])
    assert.equal(classify(text).kind, "unknown");
  assert.equal(identify("word", null).kind, "unknown");
});
test("tools are exposed only with a live handler, compact and mixed selections use More", () => {
  const run = () => {};
  const local = { copyWord: run, copyText: run };
  const all = { ...local, lookup: run, translate: run, card: run };
  for (const kind of ["zh", "unknown"])
    assert.deepEqual(toolbarTools(kind, all, true), { tools: [], collapsed: false });
  assert.deepEqual(toolbarTools("word", {}, true), { tools: [], collapsed: false });
  assert.deepEqual(toolbarTools("word", local, false), {
    tools: ["copyWord"],
    collapsed: false,
  });
  assert.deepEqual(toolbarTools("word", all, true), {
    tools: ["lookup", "translate", "card", "copyWord"],
    collapsed: true,
  });
  assert.deepEqual(toolbarTools("mixed", local, false), {
    tools: ["copyText"],
    collapsed: true,
  });
  for (const kind of ["phrase", "passage"]) {
    assert.deepEqual(toolbarTools(kind, local, true), { tools: ["copyText"], collapsed: true });
    assert.deepEqual(toolbarTools(kind, all, false).tools, ["translate", "card", "copyText"]);
  }
});
test("a word carries only its own sentence, including closing punctuation", () => {
  assert.deepEqual(
    sentenceAround(
      "Read again. Our ",
      "strategy",
      " is to test ourselves. A strategy can change.",
    ),
    { before: "Our ", word: "strategy", after: " is to test ourselves." },
  );
  assert.deepEqual(sentenceAround("He said, “Don’t ", "stop", "!” Then he turned."), {
    before: "He said, “Don’t ",
    word: "stop",
    after: "!”",
  });
  assert.deepEqual(sentenceAround("上句。理解", "feedback", "的含义。下一句。"), {
    before: "理解",
    word: "feedback",
    after: "的含义。",
  });
  assert.deepEqual(sentenceAround("I saw a duck ", "duck", " under a branch."), {
    before: "I saw a duck ",
    word: "duck",
    after: " under a branch.",
  });
});
test("titles, decimals, short forms and internal punctuation survive sentence slicing", () => {
  const c = sentenceAround(
    "Earlier. Dr. Lee paid 3.50 for a ",
    "well-known",
    " book, e.g. a classic. Later.",
  );
  assert.equal(c.before, "Dr. Lee paid 3.50 for a ");
  assert.equal(c.after, " book, e.g. a classic.");
  assert.equal(sentenceAround("I ", "don’t", " know. Next.").after, " know.");
});
test("missing punctuation cannot cause whole chapters to be sent", () => {
  const c = sentenceAround("private" + "x".repeat(700), "word", "y".repeat(600) + "private");
  assert.equal(c.before, "x".repeat(512));
  assert.equal(c.after, "y".repeat(512));
  assert.deepEqual(sentenceAround("", "focus", ""), { before: "", word: "focus", after: "" });
});
