// ECDICT CSV is input data only. Nothing from a dictionary is interpreted as
// HTML, a file path, a network resource or a command.
import { list, record } from "./shape.ts";
export type Entry = {
  word: string;
  phonetic: string;
  pos: string;
  translation: string;
  lemma: string;
  extras?: Partial<Record<import("./anki").Extra, string>>;
};
export type Hit = { entry: Entry; base?: Entry };
export type DictionaryInfo = { name: string; count: number; skipped: number; slot: "a" | "b" };
export type Progress = { percent: number; count: number };
type Alias = { word: string; target: string };
type Row = Entry | Alias;

export function spelling(word: string) {
  return word.trim().normalize("NFC").replace(/[’‘]/g, "'").replace(/[‐‑]/g, "-");
}
function key(word: string) {
  return spelling(word).toLowerCase();
}

// A quoted field may span lines or chunks. Keep only one CSV record in memory.
export class CsvReader {
  private mode: "plain" | "quoted" | "end" = "plain";
  private cells: string[] = [];
  private field = "";
  private line = 1;
  private record = 1;
  private cr = false;
  private emit: (cells: string[], line: number) => void;
  constructor(emit: (cells: string[], line: number) => void) {
    this.emit = emit;
  }
  private cell() {
    this.cells.push(this.field);
    this.field = "";
    this.mode = "plain";
    if (this.cells.length > 128) throw Error("词典列数过多，请检查第 " + this.record + " 行");
  }
  private row() {
    this.cell();
    if (this.cells.length !== 1 || this.cells[0].trim()) this.emit(this.cells, this.record);
    this.cells = [];
    this.record = this.line;
  }
  feed(text: string, final = false) {
    for (let i = 0; i < text.length; i++) {
      let c = text[i];
      const skip = this.cr && c === "\n";
      this.cr = c === "\r";
      if (skip) continue;
      if (this.cr) c = "\n";
      if (c === "\n") this.line++;
      if (c === "\0" || this.field.length > 65536)
        throw Error("第 " + this.record + " 行含非法字符或超长字段");
      if (this.mode === "quoted") {
        if (c === '"') this.mode = "end";
        else this.field += c;
      } else if (c === ",") this.cell();
      else if (c === "\n") this.row();
      else if (c === '"' && (this.mode === "end" || !this.field)) {
        if (this.mode === "end") this.field += '"';
        this.mode = "quoted";
      } else if (this.mode === "end" || c === '"') {
        throw Error("第 " + this.record + " 行的 CSV 引号格式有误");
      } else this.field += c;
    }
    if (!final) return;
    if (this.mode === "quoted") throw Error("第 " + this.record + " 行的引号未闭合");
    if (this.field || this.cells.length || this.mode === "end") this.row();
  }
}

export class EcdictReader {
  private header?: string[];
  count = 0;
  skipped = 0;
  csv: CsvReader;
  constructor(put: (row: Row) => void) {
    this.csv = new CsvReader((cells, line) => {
      if (!this.header) {
        this.header = cells.map((s) => s.trim().toLowerCase());
        if (!this.header.includes("word") || !this.header.includes("translation"))
          throw Error("需要 UTF-8 CSV，首行必须包含 word 和 translation 两列");
        if (new Set(this.header).size !== this.header.length) throw Error("词典表头包含重复列");
        return;
      }
      const columns = this.header;
      if (cells.length !== columns.length) throw Error("第 " + line + " 行与表头列数不一致");
      const get = (name: string) => cells[columns.indexOf(name)]?.trim() ?? "";
      const word = get("word");
      if (!word || word.length > 512) throw Error("第 " + line + " 行的 word 为空或过长");
      const translation = get("translation").replace(/\\n/g, "\n");
      let lemma = "";
      for (const item of get("exchange").split("/")) {
        if (item[1] !== ":") continue;
        const form = item.slice(2).trim();
        if (!form || form.length > 512 || key(form) === key(word)) continue;
        if (item[0] === "0") lemma = form;
        else if (translation && "pdi3rts".includes(item[0])) put({ word: form, target: word });
      }
      if (!translation) {
        if (lemma) put({ word, target: lemma });
        this.skipped++;
        return;
      }
      const extras: NonNullable<Entry["extras"]> = {};
      for (const field of [
        "definition",
        "collins",
        "oxford",
        "tag",
        "bnc",
        "frq",
        "exchange",
        "detail",
        "audio",
      ] as const) {
        const value = get(field);
        if (value) extras[field] = value.replace(/\\n/g, "\n");
      }
      put({
        word,
        phonetic: get("phonetic"),
        pos: get("pos"),
        translation,
        lemma,
        ...(Object.keys(extras).length ? { extras } : {}),
      });
      this.count++;
    });
  }
}

// Group rows into small hash buckets. Each batch writes at most 1024 records,
// not a separate IndexedDB request for every headword and every inflection.
function bucket(word: string) {
  let h = 2166136261;
  for (let i = 0; i < word.length; i++) h = Math.imul(h ^ word.charCodeAt(i), 16777619);
  return h & 1023;
}
function done(tx: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? Error("本机词典写入已中止"));
  });
}
function result<T>(req: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? Error("词典存储操作失败"));
  });
}
async function openDatabase(vault: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(vault));
  const name = Array.from(new Uint8Array(bytes), (n) => n.toString(16).padStart(2, "0")).join(
    "",
  );
  const req = indexedDB.open("folio-reader-dictionary-" + name, 1);
  req.onupgradeneeded = () => {
    for (const store of ["meta", "a", "b"]) req.result.createObjectStore(store);
  };
  const db = await result(req);
  db.onversionchange = () => db.close();
  return db;
}

export class Dictionary {
  private connection?: Promise<IDBDatabase>;
  private vault: string;
  private job?: AbortController;
  private closed = false;
  constructor(vault: string) {
    this.vault = vault;
  }
  private db() {
    if (this.closed) throw Error("词典已关闭");
    return (this.connection ??= openDatabase(this.vault));
  }
  async info(): Promise<DictionaryInfo | undefined> {
    const db = await this.db();
    const meta: unknown = await result(
      db.transaction("meta").objectStore("meta").get("active"),
    );
    if (meta === undefined) return;
    if (
      !record(meta) ||
      (meta.slot !== "a" && meta.slot !== "b") ||
      typeof meta.name !== "string" ||
      typeof meta.count !== "number" ||
      typeof meta.skipped !== "number"
    )
      throw Error("本机词典索引损坏，请重新导入。");
    return { name: meta.name, count: meta.count, skipped: meta.skipped, slot: meta.slot };
  }
  get busy() {
    return !!this.job;
  }
  cancel() {
    this.job?.abort();
  }
  close() {
    this.closed = true;
    this.cancel();
    void this.connection?.then(
      (db) => db.close(),
      () => {},
    );
  }
  async remove() {
    if (this.job) throw Error("请先结束当前导入");
    const db = await this.db();
    if (this.job) throw Error("请先结束当前导入");
    const tx = db.transaction(["meta", "a", "b"], "readwrite");
    for (const store of ["meta", "a", "b"]) tx.objectStore(store).clear();
    await done(tx);
  }
  async importFile(file: File, report: (progress: Progress) => void = () => {}) {
    if (this.job) throw Error("已有词典正在导入");
    const job = (this.job = new AbortController());
    const guard = () => {
      if (job.signal.aborted) throw new DOMException("已取消导入", "AbortError");
    };
    try {
      if (!file.size) throw Error("词典文件为空");
      const db = await this.db();
      const previous = await this.info();
      const slot = previous?.slot === "a" ? "b" : "a";
      const clear = () => {
        const tx = db.transaction(slot, "readwrite");
        tx.objectStore(slot).clear();
        return done(tx);
      };
      await clear();
      try {
        const buffer = new Map<number, Row[]>();
        let rows = 0,
          batch = 0;
        const parser = new EcdictReader((row) => {
          const id = bucket(key(row.word));
          let group = buffer.get(id);
          if (!group) buffer.set(id, (group = []));
          group.push(row);
          rows++;
        });
        const decoder = new TextDecoder("utf-8", { fatal: true });
        const step = 256 * 1024;
        for (let start = 0; start < file.size; start += step) {
          guard();
          const end = Math.min(file.size, start + step);
          const bytes = await file.slice(start, end).arrayBuffer();
          guard();
          let text: string;
          try {
            text = decoder.decode(bytes, { stream: end < file.size });
          } catch {
            throw Error("无法读取词典，请使用 UTF-8 编码的 CSV 文件");
          }
          parser.csv.feed(text, end === file.size);
          if (rows >= 24000 || end === file.size) {
            const tx = db.transaction(slot, "readwrite");
            for (const [id, group] of buffer) tx.objectStore(slot).put(group, [id, batch]);
            await done(tx);
            buffer.clear();
            rows = 0;
            batch++;
          }
          report({
            percent: Math.min(99, Math.floor((end / file.size) * 100)),
            count: parser.count,
          });
        }
        guard();
        if (!parser.count) throw Error("没有可用的中文释义，原词典已保留");
        const info: DictionaryInfo = {
          name: file.name,
          count: parser.count,
          skipped: parser.skipped,
          slot,
        };
        // Commit the new pointer and retire the old index in the same transaction.
        const tx = db.transaction(["a", "b", "meta"], "readwrite");
        tx.objectStore("meta").put(info, "active");
        if (previous) tx.objectStore(previous.slot).clear();
        const abort = () => {
          try {
            tx.abort();
          } catch {
            /* already committed */
          }
        };
        job.signal.addEventListener("abort", abort, { once: true });
        await done(tx);
        return info;
      } catch (error) {
        if (!this.closed) await clear().catch(() => {});
        throw error;
      }
    } finally {
      this.job = undefined;
    }
  }
  async lookup(query: string): Promise<Hit | null | undefined> {
    const db = await this.db();
    const info = await this.info();
    if (!info) return undefined;
    const find = async (word: string) => {
      const id = bucket(key(word));
      const range = IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER]);
      const store = db.transaction(info.slot).objectStore(info.slot);
      const groups: unknown = await result(store.getAll(range));
      if (!list(groups) || !groups.every(list)) throw Error("本机词典索引损坏，请重新导入。");
      const rows = groups.flat();
      if (
        !rows.every(
          (r): r is Row =>
            record(r) &&
            typeof r.word === "string" &&
            ("target" in r
              ? typeof r.target === "string"
              : ["translation", "phonetic", "pos", "lemma"].every(
                  (k) => typeof r[k] === "string",
                )),
        )
      )
        throw Error("本机词典内容损坏，请重新导入。");
      return matchRows(rows, word);
    };
    const { entry, alias } = await find(query);
    const baseWord = entry?.lemma || (!entry && (alias || spelling(query).replace(/'s$/i, "")));
    const base =
      baseWord && key(baseWord) !== key(query) ? (await find(baseWord)).entry : undefined;
    if (entry) return { entry, base };
    return base ? { entry: base } : null;
  }
}

export function matchRows(rows: Row[], query: string) {
  const wanted = key(query);
  let entry: Entry | undefined,
    alias: string | undefined,
    best = 0;
  for (const row of rows) {
    if (key(row.word) !== wanted) continue;
    if ("target" in row) {
      alias ??= row.target;
      continue;
    }
    const score =
      row.word === query
        ? 4
        : spelling(row.word) === spelling(query)
          ? 3
          : row.word === wanted
            ? 2
            : 1;
    if (score > best) {
      best = score;
      entry = row;
    }
  }
  return { entry, alias };
}
