export const protocol = "folio-reader";
export const colors = ["honey", "mint", "sky", "rose"] as const;
export type Color = (typeof colors)[number];
export type Locator = {
  book: string;
  path: string;
  cfi: string;
  check: string;
  offset?: number;
  section?: string;
};
export type Clip = Locator & { text: string; title: string; chapter: string };
export type Mark = Clip & {
  id: string;
  color: Color;
  pending?: string;
  // Missing on pre-1.17 marks. null explicitly means no automatic excerpt.
  excerpt?: { path: string; id: string } | null;
};
export type RecordBook = {
  path: string;
  highlightCache?: import("./highlights.ts").Cache;
  note?: string;
  mergeAdjacent?: boolean;
  automaticFolder?: string;
  marks: Mark[];
  position?: { index: number; ratio: number };
};
export type Library = {
  version: 2;
  auto: boolean;
  syncDelete: boolean;
  merge: boolean;
  autoTranslations?: Record<string, string>;
  folder: string;
  size: number;
  serif: boolean;
  pages: boolean;
  adaptive: boolean;
  night?: boolean;
  books: Record<string, RecordBook>;
};
export function defaults(): Library {
  return {
    version: 2,
    auto: true,
    syncDelete: true,
    merge: true,
    folder: "",
    size: 19,
    serif: false,
    pages: false,
    adaptive: true,
    books: {},
  };
}
export function loadLibrary(
  previous?: Library | (Omit<Library, "version"> & { version: 1 }),
): Library {
  if (!previous) return defaults();
  if (previous.version !== 1 && previous.version !== 2)
    throw Error("Folio 数据版本不兼容，请更新插件");
  const data = Object.assign(defaults(), previous, { version: 2 as const });
  if (previous.adaptive === undefined && previous.pages) data.adaptive = false;
  if (previous.version === 1) {
    data.auto = true;
    if (data.folder === "阅读笔记") data.folder = "";
  }
  return data;
}
export function defaultPath(path: string, title: string, folder = "") {
  const dir = folder || path.slice(0, Math.max(0, path.lastIndexOf("/")));
  if (dir && !localPath(dir)) throw Error("请设置有效的仓库内摘录目录");
  const stem = safeName(
    title.trim() || path.slice(path.lastIndexOf("/") + 1).replace(/\.epub$/i, ""),
  );
  return (dir ? dir + "/" : "") + stem + " - 摘录.md";
}
// A pending path belongs to the original highlight, even after a manual rebind.
// Only automatic targets can fall back to a different filename.
export function noteTarget(b: RecordBook, folder: string, path = b.note ?? "") {
  const automatic = !path || (path === b.note && b.automaticFolder !== undefined);
  return { path, automatic, folder };
}
export function matchesNote(text: string, book: string) {
  return extracts(text).some((item) => item.loc.book === book);
}
export function localPath(s: string) {
  return (
    !!s &&
    !/[:\\]/.test(s) &&
    !Array.from(s).some((c) => c.charCodeAt(0) < 32) &&
    s.split("/").every((p) => p && p !== "." && p !== "..")
  );
}
export function moved(path: string, old: string, next: string) {
  return path === old || path.startsWith(old + "/") ? next + path.slice(old.length) : path;
}
export async function fingerprint(bytes: ArrayBuffer) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}
// The file digest identifies the edition. This extra checksum detects an incorrectly resolved range.
export function checksum(text: string) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return (hash >>> 0).toString(16);
}
// Obsidian can consume "path" as an absolute path while routing an OS URI,
// before our protocol handler runs. Only store the vault-relative EPUB here.
export function link({ book, path, cfi, check, offset, section }: Locator) {
  return (
    "obsidian://" +
    protocol +
    "?" +
    new URLSearchParams({
      v: "1",
      book,
      epub: path,
      cfi,
      check,
      ...(offset === undefined ? {} : { offset: String(offset) }),
      ...(section ? { section } : {}),
    })
      .toString()
      .replace(/\+/g, "%20")
  );
}
export function parseLink(args: Record<string, string>): Locator {
  const { v, book, cfi, check } = args;
  const path = args.epub ?? args.path;
  if (
    v !== "1" ||
    (args.epub !== undefined && args.path !== undefined) ||
    !/^[a-f0-9]{64}$/.test(book) ||
    !localPath(path) ||
    !/\.epub$/i.test(path) ||
    !/^[a-f0-9]{1,8}$/.test(check) ||
    !cfi ||
    cfi.length > 4096 ||
    !/^epubcfi\(\/\d+\/\d+!\/[\d/]+,\/[\d/]+:\d+,\/[\d/]+:\d+\)$/.test(cfi)
  )
    throw Error("原文链接不完整或格式不受支持");
  return {
    book,
    path,
    cfi,
    check,
    ...(/^\d+(?:-\d+)?$/.test(args.section) ? { section: args.section } : {}),
    ...(/^\d{1,10}$/.test(args.offset) ? { offset: Number(args.offset) } : {}),
  };
}
function escapeText(s: string) {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/[\\*_\x60~[\]{}|#$^!=]/g, "\\$&");
}
// Keep chapter names available even when a quote is copied without its H2.
function excerptLink(url: string, chapter: string) {
  return url + "&" + new URLSearchParams({ chapter }).toString().replace(/\+/g, "%20");
}
// The link and its checksum cover only the original selection. Keep the block ID at
// the end of the quote, and repeat it in a native Obsidian comment before the translation.
function translatedQuote(
  original: string,
  id: string | undefined,
  translation: string,
  eol: string,
) {
  const key = id ?? "manual-" + crypto.randomUUID();
  if (!/^[\w-]+$/.test(key)) throw Error("摘录标识无效");
  if (!translation.trim()) throw Error("请输入译文");
  const lines = escapeText(translation.trim())
    .replace(/%/g, "&#37;")
    .split(/\r\n?|\n/)
    .map((line) => {
      const plain = line
        .trimStart()
        .replace(
          /^(?:[-+]|\d{1,9}[.)])(?=\s|$)|^-{3,}$/,
          (token) => token.slice(0, -1) + "\\" + token.slice(-1),
        );
      return plain ? "> " + plain : ">";
    });
  return (
    original +
    " %%folio-tr:" +
    key +
    "%%" +
    eol +
    ">" +
    eol +
    lines.join(eol) +
    " ^folio-" +
    key
  );
}
// Only for Folio-generated strings. Quote bodies escape "&" and URI values
// are percent-encoded, so only the generated parameter can match.
function withLegacyPath(generated: string) {
  return generated.replace("&epub=", "&path=");
}
export function portableLink(href: string) {
  if (!href.startsWith("obsidian://" + protocol + "?") || !href.includes("&path=")) return href;
  const params = new URL(href).searchParams;
  if (params.has("epub") || params.getAll("path").length !== 1) return href;
  try {
    parseLink(Object.fromEntries(params));
    return href.replace("&path=", "&epub=");
  } catch {
    return href;
  }
}
export function quote(c: Clip, id?: string, translation?: string) {
  const text = escapeText(c.text.trim())
    .split(/\r?\n/)
    .map((s) => "> " + s)
    .join("\n");
  const original = text + " [↩](" + excerptLink(link(c), c.chapter) + ")";
  return translation === undefined
    ? original + (id ? " ^folio-" + id : "")
    : translatedQuote(original, id, translation, "\n");
}
// Keep the exact pre-1.15.2 representation for pending translation receipts.
export function legacySourceQuote(c: Clip, id?: string) {
  return withLegacyPath(quote(c, id));
}
function matchesSource(raw: string, c: Clip, id?: string) {
  const text = raw.replace(/\r\n/g, "\n");
  const expected = quote(c, id);
  return text === expected || text === withLegacyPath(expected);
}
// Use the numeric spine step and full range start. Older links have no text offset.
function cfiKey(cfi: string) {
  const [parent, start, end] = cfi.slice(8, -1).split(",");
  const numbers = (s: string) => s.split(/[!/:]/).filter(Boolean).map(Number);
  return { from: numbers(parent + start), to: numbers(parent + end) };
}
function compareSteps(a: number[], b: number[]) {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return a.length - b.length;
}
export function compareSource(a: Locator, b: Locator) {
  const x = cfiKey(a.cfi),
    y = cfiKey(b.cfi);
  const chapter = x.from[1] - y.from[1];
  if (chapter) return chapter;
  if (a.offset !== undefined && b.offset !== undefined && a.offset !== b.offset)
    return a.offset - b.offset;
  return compareSteps(x.from, y.from) || compareSteps(x.to, y.to);
}
function chapterText(name: string) {
  return escapeText(name.trim().replace(/\s+/g, " "));
}
function legacyChapter(escaped: string) {
  // Undo exactly one layer of the Markdown escaping used in 1.0–1.2.
  return escaped
    .replace(/\\([\\*_\x60~[\]{}|#$^!=])/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}
function chapterKey(loc: Locator, heading: string) {
  return (loc.section ?? String(cfiKey(loc.cfi).from[1])) + ":" + heading;
}
export type Extract = {
  start: number;
  end: number;
  urlStart: number;
  url: string;
  raw: string;
  loc: Locator;
  heading: string;
  key: string;
  id?: string;
  bilingual: boolean;
  pair?: { original: string; translation: string };
};
// Decode only the escapes emitted by quote() and translatedQuote(). Do not
// render Markdown or follow links in an edited translation.
function quoteText(text: string) {
  return text
    .replace(/^> ?/gm, "")
    .replace(/\r\n/g, "\n")
    .replace(/\\([\\*_\x60~[\]{}|#$^!=+.)-])/g, "$1")
    .replace(/&#37;/g, "%")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .trim();
}
// Parse a whole Markdown quote before accepting a footer. A damaged pair or
// a quoted comment must never leave a movable prefix ending at the backlink.
function* quoteBlocks(note: string) {
  let start = -1,
    end = 0,
    fence = "",
    front = false;
  for (const m of note.matchAll(/[^\n]*\n|[^\n]+$/g)) {
    const line = m[0].replace(/\r?\n$/, ""),
      at = m.index;
    if (start !== -1 && !line.startsWith(">")) {
      yield { start, end };
      start = -1;
    }
    if (at === 0 && line === "---") {
      front = true;
      continue;
    }
    if (front) {
      if (/^(---|\.\.\.)\s*$/.test(line)) front = false;
      continue;
    }
    if (fence) {
      if (line.trim().startsWith(fence)) fence = "";
      continue;
    }
    const opening = /^ {0,3}(\x60{3,}|~{3,})/.exec(line);
    if (opening) {
      fence = opening[1];
      continue;
    }
    if (line.startsWith(">")) {
      if (start === -1) start = at;
      end = at + line.length;
    }
  }
  if (start !== -1) yield { start, end };
}
export function extracts(note: string, readPairs = false, identicalCopies = false) {
  const out: Extract[] = [];
  const seen = new Map<string, string>();
  const ambiguous = new Set<string>();
  for (const { start, end } of quoteBlocks(note)) {
    const block = note.slice(start, end);
    if (/^>[^ \r\n]/m.test(block)) continue;
    const found =
      / \[(?:↩|返回原文)\]\((obsidian:\/\/folio-reader\?[^)\s]+)\)((?: \^folio-([\w-]+)| %%folio-tr:([\w-]+)%%)?[ \t]*)$/m.exec(
        block,
      );
    if (!found) continue;
    try {
      const [, url, suffix, singleId, pairId] = found;
      const lineStart = block.lastIndexOf("\n", found.index) + 1;
      let body = block.slice(0, found.index);
      const tail = block.slice(found.index + found[0].length);
      const reserved =
        /%%folio-tr:| \^folio-[\w-]+[ \t]*$|(?<!\\)\]\(obsidian:\/\/folio-reader\?/m;
      if (reserved.test(body)) continue;
      let translation = "";
      if (pairId) {
        const separator = /^\r?\n> *\r?\n> /.exec(tail);
        const finish = / \^folio-([\w-]+)[ \t]*$/.exec(tail);
        if (!separator || finish?.[1] !== pairId) continue;
        const translated = tail.slice(separator[0].length, finish.index);
        if (!translated.trim() || reserved.test(translated)) continue;
        if (readPairs) translation = quoteText("> " + translated);
      } else if (tail) continue;
      const params = new URL(url).searchParams;
      const loc = parseLink(Object.fromEntries(params));
      let chapter = params.get("chapter") ?? "";
      // Only old standalone footers have a separator line and no inline body.
      // A middle dot or blank paragraph inside an inline excerpt belongs to the text.
      const before = body.slice(lineStart);
      const legacy = !params.has("chapter") && /^> .+? · (.+) ·$/.exec(before);
      if (before === ">" || legacy) {
        body = body.slice(0, lineStart);
        const separator = /\r?\n>\r?\n$/.exec(body);
        if (!separator) continue;
        if (legacy) chapter = legacyChapter(legacy[1]);
        body = body.slice(0, separator.index);
      } else if (!params.has("chapter") || !before.slice(2).trim()) {
        continue;
      }
      const target = legacy ? excerptLink(url, chapter) : url;
      const raw = body + " [↩](" + target + ")" + suffix + tail;
      const heading = chapterText(chapter) || "章节 " + cfiKey(loc.cfi).from[1] / 2;
      const id = pairId ?? singleId;
      if (id) {
        if (seen.has(id) && (!identicalCopies || seen.get(id) !== block)) ambiguous.add(id);
        seen.set(id, block);
      }
      out.push({
        start,
        end,
        urlStart: start + found.index + found[0].indexOf(url),
        url,
        raw,
        loc,
        heading,
        key: chapterKey(loc, heading),
        id,
        bilingual: !!pairId,
        ...(translation ? { pair: { original: quoteText(body), translation } } : {}),
      });
    } catch {
      /* Leave edited or incomplete links intact. */
    }
  }
  return out.filter((item) => !item.id || !ambiguous.has(item.id));
}
// Explicit, undoable repair of one note. Keep every byte outside the URL,
// including legacy labels, line endings, block IDs and user-edited translations.
export function repairExcerptLinks(note: string) {
  let result = "",
    at = 0,
    count = 0;
  for (const { urlStart, url } of extracts(note)) {
    const next = portableLink(url);
    if (next === url) continue;
    result += note.slice(at, urlStart) + next;
    at = urlStart + url.length;
    count++;
  }
  return { text: result + note.slice(at), count };
}
// Only exact chapter headings immediately above Folio quotes belong to the list.
// Custom headings, free text, code fences and excerpts from another book delimit it.
export function sectionStart(note: string, item: Extract) {
  let end = item.start;
  while (end > 0 && /\s/.test(note[end - 1])) end--;
  const start = note.lastIndexOf("\n", end - 1) + 1;
  return note.slice(start, end) === "## " + item.heading ? start : item.start;
}
export function sortExcerpts(note: string, book?: string) {
  const items = extracts(note);
  const eol = note.includes("\r\n") ? "\r\n" : "\n";
  let result = "",
    at = 0;
  for (let i = 0; i < items.length; ) {
    const first = items[i];
    const start = sectionStart(note, first);
    let j = i + 1;
    while (
      j < items.length &&
      items[j].loc.book === first.loc.book &&
      !note.slice(items[j - 1].end, sectionStart(note, items[j])).trim()
    )
      j++;
    if (!book || first.loc.book === book) {
      const ordered = items.slice(i, j).sort((a, b) => compareSource(a.loc, b.loc));
      const parts: string[] = [];
      let lastKey = "";
      for (const item of ordered) {
        if (item.key !== lastKey) parts.push("## " + item.heading);
        parts.push(item.raw);
        lastKey = item.key;
      }
      result += note.slice(at, start) + parts.join(eol + eol);
      at = items[j - 1].end;
    }
    i = j;
  }
  return result + note.slice(at);
}

export function addTranslation(note: string, item: Extract, translation: string) {
  if (item.bilingual) throw Error("这条摘录已有译文，请直接在笔记中编辑");
  const eol = note.includes("\r\n") ? "\r\n" : "\n";
  const original = item.raw.replace(/(?: \^folio-[\w-]+)?[ \t]*$/, "");
  const updated = translatedQuote(original, item.id, translation, eol);
  return sortExcerpts(
    note.slice(0, item.start) + updated + note.slice(item.end),
    item.loc.book,
  );
}

// For delayed writes compare the actual Markdown, not the parser's normalized
// legacy footer. Even a second, damaged copy of the same block ID is ambiguous.
export function intactSource(note: string, source: Mark) {
  const ids = note.matchAll(/\^folio-([\w-]+)/g);
  let count = 0;
  for (const match of ids) if (match[1] === source.id && ++count > 1) return;
  if (!count) return;
  const item = extracts(note).find((entry) => entry.id === source.id);
  if (!item || item.bilingual) return;
  const raw = note.slice(item.start, item.end);
  if (matchesSource(raw, source, source.id)) return item;
}

export function backfill(note: string, source: Mark, translation: string) {
  const item = intactSource(note, source);
  if (!item) return;
  // Insertion already sorted the excerpts. Only patch this exact block so a
  // later edit elsewhere in the note cannot be reordered by a network reply.
  const eol = note.includes("\r\n") ? "\r\n" : "\n";
  const original = item.raw.slice(0, -(" ^folio-" + source.id).length);
  const pair = translatedQuote(original, source.id, translation, eol);
  return note.slice(0, item.start) + pair + note.slice(item.end);
}

export function insertExcerpt(
  note: string,
  c: Clip,
  id?: string,
  cursor?: number,
  translation?: string,
) {
  const items = extracts(note).filter((item) => item.loc.book === c.book);
  const eol = note.includes("\r\n") ? "\r\n" : "\n";
  const matches = items.filter((item) => (id && item.id === id) || item.loc.cfi === c.cfi);
  if (translation !== undefined) {
    // A manual translation can complete one intact, identical original. Never
    // guess between copies, overwrite edits, or replace a different locator.
    if (matches.length > 1)
      throw Error("找到多条相同位置的摘录，请在笔记中指定要添加译文的那条");
    const existing = matches[0];
    if (existing) {
      if (existing.bilingual) throw Error("这条摘录已有译文，请直接在笔记中编辑");
      if (!matchesSource(existing.raw, c, existing.id))
        throw Error("原文或回链已修改，请在笔记中手动添加译文");
      return addTranslation(note, existing, translation);
    }
    const url = link(c);
    if (note.includes(url) || note.includes(withLegacyPath(url)))
      throw Error("检测到不完整或有歧义的摘录，请检查原文和译文边界");
  } else if (id && matches.length) return sortExcerpts(note, c.book);
  const last = items.at(-1);
  const same = items
    .filter((item) => item.key === chapterKey(c, chapterText(c.chapter)))
    .at(-1);
  // A newly opened target often starts at offset zero, before its title or front matter.
  // Reuse an existing chapter when present. Otherwise prefer the current excerpt list.
  const near =
    same ??
    (cursor === undefined
      ? last
      : (items.find((it) => cursor >= sectionStart(note, it) && cursor <= it.end) ??
        items.find((it) => cursor < it.start && !note.slice(cursor, it.start).trim()) ??
        (last && (cursor === 0 || (cursor >= last.end && !note.slice(last.end, cursor).trim()))
          ? last
          : undefined)));
  let pos = near?.end ?? cursor ?? note.length;
  // Never split another book's quote or an unrecognized pair at the caret.
  if (!near && cursor !== undefined) {
    const header =
      /^(?:---\r?\n[\s\S]*?^(?:---|\.\.\.)[ \t]*(?:\r?\n|$))?(?:\s*# [^\n]*(?:\n|$))?/m.exec(
        note,
      );
    if (header) pos = Math.max(pos, header[0].length);
    for (const block of quoteBlocks(note)) {
      if (block.start < cursor && cursor < block.end) {
        pos = block.end;
        break;
      }
    }
  }
  const before = note.slice(0, pos),
    after = note.slice(pos);
  const pad = (s: string) =>
    s.length === 0 || s.startsWith(eol + eol) ? "" : s.startsWith(eol) ? eol : eol + eol;
  const lead =
    before.endsWith(eol + eol) || !before ? "" : before.endsWith(eol) ? eol : eol + eol;
  return sortExcerpts(
    before +
      lead +
      quote(c, id, translation).replace(/\n/g, eol) +
      (after ? (after.trim() ? pad(after) : "") : eol) +
      after,
    c.book,
  );
}
export function appendOnce(note: string, mark: Mark) {
  return insertExcerpt(note, mark, mark.id);
}
export function safeName(name: string) {
  const clean = name
    .replace(/[\\/:*?"<>|#[\]^\p{Cc}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 100)
    .replace(/[. ]+$/, "");
  return !clean || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(clean)
    ? "书摘 " + clean
    : clean;
}
export function resolvePath(base: string, href: string) {
  if (!href || /^(?:[a-z][\w+.-]*:|[\\/])/i.test(href.trim())) return;
  try {
    const url = new URL(
      href,
      "https://epub.invalid/" + base.split("/").map(encodeURIComponent).join("/"),
    );
    if (url.origin !== "https://epub.invalid") return;
    const path = decodeURIComponent(url.pathname.slice(1));
    if (localPath(path)) return { path, anchor: decodeURIComponent(url.hash.slice(1)) };
  } catch {
    return;
  }
}
