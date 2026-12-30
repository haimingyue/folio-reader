import { parseLink } from "./core.ts";

export type ResumeMode = "ask" | "auto";
export type Position = { index: number; ratio: number; cfi?: string; check?: string };
export type Visit = Position & { time: number; chapter: string };
export type Visits = Record<string, Visit>;
export type ProgressFile = { device: string; name: string; books: Visits };
export type RemoteVisit = Visit & { device: string; name: string };
const schema = "folio-reader/progress/v1";
const invalid = () => {
  throw Error("阅读进度格式不正确");
};
export const fileLimit = 4 * 1024 * 1024;
export const deviceFile = /^[a-f0-9]{32}\.json$/;
export function displayName(value: string, device: string) {
  const clean = value.replace(/\s+/g, " ").trim();
  if (clean.length > 40) throw Error("设备名称最多 40 个字符");
  return clean || "设备 " + device.slice(0, 6);
}
export function readVisit(book: string, v: Visit): Visit {
  if (
    !/^[0-9a-f]{64}$/.test(book) ||
    !v ||
    !Number.isSafeInteger(v.index) ||
    v.index < 0 ||
    v.index > 1000000 ||
    !Number.isFinite(v.ratio) ||
    v.ratio < 0 ||
    v.ratio > 1 ||
    !Number.isSafeInteger(v.time) ||
    v.time <= 0 ||
    typeof v.chapter !== "string" ||
    v.chapter.length > 256
  )
    return invalid();
  const { index, ratio, time, chapter, cfi, check } = v;
  const result = { index, ratio, time, chapter };
  if (cfi === undefined && check === undefined) return result;
  if (typeof cfi !== "string" || typeof check !== "string") return invalid();
  parseLink({ v: "1", book, epub: "position.epub", cfi, check });
  if (Number(cfi.split("/")[2].split("!")[0]) !== 2 * index + 2) return invalid();
  return { ...result, cfi, check };
}
export function readVisits(raw: string, device: string): ProgressFile {
  if (raw.length > fileLimit || !/^[a-f0-9]{32}$/.test(device)) return invalid();
  const doc = JSON.parse(raw) as ProgressFile & { schema: string };
  if (
    !doc ||
    doc.schema !== schema ||
    doc.device !== device ||
    typeof doc.name !== "string" ||
    !doc.books ||
    typeof doc.books !== "object" ||
    Array.isArray(doc.books)
  )
    return invalid();
  const books: Visits = {};
  for (const [hash, item] of Object.entries(doc.books)) books[hash] = readVisit(hash, item);
  return { device, name: displayName(doc.name, device), books };
}
export function writeVisits(device: string, name: string, books: Visits) {
  const out: Visits = {};
  for (const hash of Object.keys(books).sort()) out[hash] = readVisit(hash, books[hash]);
  const text =
    JSON.stringify({ schema, device, name: displayName(name, device), books: out }) + "\n";
  if (new TextEncoder().encode(text).length > fileLimit) throw Error("进度文件超过 4 MiB");
  return text;
}
export function newerVisits(left: Visits, right: Visits) {
  const out = { ...left };
  for (const [book, v] of Object.entries(right))
    if (!out[book] || v.time > out[book].time) out[book] = v;
  return out;
}
export function samePosition(a: Position | undefined, b: Position) {
  if (!a || a.index !== b.index) return false;
  return a.cfi && b.cfi
    ? a.cfi === b.cfi && a.check === b.check
    : Math.abs(a.ratio - b.ratio) < 0.001;
}
export function latestVisit(
  files: ProgressFile[],
  device: string,
  book: string,
  chapters: number,
  after: number,
  now = Date.now(),
) {
  let best: RemoteVisit | undefined;
  for (const f of files) {
    if (f.device === device) continue;
    const v = f.books[book];
    if (!v || v.index >= chapters || v.time <= after || v.time > now + 300000) continue;
    if (!best || v.time > best.time || (v.time === best.time && f.device > best.device))
      best = { ...v, name: f.name, device: f.device };
  }
  return best;
}
