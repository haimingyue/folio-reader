import {
  extracts,
  quote,
  sectionStart,
  type Extract,
  type Mark,
  type RecordBook,
} from "./core.ts";
import { combine, components, original, pairDigest, type Ranges, type Span } from "./merge.ts";

export type Deletion = {
  message: string;
  next?: string;
  id?: string;
  owners?: Map<Mark, string>;
};

export function excerptPath(book: RecordBook, mark: Mark) {
  if (mark.pending !== undefined || mark.excerpt === null) return;
  return mark.excerpt?.path ?? book.note;
}

function removeQuote(note: string, item: Extract) {
  let start = item.start;
  const tail = note.slice(item.end);
  // Preserve headings with prose, comments or other quotes below them.
  if (/^\s*(?:$|#{1,2} )/.test(tail)) start = sectionStart(note, item);
  const end = item.end + (/^(?:\r?\n){1,2}/.exec(tail)?.[0].length ?? 0);
  return note.slice(0, start) + note.slice(end);
}

function covers(full: Span, part: Span) {
  return (
    full.start <= part.start &&
    part.end <= full.end &&
    full.clip.chapter === part.clip.chapter &&
    full.clip.section === part.clip.section
  );
}

const uncertain = "摘录归属不明确，已保留";
const edited = "原文、回链或译文已修改，已保留摘录";

// The book has already verified the EPUB edition. Only change one block in the
// file that received this highlight, never a text match elsewhere in the vault.
export function planDeletion(
  note: string,
  book: RecordBook,
  target: Mark,
  ranges: Ranges,
  referenced: (id: string) => boolean,
  translations?: Record<string, string>,
): Deletion {
  const path = excerptPath(book, target);
  if (!path || !book.marks.includes(target)) return { message: uncertain };
  const marks = book.marks.filter(
    (m) => m.book === target.book && excerptPath(book, m) === path,
  );
  const key = (m: Mark) => m.excerpt?.id ?? m.id;
  const items = extracts(note).filter(
    (it) => it.loc.book === target.book && it.id && !it.id.startsWith("manual-"),
  );
  const ids = new Map<string, number>();
  for (const m of note.matchAll(/\^folio-([\w-]+)/g)) ids.set(m[1], (ids.get(m[1]) ?? 0) + 1);
  const owners = new Set(marks.map(key));
  const direct = key(target);
  const selected = ranges.resolve(target);
  if (!selected || selected.clip.text !== target.text) return { message: uncertain };
  // A merge may have retired the original block ID. Only infer membership
  // from another live owner's block and verify its entire union below.
  const candidates = [];
  for (const item of items) {
    const id = item.id!;
    if (ids.has(direct) ? id !== direct : !owners.has(id)) continue;
    const full = ranges.resolve(item.loc);
    if (full && covers(full, selected)) candidates.push({ item, full, id });
  }
  if (candidates.length !== 1) return { message: uncertain };
  const { item, full, id } = candidates[0];
  if (ids.get(id) !== 1) return { message: uncertain };
  if (referenced(id)) return { message: "摘录有块引用，已保留" };
  const raw = note.slice(item.start, item.end);
  if (
    item.loc.path !== target.path ||
    (raw !== item.raw &&
      (target.excerpt || raw !== item.raw.replace(" [↩](", " [返回原文]("))) ||
    !original(item, full.clip) ||
    (item.bilingual && translations?.[id] !== pairDigest(raw))
  )
    return { message: edited };

  const members = new Map<Span, Mark>();
  for (const m of marks) {
    if (key(m) !== id && ids.has(key(m))) continue;
    const span = ranges.resolve(m);
    if (!span || span.clip.text !== m.text || !covers(full, span)) {
      if (key(m) === id) return { message: uncertain };
      continue;
    }
    members.set({ ...span }, m);
  }
  const before = components([...members.keys()], ranges, true);
  if (
    before.length !== 1 ||
    combine(ranges, before[0]).cfi !== item.loc.cfi ||
    ![...members.values()].some((m) => key(m) === id)
  )
    return { message: uncertain };

  const rest = components(
    [...members.keys()].filter((s) => members.get(s) !== target),
    ranges,
    true,
  );
  if (!rest.length)
    return {
      message: item.bilingual ? "已同步删除摘录和译文" : "已同步删除摘录",
      id,
      next: removeQuote(note, item),
    };

  // Keep the existing anchor on the first survivor. A removed bridge can
  // leave multiple disjoint selections, each needing its own exact backlink.
  const links = new Map<Mark, string>();
  const eol = note.includes("\r\n") ? "\r\n" : "\n";
  const parts = rest.map((group, index) => {
    const clip = combine(ranges, group);
    const blockId = index === 0 ? id : crypto.randomUUID();
    for (const span of group) links.set(members.get(span)!, blockId);
    return clip.cfi === item.loc.cfi ? raw : quote(clip, blockId).replace(/\n/g, eol);
  });
  const result = parts.join(eol + eol);
  if (result === raw) return { message: "其他高亮仍使用此摘录，已保留", owners: links };
  return {
    id,
    owners: links,
    message:
      (parts.length > 1 ? "已拆分其余高亮的摘录" : "已按剩余高亮更新摘录") +
      (item.bilingual ? "，已移除原范围的自动译文" : ""),
    next: note.slice(0, item.start) + result + note.slice(item.end),
  };
}
