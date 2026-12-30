import { colors, compareSource, localPath, parseLink, type Mark, type Color } from "./core.ts";
import { combine, components, type Ranges, type Span } from "./merge.ts";

// One register per exact location within an edition. A frontier retains concurrent
// versions, but a later edit replaces all versions that device has observed.
// Neither wall clock skew nor an old file reappearing can undo a deletion.
type Clock = Record<string, number>;
type Value = Pick<
  Mark,
  "color" | "check" | "chapter" | "text" | "title" | "offset" | "section" | "id" | "path"
>;
export type Revision = {
  cfi: string;
  clock: Clock;
  device: string;
  time: number;
  value: Value | null;
};
export type Cache = { folder: string; entries: Revision[]; groups?: [string, string[]][] };
export const bookId = /^[0-9a-f]{64}$/;
export const deviceId = /^[0-9a-f]{32}$/;
export const maxBytes = 16 * 1024 * 1024;
const schema = "folio-reader/highlights/v1";
const invalid = () => {
  throw Error("高亮数据格式或书籍指纹不匹配");
};
export function syncFolder(input: string) {
  const path = input.trim().replace(/\\/g, "/").replace(/\/+$/, "");
  if (
    !localPath(path) ||
    path.length > 160 ||
    /[<>:"|?*]/.test(path) ||
    Array.from(path).some((c) => c.charCodeAt(0) < 32) ||
    path
      .split("/")
      .some(
        (p) =>
          p.startsWith(".") ||
          p.trim() !== p ||
          p.endsWith(".") ||
          /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p),
      )
  )
    throw Error("请输入仓库内的普通文件夹，不能使用隐藏目录或上级路径");
  return path;
}
function valueOf(m: Value): Value {
  const { id, color, check, path, title, chapter, text, section, offset } = m;
  return {
    id,
    color,
    check,
    path,
    title,
    chapter,
    text,
    ...(section !== undefined ? { section } : {}),
    ...(offset !== undefined ? { offset } : {}),
  };
}
const sortClock = (c: Clock) =>
  Object.fromEntries(
    Object.keys(c)
      .sort()
      .map((k) => [k, c[k]]),
  );
const str = (s: unknown, max: number): s is string => typeof s === "string" && s.length <= max;
function validate(r: Revision, book: string): Revision {
  if (
    !r ||
    !str(r.cfi, 4096) ||
    !str(r.device, 32) ||
    !Number.isSafeInteger(r.time) ||
    r.time < 0 ||
    !r.clock ||
    typeof r.clock !== "object" ||
    Array.isArray(r.clock)
  )
    return invalid();
  const clock = sortClock(r.clock);
  if (
    Object.keys(clock).length > 256 ||
    Object.entries(clock).some(
      ([key, v]) => !deviceId.test(key) || !Number.isSafeInteger(v) || v < 1 || v > 1e12,
    ) ||
    (r.device === ""
      ? r.time !== 0 || Object.keys(clock).length || !r.value
      : !deviceId.test(r.device) || !clock[r.device])
  )
    return invalid();
  const v = r.value;
  if (
    v !== null &&
    (!v ||
      !str(v.id, 128) ||
      !/^[\w-]+$/.test(v.id) ||
      !colors.includes(v.color) ||
      !str(v.check, 8) ||
      !str(v.path, 4096) ||
      !str(v.chapter, 16384) ||
      !str(v.title, 16384) ||
      !str(v.text, 2000000) ||
      !v.text.trim() ||
      (v.section !== undefined && (!str(v.section, 64) || !/^\d+(-\d+)?$/.test(v.section))) ||
      (v.offset !== undefined && (!Number.isSafeInteger(v.offset) || v.offset < 0)))
  )
    return invalid();
  parseLink({
    v: "1",
    book,
    cfi: r.cfi,
    check: v?.check ?? "0",
    epub: v?.path ?? "deleted.epub",
  });
  return { cfi: r.cfi, clock, device: r.device, time: r.time, value: v && valueOf(v) };
}
export function decode(raw: string, book: string, device: string) {
  if (raw.length > maxBytes) return invalid();
  const doc = JSON.parse(raw) as {
    schema: string;
    book: string;
    device: string;
    entries: Revision[];
  };
  if (
    !doc ||
    doc.schema !== schema ||
    !bookId.test(book) ||
    !deviceId.test(device) ||
    doc.book !== book ||
    doc.device !== device ||
    !Array.isArray(doc.entries) ||
    doc.entries.length > 100000
  )
    return invalid();
  const counts = new Map<string, number>();
  return doc.entries.map((r) => {
    const row = validate(r, book);
    const count = (counts.get(row.cfi) ?? 0) + 1;
    if (count > 256) return invalid();
    counts.set(row.cfi, count);
    return row;
  });
}
export function encode(book: string, device: string, entries: Revision[]) {
  const raw = JSON.stringify({ schema, book, device, entries }) + "\n";
  if (new TextEncoder().encode(raw).length > maxBytes)
    throw Error("单本书的高亮数据超过 16 MB，已保留本机记录");
  return raw;
}
function covers(a: Clock, b: Clock) {
  return Object.keys(b).every((k) => (a[k] ?? 0) >= b[k]);
}
const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
// Resolve only *concurrent* writes by time and stable device ID. Delete wins
// against a concurrent recolor. An explicit undo observes and dominates it.
function prefer(a: Revision, b: Revision) {
  return (
    Number(!a.value) - Number(!b.value) ||
    a.time - b.time ||
    order(a.device, b.device) ||
    order(JSON.stringify(a), JSON.stringify(b))
  );
}
export function join(...sources: Revision[][]) {
  const buckets = new Map<string, Revision[]>();
  for (const source of sources)
    for (const r of source) {
      const heads = buckets.get(r.cfi) ?? [];
      if (
        heads.some(
          (h) => covers(h.clock, r.clock) && (!covers(r.clock, h.clock) || prefer(h, r) >= 0),
        )
      )
        continue;
      const keep = heads.filter((h) => !covers(r.clock, h.clock));
      keep.push(r);
      if (keep.length > 256) return invalid();
      buckets.set(r.cfi, keep);
    }
  return [...buckets.values()].flat().sort((a, b) => order(a.cfi, b.cfi) || prefer(a, b));
}
export function initial(book: string, marks: Mark[]) {
  return join(
    marks.map((m) => {
      if (m.book !== book) return invalid();
      return validate({ cfi: m.cfi, clock: {}, time: 0, device: "", value: valueOf(m) }, book);
    }),
  );
}
export function winners(entries: Revision[]) {
  return new Map(entries.map((r) => [r.cfi, r]));
}
type View = Map<string, { color: Color; keys: string[] }>;
export function observe(marks: Mark[], groups: Cache["groups"] = []): View {
  const refs = new Map(groups);
  return new Map(
    marks.map((m) => [m.cfi, { color: m.color, keys: refs.get(m.cfi) ?? [m.cfi] }]),
  );
}
// Only the delta from the last displayed projection constitutes a user edit.
// Missing files, an empty remote folder and incoming records are never deletes.
export function edit(
  book: string,
  device: string,
  entries: Revision[],
  previous: View,
  marks: Mark[],
  now = Date.now(),
) {
  const changes = new Map<string, Value | null>();
  const live = new Map(marks.map((m) => [m.cfi, m]));
  for (const [cfi, old] of previous)
    if (live.get(cfi)?.color !== old.color) for (const key of old.keys) changes.set(key, null);
  for (const m of marks)
    if (previous.get(m.cfi)?.color !== m.color) {
      if (m.book !== book) return invalid();
      changes.set(m.cfi, valueOf(m));
    }
  if (!changes.size) return;
  const clocks = new Map<string, Clock>();
  for (const r of entries)
    if (changes.has(r.cfi)) {
      const clock = clocks.get(r.cfi) ?? {};
      for (const [d, n] of Object.entries(r.clock)) clock[d] = Math.max(clock[d] ?? 0, n);
      clocks.set(r.cfi, clock);
    }
  const next = entries.filter((r) => !changes.has(r.cfi));
  for (const [cfi, value] of changes) {
    const clock = clocks.get(cfi) ?? {};
    clock[device] = (clock[device] ?? 0) + 1;
    next.push(validate({ cfi, clock, device, time: now, value }, book));
  }
  const groups: NonNullable<Cache["groups"]> = [];
  for (const [cfi, old] of previous)
    if (old.keys.length > 1 && live.get(cfi)?.color === old.color) groups.push([cfi, old.keys]);
  return { entries: join(next), groups };
}
type Resolve = (index: number) => Promise<Ranges>;
// A display union is not a new write. Keep its member keys so deleting it
// removes every observed part, without inventing a new event on every device.
export async function project(
  book: string,
  path: string,
  entries: Revision[],
  local: Mark[],
  resolve?: Resolve,
  adjacent = false,
) {
  const byKey = new Map(local.map((m) => [m.cfi, m]));
  const selected = winners(entries);
  const visible = new Map<string, Mark>();
  const chapters = new Map<number, Mark[]>();
  for (const [cfi, r] of selected) {
    const v = r.value;
    if (!v) continue;
    const old = byKey.get(cfi);
    const m: Mark =
      old?.check === v.check && old.text === v.text
        ? old.color === v.color
          ? old
          : { ...old, color: v.color }
        : { ...valueOf(v), book, cfi, path, excerpt: null };
    visible.set(cfi, m);
    if (resolve && m.pending === undefined) {
      const index = Number(cfi.split("/")[2].split("!")[0]) / 2 - 1;
      const list = chapters.get(index) ?? [];
      list.push(m);
      chapters.set(index, list);
    }
  }
  const groups: NonNullable<Cache["groups"]> = [];
  for (const [index, list] of chapters) {
    if (!resolve || list.length < 2) continue;
    try {
      const ranges = await resolve(index);
      const buckets = new Map<string, Span[]>();
      for (const m of list) {
        try {
          const span = ranges.resolve(m);
          if (!span || span.clip.text !== m.text) continue;
          const key = JSON.stringify([m.color, span.clip.chapter, span.clip.section]);
          const a = buckets.get(key) ?? [];
          a.push(span);
          buckets.set(key, a);
        } catch {
          /* Keep unverified legacy ranges separate. */
        }
      }
      for (const spans of buckets.values())
        for (const group of components(spans, ranges, adjacent)) {
          if (group.length < 2) continue;
          const keys = group.map((s) => s.clip.cfi);
          const first = visible.get(keys[0])!;
          const clip = combine(ranges, group);
          const occupied = visible.get(clip.cfi);
          if (occupied && !keys.includes(clip.cfi)) continue;
          const old = byKey.get(clip.cfi);
          const mark =
            occupied ??
            (old?.color === first.color && old.text === clip.text
              ? old
              : { ...clip, id: first.id, color: first.color, excerpt: null });
          for (const key of keys) visible.delete(key);
          visible.set(clip.cfi, mark);
          groups.push([clip.cfi, keys]);
        }
    } catch {
      /* A missing chapter must never be interpreted as a deletion. */
    }
  }
  return { marks: [...visible.values()].sort(compareSource), groups };
}
