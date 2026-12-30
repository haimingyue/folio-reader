import {
  compareSource,
  extracts,
  type Clip,
  type Color,
  type Library,
  type Locator,
  type Mark,
} from "./core.ts";
import { winners } from "./highlights.ts";
import { original, type Ranges } from "./merge.ts";

export type Candidate = { clip: Clip; deleted: boolean };
export type Recovery = {
  items: Candidate[];
  skipped: Map<string, number>;
  unchanged: () => boolean;
};
type Edition = { ranges: (index: number) => Promise<Ranges> };
type Find = (loc: Locator) => Promise<Edition | undefined>;
export async function review(
  note: string,
  library: Library,
  find: Find,
  only?: string,
): Promise<Recovery> {
  const items: Candidate[] = [];
  const skipped = new Map<string, number>();
  const checks: (() => boolean)[] = [];
  function skip(why: string, n = 1) {
    skipped.set(why, (skipped.get(why) ?? 0) + n);
  }
  const quotes = extracts(note, false, true);
  const books = new Map<string, typeof quotes>();
  for (const q of quotes) {
    if (only && q.loc.book !== only) {
      skip("其他书籍");
      continue;
    }
    const list = books.get(q.loc.book) ?? [];
    list.push(q);
    books.set(q.loc.book, list);
  }
  for (const [hash, list] of books) {
    const record = library.books[hash];
    const before = record?.marks.map((m) => ({ mark: m, color: m.color })) ?? [];
    const cache = record?.highlightCache;
    const wasDeleted = winners(cache?.entries ?? []);
    checks.push(
      () =>
        library.books[hash] === record &&
        record?.highlightCache === cache &&
        (!record ||
          (record.marks.length === before.length &&
            before.every(
              ({ mark, color }) => record.marks.includes(mark) && mark.color === color,
            ))),
    );
    let source: Edition | undefined;
    const paths = new Set<string>();
    for (const { loc } of list) {
      if (paths.has(loc.path)) continue;
      paths.add(loc.path);
      source = await find(loc);
      if (source) break;
    }
    if (!source) {
      skip("缺少相同版本的 EPUB", list.length);
      continue;
    }
    const chapters = new Map<number, typeof list>();
    for (const q of list) {
      const index = Number(q.loc.cfi.split("/")[2].split("!")[0]) / 2 - 1;
      const group = chapters.get(index) ?? [];
      group.push(q);
      chapters.set(index, group);
    }
    const seen = new Set<string>();
    for (const [index, group] of chapters) {
      let ranges: Ranges;
      try {
        ranges = await source.ranges(index);
      } catch {
        skip("无法读取章节", group.length);
        continue;
      }
      const known = before.flatMap(({ mark }) => {
        try {
          const r = ranges.resolve(mark);
          return r ? [r] : [];
        } catch {
          return [];
        }
      });
      for (const q of group) {
        try {
          const span = ranges.resolve(q.loc);
          if (!span) {
            skip("原文位置无法核对");
            continue;
          }
          const clip = span.clip;
          if (!original(q, clip)) {
            skip("摘录正文已修改");
            continue;
          }
          if (seen.has(clip.cfi)) {
            skip("重复摘录");
            continue;
          }
          seen.add(clip.cfi);
          if (
            before.some((x) => x.mark.cfi === clip.cfi) ||
            known.some((s) => s.start <= span.start && s.end >= span.end)
          ) {
            skip("已有高亮覆盖");
            continue;
          }
          items.push({ clip, deleted: wasDeleted.get(clip.cfi)?.value === null });
        } catch {
          skip("原文位置无法核对");
        }
      }
    }
  }
  items.sort((a, b) =>
    a.clip.book === b.clip.book
      ? compareSource(a.clip, b.clip)
      : a.clip.title.localeCompare(b.clip.title) || a.clip.book.localeCompare(b.clip.book),
  );
  return { items, skipped, unchanged: () => checks.every((fn) => fn()) };
}
export function restoreSelected(data: Library, items: Candidate[], color: Color) {
  // Never claim ownership of a Markdown block from a back-link. One quote
  // can represent several original highlights, or a manually copied excerpt.
  const added = new Map<string, Mark[]>();
  for (const { clip } of items) {
    const list = added.get(clip.book) ?? [];
    list.push({ ...clip, color, id: crypto.randomUUID(), excerpt: null });
    added.set(clip.book, list);
  }
  for (const [hash, marks] of added) {
    const b = (data.books[hash] ??= { path: marks[0].path, marks: [] });
    b.marks = [...b.marks, ...marks].sort(compareSource);
  }
  return added;
}
