import { excerptFragment, omitFromExcerpt } from "./footnotes.ts";

// These values are transient. The clip and its range remain the only source for
// highlights, excerpts and links.
export type SelectionInfo =
  | { kind: "word"; word: string }
  | { kind: "phrase" | "passage" | "zh" | "mixed" | "unknown" };

export const selectionLabels = {
  zh: "中文",
  word: "英文单词",
  phrase: "英文短语",
  passage: "英文句段",
  mixed: "中英混排",
  unknown: "选区",
};

const word = /^[\p{Script=Latin}\p{M}]+(?:['’‐‑-][\p{Script=Latin}\p{M}]+)*$/u;
const leftPart = /[\p{L}\p{M}\p{N}_]['’‐‑-]?$/u;
const rightPart = /^['’‐‑-]?[\p{L}\p{M}\p{N}_]/u;

export function classify(text: string, before = "", after = ""): SelectionInfo {
  const han = /\p{Script=Han}/u.test(text);
  const latin = /\p{Script=Latin}/u.test(text);
  // Leave unsupported scripts, identifiers and numeric selections unclassified.
  if ((!han && !latin) || /\p{L}/u.test(text.replace(/[\p{Script=Han}\p{Script=Latin}]/gu, "")))
    return { kind: "unknown" };
  if (han) return { kind: latin ? "mixed" : "zh" };

  const value = text.trim();
  let start = 0,
    end = value.length;
  while (start < end && /[“‘"'「『《（(【[]/u.test(value[start])) start++;
  while (end > start && /[”’"'」』》）)】\],.:;!?，。；：！？…]/u.test(value[end - 1])) end--;
  const candidate = value.slice(start, end);
  if (word.test(candidate)) {
    // Han characters directly adjoining an English word are valid boundaries.
    const left = before.replace(/\p{Script=Han}/gu, " ");
    const right = after.replace(/\p{Script=Han}/gu, " ");
    const prefix = text.slice(0, text.indexOf(candidate));
    const suffix = text.slice(prefix.length + candidate.length);
    if (leftPart.test(left + prefix) || rightPart.test(suffix + right))
      return { kind: "unknown" };
    return { kind: "word", word: candidate };
  }
  const firstSpace = value.search(/\s/u);
  if (
    firstSpace < 0 ||
    !/\p{Script=Latin}/u.test(value.slice(0, firstSpace)) ||
    !/\p{Script=Latin}/u.test(value.slice(firstSpace))
  )
    return { kind: "unknown" };
  // Short phrases and longer spans use the same actions. This is only a display hint.
  const passage = /[.!?…。！？\r\n]/u.test(value) || value.split(/\s+/u, 7).length > 6;
  return { kind: passage ? "passage" : "phrase" };
}

const blocks =
  "p,div,section,article,aside,h1,h2,h3,h4,h5,h6,blockquote,li,td,th,pre,figcaption,body";

// Read on the selected side, across inline emphasis but never into another paragraph.
function neighbour(node: Node, offset: number, left: boolean, size = 2) {
  const block = node.parentElement?.closest(blocks);
  if (!block || node.nodeType !== 3) return "";
  const take = (s: string) => (left ? s.slice(-size) : s.slice(0, size));
  const text = node.nodeValue ?? "";
  let edge = take(left ? text.slice(0, offset) : text.slice(offset));
  if (edge.length >= size) return edge;
  const walker = block.ownerDocument.createTreeWalker(
    block,
    NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
    {
      acceptNode: (n) =>
        n.nodeType === 1 && (n as Element).matches(omitFromExcerpt)
          ? NodeFilter.FILTER_REJECT
          : NodeFilter.FILTER_ACCEPT,
    },
  );
  walker.currentNode = node;
  while (edge.length < size) {
    const next = left ? walker.previousNode() : walker.nextNode();
    if (!next || next === block) break;
    if (next.nodeType === 1) {
      if ((next as Element).matches(blocks + ",br,hr,img")) break;
    } else {
      if (next.parentElement?.closest(blocks) !== block) break;
      const piece = take(next.nodeValue ?? "");
      edge = take(left ? piece + edge : edge + piece);
    }
  }
  return edge;
}

export type WordContext = { before: string; word: string; after: string };
const contextRadius = 512;

// Keep the two sides separate: a repeated word must be interpreted at the exact
// occurrence selected, even when the selection includes quotes or a final stop.
export function sentenceAround(before: string, word: string, after: string): WordContext {
  const left = before.slice(-contextRadius).replace(/^[\uDC00-\uDFFF]/, "");
  const right = after.slice(0, contextRadius).replace(/[\uD800-\uDBFF]$/, "");
  const text = left + word + right;
  let start = 0,
    end = text.length;
  for (const match of text.matchAll(/[.!?。！？…]+[”’"'」』）)】\]]*/gu)) {
    const at = match.index;
    const next = at + match[0].length;
    if (match[0] === ".") {
      // Don't split a decimal, URL, initialism or common title before a name.
      if (
        /[\p{Script=Latin}\d]/u.test(text[next] ?? "") &&
        /[\p{Script=Latin}\d]/u.test(text[at - 1] ?? "")
      )
        continue;
      const prefix = text.slice(0, at);
      if (
        /\b(?:Mr|Mrs|Ms|Dr|Prof|Rev|Sr|Jr|St|e\.g|i\.e)$/i.test(prefix) ||
        (/\b(?:[A-Z]\.)+[A-Z]$/.test(prefix) && /^\s+[a-z]/.test(text.slice(next)))
      )
        continue;
    }
    if (next <= left.length) start = next;
    else if (at >= left.length + word.length) {
      end = next;
      break;
    }
  }
  return {
    before: text.slice(start, left.length).trimStart(),
    word,
    after: text.slice(left.length + word.length, end).trimEnd(),
  };
}

function selectedText(range: Range) {
  return range.startContainer === range.endContainer && range.startContainer.nodeType === 3
    ? range.toString()
    : (excerptFragment(range).textContent ?? "");
}

export function wordContext(range: Range, word: string): WordContext {
  const raw = selectedText(range);
  const pos = raw.indexOf(word);
  if (pos < 0 || !range.startContainer.isConnected || !range.endContainer.isConnected)
    throw Error("原文位置已变化，请重新选词。");
  const left = neighbour(range.startContainer, range.startOffset, true, contextRadius);
  const right = neighbour(range.endContainer, range.endOffset, false, contextRadius);
  return sentenceAround(left + raw.slice(0, pos), word, raw.slice(pos + word.length) + right);
}

export function identify(text: string, range: Range): SelectionInfo {
  try {
    const raw = selectedText(range);
    return classify(
      text,
      /^\s/u.test(raw) ? "" : neighbour(range.startContainer, range.startOffset, true),
      /\s$/u.test(raw) ? "" : neighbour(range.endContainer, range.endOffset, false),
    );
  } catch {
    return { kind: "unknown" };
  }
}

export type Tool = "copyWord" | "copyText" | "lookup" | "translate" | "card";

// Only show tools with an actual handler. Mixed selections always require an explicit expansion.
export function toolbarTools(
  kind: SelectionInfo["kind"],
  available: Partial<Record<Tool, unknown>>,
  compact: boolean,
) {
  const options: Tool[] =
    kind === "word"
      ? ["lookup", "translate", "card", "copyWord"]
      : kind === "phrase" || kind === "passage" || kind === "mixed"
        ? ["translate", "card", "copyText"]
        : [];
  const tools = options.filter((id) => typeof available[id] === "function");
  return { tools, collapsed: tools.length > 0 && (compact || kind === "mixed") };
}
