import { createHash } from "node:crypto";
import {
  compareSource,
  extracts,
  legacySourceQuote,
  quote,
  sectionStart,
  type Clip,
  type Extract,
  type Locator,
  type Mark,
} from "./core.ts";

export type Span = { start: number; end: number; clip: Clip };
export type Ranges = {
  resolve: (loc: Locator) => Span | undefined;
  union: (left: Span, right: Span) => Clip;
  touches?: (left: Span, right: Span) => boolean;
};
type Member = Span & { item?: Extract };
export type Reason = "重复" | "包含" | "重叠" | "相邻";
export type Change = {
  kind: Reason;
  clip: Clip;
  items: Extract[];
  id?: string;
  raw: string;
  reviewTranslation: boolean;
  translate: boolean;
};
export type Plan = {
  changes: Change[];
  skipped: string[];
  covered?: boolean;
  coveredId?: string;
};
export type Options = {
  incoming?: Mark;
  adjacent?: boolean;
  referenced: (id: string) => boolean;
  retranslate?: (clip: Clip) => boolean;
  translations?: Record<string, string>;
};
export function pairDigest(raw: string) {
  return createHash("sha256")
    .update(raw.replace(/\r\n/g, "\n").replace("&path=", "&epub="))
    .digest("hex");
}

function safely(ranges: Ranges, loc: Locator) {
  try {
    return ranges.resolve(loc);
  } catch {
    return;
  }
}
function chapter(a: Clip, b: Clip) {
  return a.book === b.book && a.chapter === b.chapter && a.section === b.section;
}
// Only feed this sweep verified spans in a single spine item. They are half-open.
export function components(entries: Member[], ranges: Ranges, adjacent = false) {
  const groups: Member[][] = [];
  let edge: Member | undefined;
  for (const span of entries.sort((a, b) => a.start - b.start || b.end - a.end)) {
    if (
      !edge ||
      span.start > edge.end ||
      (span.start === edge.end && (!adjacent || ranges.touches?.(edge, span) === false))
    ) {
      groups.push([]);
      edge = span;
    }
    groups.at(-1)!.push(span);
    if (span.end > edge.end) edge = span;
  }
  return groups;
}
export function combine(ranges: Ranges, group: Member[]) {
  const first = group[0],
    last = group.reduce((a, b) => (a.end >= b.end ? a : b));
  return first === last ? first.clip : ranges.union(first, last);
}
function reason(group: Member[]): Reason {
  if (group.every((x) => x.start === group[0].start && x.end === group[0].end)) return "重复";
  if (group.every((x) => x.end <= group[0].end)) return "包含";
  let edge = group[0].end;
  for (const s of group.slice(1)) {
    if (s.start === edge) return "相邻";
    edge = Math.max(edge, s.end);
  }
  return "重叠";
}

export type MarkChange = { before: Mark[]; after: Mark };
export function mergeMarks(
  marks: Mark[],
  current: Mark,
  ranges: Ranges,
  adjacent = false,
): MarkChange | undefined {
  const entries = new Map<Span, Mark>();
  for (const m of marks) {
    if (m.color !== current.color || (m !== current && m.pending !== undefined)) continue;
    const span = safely(ranges, m);
    if (span && chapter(span.clip, current) && span.clip.text === m.text)
      entries.set({ ...span }, m);
  }
  const group = components([...entries.keys()], ranges, adjacent).find((g) =>
    g.some((x) => entries.get(x) === current),
  );
  if (!group || group.length < 2) return;
  const before = group.map((x) => entries.get(x)!).filter((m) => m !== current);
  const after: Mark = { ...combine(ranges, group), id: before[0].id, color: current.color };
  return { before, after };
}

// Only the exact generated original can be replaced. Retain the complete
// Markdown tail of a hand-edited translation, including its line endings.
export function original(item: Extract, clip: Clip) {
  const params = new URL(item.url).searchParams;
  const expected = {
    ...clip,
    ...item.loc,
    offset: item.loc.offset,
    chapter: params.get("chapter") ?? clip.chapter,
  };
  if (
    expected.chapter !== clip.chapter ||
    (item.loc.section && clip.section !== item.loc.section)
  )
    return false;
  const raw = item.raw.replace(/\r\n/g, "\n");
  const id = item.bilingual ? undefined : item.id;
  return [quote(expected, id), legacySourceQuote(expected, id)].some((prefix) =>
    item.bilingual
      ? raw.startsWith(prefix + " %%folio-tr:" + item.id + "%%\n")
      : raw === prefix,
  );
}

function translationTail(pair: Extract) {
  const marker = " %%folio-tr:" + pair.id + "%%";
  return pair.raw.slice(pair.raw.indexOf(marker) + marker.length);
}
function buildChange(
  note: string,
  group: Member[],
  ranges: Ranges,
  opts: Options,
): Change | string | undefined {
  const items = group
    .flatMap((x) => (x.item ? [x.item] : []))
    .sort((a, b) => a.start - b.start);
  if (!items.length) return;
  const clip = combine(ranges, group);
  const complete = items.find((x) => x.loc.cfi === clip.cfi);
  if (group.some((x) => x.item && !original(x.item, x.clip))) return "原文或回链已编辑";
  if (complete && items.length === 1) return;
  const ids = [...new Set(items.flatMap((it) => (it.id ? [it.id] : [])))];
  const used = ids.length > 1 ? ids.filter(opts.referenced) : [];
  if (used.length > 1) return "多条摘录各有块引用";
  const canRefresh = !complete && !!opts.retranslate?.(clip);
  const pairKeys = new Set<string>();
  const keep = items.filter((it) => {
    if (!it.bilingual) return false;
    if (canRefresh && it.id && opts.translations?.[it.id] === pairDigest(it.raw)) return false;
    // Two literal copies of the same pair can have distinct block IDs.
    const key = it.loc.cfi + translationTail(it).replace(/ \^folio-[\w-]+[ \t]*$/, "");
    if (pairKeys.has(key)) return false;
    pairKeys.add(key);
    return true;
  });
  if (keep.length > 1) return "有多条需保留的译文";
  const pair = keep[0];
  const id = used[0] ?? pair?.id ?? ids[0] ?? opts.incoming?.id;
  const eol = note.includes("\r\n") ? "\r\n" : "\n";
  let raw = quote(clip, pair ? undefined : id).replace(/\n/g, eol);
  if (pair) {
    const tail = translationTail(pair);
    raw +=
      " %%folio-tr:" +
      id +
      "%%" +
      tail.replace(/ \^folio-[\w-]+([ \t]*)$/, " ^folio-" + id + "$1");
  }
  return {
    kind: reason(group),
    items,
    clip,
    id,
    raw,
    reviewTranslation: !!pair && pair.loc.cfi !== clip.cfi,
    translate: canRefresh && !pair,
  };
}

// Never move a quote across a user paragraph, manual heading or another book.
function sections(note: string, items: Extract[]) {
  let last: Extract | undefined;
  const result = new Map<Extract, number>();
  let section = 0;
  for (const item of items) {
    if (
      !last ||
      item.loc.book !== last.loc.book ||
      item.key !== last.key ||
      note.slice(last.end, sectionStart(note, item)).trim()
    )
      section++;
    result.set(item, section);
    last = item;
  }
  return result;
}
export function planMerges(
  note: string,
  items: Extract[],
  ranges: Ranges,
  opts: Options,
): Plan {
  const plan: Plan = { changes: [], skipped: [] };
  const input = opts.incoming && safely(ranges, opts.incoming);
  if (opts.incoming && !input) return plan;
  const byChapter = new Map<string, Member[]>();
  const add = (x: Member) => {
    const key = JSON.stringify([x.clip.book, x.clip.chapter, x.clip.section]);
    let list = byChapter.get(key);
    if (!list) byChapter.set(key, (list = []));
    list.push(x);
  };
  if (input) add({ ...input });
  for (const item of items) {
    // Standalone copies and manual single-language inserts have no automatic ID.
    if (input && (!item.id || item.id.startsWith("manual-"))) continue;
    const span = safely(ranges, item.loc);
    if (span) add({ ...span, item });
    else if (!input) plan.skipped.push("无法核对原文位置");
  }
  const regions = sections(note, items);
  for (const members of byChapter.values()) {
    for (const group of components(members, ranges, opts.adjacent)) {
      if (group.length < 2 || (input && group.every((x) => x.item))) continue;
      const regionsUsed = new Set(group.flatMap((x) => (x.item ? [regions.get(x.item)] : [])));
      if (regionsUsed.size > 1) {
        plan.skipped.push("摘录之间有其他笔记内容");
        continue;
      }
      try {
        const next = buildChange(note, group, ranges, opts);
        if (typeof next === "string") plan.skipped.push(next);
        else if (next) plan.changes.push(next);
        else {
          plan.covered = true;
          plan.coveredId = group.find((x) => x.item)?.item?.id;
        }
      } catch {
        plan.skipped.push("无法核对合并范围");
      }
    }
  }
  return plan;
}

// Rewrite only the affected, contiguous runs. Leave prose, unrelated sections,
// malformed pairs, and fenced examples byte-for-byte unchanged.
export function applyMerges(note: string, changes: Change[]) {
  if (!changes.length) return note;
  const edits = new Map<number, Change>();
  for (const c of changes) for (const x of c.items) edits.set(x.start, c);
  const items = extracts(note, false, true);
  const regions = sections(note, items);
  const eol = note.includes("\r\n") ? "\r\n" : "\n";
  let at = 0,
    out = "";
  for (let i = 0; i < items.length; ) {
    const start = i;
    while (i < items.length && regions.get(items[i]) === regions.get(items[start])) i++;
    const section = items.slice(start, i);
    if (!section.some((it) => edits.has(it.start))) continue;
    const raw: { loc: Locator; raw: string }[] = [];
    for (const it of section) {
      const edit = edits.get(it.start);
      if (!edit) raw.push({ loc: it.loc, raw: note.slice(it.start, it.end) });
      else if (edit.items[0].start === it.start) raw.push({ loc: edit.clip, raw: edit.raw });
    }
    out +=
      note.slice(at, items[start].start) +
      raw
        .sort((a, b) => compareSource(a.loc, b.loc))
        .map((x) => x.raw)
        .join(eol + eol);
    at = items[i - 1].end;
  }
  return out + note.slice(at);
}
