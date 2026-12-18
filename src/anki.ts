import { request } from "node:http";
import * as timers from "node:timers";
import { list, record } from "./shape.ts";

export const defaultEndpoint = "http://127.0.0.1:8765";
export const kindLabel = {
  main: "主卡片",
  phrase: "短语卡片",
  word: "生词本",
  sentence: "句子卡",
};
export type Kind = keyof typeof kindLabel;
export type Draft = {
  kind: Kind;
  front: string;
  back: string;
  example: string;
  exampleTranslation?: string;
  image?: string;
  lemma?: string;
  extras?: Partial<Record<Extra, string>>;
  emphasis?: number;
  phonetic: string;
  pos: string;
  title: string;
  chapter: string;
  link: string;
};
export const fields = {
  front: "正面",
  back: "背面",
  phonetic: "音标",
  pos: "词性",
  example: "例句",
  source: "来源",
  image: "Image",
  times: "Times",
};
export const extras = {
  definition: "英文释义",
  collins: "柯林斯星级",
  oxford: "牛津 3000",
  tag: "词典标签",
  bnc: "BNC 词频",
  frq: "词频",
  exchange: "词形变化",
  detail: "扩展",
  audio: "音频标识",
};
export type Extra = keyof typeof extras;
export type Field = keyof typeof fields | Extra;
export type Mapping = Record<
  "front" | "back" | "example" | "phonetic" | "pos" | "source",
  string
> &
  Partial<Record<Field, string>>;
export type Target = {
  deck: string;
  model: string;
  map: Mapping;
  book: boolean;
  chapter: boolean;
  link: boolean;
  bookTag: boolean;
  tags: string;
  omit: Partial<Record<Field, boolean>>;
  count: boolean;
  reset: boolean;
};
export type Config = { endpoint: string } & Record<Kind, Target>;
export type Catalog = { decks: string[]; models: string[]; version: number };

export function fieldList(kind: Kind): Field[] {
  switch (kind) {
    case "main":
      return ["front", "example", "source", "image", "times"];
    case "phrase":
      return ["front", "example", "back", "source"];
    case "word":
      return [
        "front",
        "back",
        "phonetic",
        "pos",
        "example",
        "source",
        "image",
        ...(Object.keys(extras) as Extra[]),
      ];
    case "sentence":
      return ["front", "back", "example", "source"];
  }
}
export function requiredField(kind: Kind, field: Field) {
  return (
    field === "front" ||
    (kind === "main" || kind === "phrase" ? field === "example" : field === "back")
  );
}
export function canMerge(kind: Kind, field: Field) {
  return (
    (kind === "word" || kind === "sentence") &&
    ["phonetic", "pos", "example", "source"].includes(field)
  );
}

function match(list: string[], choices: string[]) {
  for (const choice of choices) {
    const exact = list.find((x) => x.trim().toLowerCase() === choice.toLowerCase());
    if (exact) return exact;
  }
  return "";
}
export function suggest(kind: Kind, names: string[]): Mapping {
  const map: Mapping = { front: "", back: "", phonetic: "", pos: "", example: "", source: "" };
  const term = kind === "main" || kind === "word";
  map.front =
    match(
      names,
      term
        ? ["word", "term", "单词", "词条", "front", "正面"]
        : kind === "phrase"
          ? ["phrase", "短语", "front", "正面"]
          : ["sentence", "text", "句子", "原文", "front", "正面", "phrase", "短语"],
    ) || (kind === "main" ? "" : names[0] || "");
  const rest = names.filter((n) => n !== map.front);
  if (kind === "main" || kind === "phrase") {
    map.example = match(rest, [
      "Example",
      "Examples",
      "例句",
      "所在句",
      ...(kind === "phrase" ? ["Back", "背面"] : []),
    ]);
    if (kind === "main") {
      map.times = match(rest, ["Times", "次数"]);
      map.image = match(rest, ["Image", "图片"]);
    } else
      map.back = match(
        rest.filter((x) => x !== map.example),
        ["Meaning", "Reason", "Translation", "释义", "解释", "Back", "背面"],
      );
    return map;
  }
  map.back =
    match(rest, [
      "translation",
      "meaning",
      "翻译",
      "译文",
      "释义",
      "中文",
      "definition",
      "解释",
      "back",
      "背面",
      "答案",
    ]) || (names.length === 2 ? rest[0] : "");
  const extra = rest.filter((n) => n !== map.back);
  map.example = match(extra, [
    "example",
    "examples",
    ...(term ? ["sentence"] : []),
    "context",
    "例句",
    "所在句",
    "例句原文",
  ]);
  map.source = match(extra, ["source", "来源", "出处", "reference"]);
  if (term) {
    map.phonetic = match(extra, ["phonetic", "phonetics", "ipa", "音标"]);
    map.pos = match(extra, ["pos", "part of speech", "词性"]);
    const image = match(extra, ["image", "图片"]);
    if (image) map.image = image;
    for (const k of Object.keys(extras) as Extra[]) {
      const n = match(extra, [k, extras[k]]);
      if (n) map[k] = n;
    }
  }
  return map;
}
export function readConfig(raw: unknown): Config {
  const saved = raw as Partial<Config> | undefined;
  const target = (kind: Kind): Target => {
    const data = saved?.[kind];
    const string = (v: unknown) => (typeof v === "string" ? v : "");
    const map = suggest(kind, []);
    const omit: Target["omit"] = {};
    for (const field of fieldList(kind)) {
      map[field] = string(data?.map?.[field]);
      if (canMerge(kind, field) && data?.omit?.[field] === true && !map[field])
        omit[field] = true;
    }
    const main = kind === "main";
    return {
      deck: string(data?.deck),
      model: string(data?.model),
      map,
      omit,
      tags: string(data?.tags),
      book: data?.book === true || (!data && main),
      chapter: data?.chapter === true,
      link: data?.link === true || (!data && main),
      bookTag: data?.bookTag === true,
      count: main && data?.count !== false,
      reset: main && data?.reset === true,
    };
  };
  return {
    endpoint: typeof saved?.endpoint === "string" ? saved.endpoint : defaultEndpoint,
    main: target("main"),
    phrase: target("phrase"),
    word: target("word"),
    sentence: target("sentence"),
  };
}
export function defaultsFor(kind: Kind, catalog: Catalog) {
  const preferred = {
    main: ["COCA30000"],
    word: ["生词本", "单词", "Vocabulary", "Word"],
    phrase: ["短语", "Book Club Phrase", "Phrase", "Phrases"],
    sentence: ["句子", "Sentences", "Sentence"],
  }[kind];
  const fallback = kind === "main" ? [] : ["Basic", "基础", "基本", "基本型"];
  return {
    deck:
      match(catalog.decks, preferred) ||
      (kind !== "main" && catalog.decks.length === 1 ? catalog.decks[0] : ""),
    model:
      match(catalog.models, [...preferred, ...fallback]) ||
      (kind !== "main" && catalog.models.length === 1 ? catalog.models[0] : ""),
  };
}
export function validate(
  target: Target,
  catalog: Catalog,
  names: string[],
  kind: Kind = "word",
) {
  if (!catalog.decks.includes(target.deck)) throw Error("请从本机 Anki 选择有效牌组。");
  if (!catalog.models.includes(target.model)) throw Error("请选择有效的笔记类型。");
  const map = target.map;
  const used = fieldList(kind)
    .map((f) => map[f])
    .filter((v): v is string => !!v);
  if (
    fieldList(kind).some((f) => requiredField(kind, f) && !map[f]) ||
    used.some((v) => !names.includes(v))
  )
    throw Error("字段缺失或已更名，请检查字段映射。");
  if (new Set(used).size !== used.length) throw Error("不同内容不能映射到同一个字段。");
  if (kind !== "main" && map.front !== names[0])
    throw Error("请将正面映射到首字段「" + names[0] + "」，Anki 通过它查重。");
}

export function html(text: string) {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/\[/g, "&#91;")
    .replace(/\{/g, "&#123;")
    .replace(/\r\n?|\n/g, "<br>");
}
export function exampleHTML(d: Draft) {
  const i = d.emphasis,
    text = d.example;
  if (i === undefined || !d.front || text.slice(i, i + d.front.length) !== d.front)
    return html(text);
  return (
    html(text.slice(0, i)) +
    "<b>" +
    html(d.front) +
    "</b>" +
    html(text.slice(i + d.front.length))
  );
}
export function tagsFor(target: Target, title: string) {
  const tags = target.tags
    .trim()
    .split(/[\s,，]+/)
    .filter(Boolean);
  if (target.bookTag) {
    const slug = title
      .normalize("NFKC")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, "-")
      .replace(/^-|-$/g, "");
    if (slug) tags.push("folio::" + slug);
  }
  return [...new Set(tags)];
}
export function sourceText(d: Draft, t: Target) {
  return [t.book && d.title, t.chapter && d.chapter].filter(Boolean).join(" · ");
}
export function provenance(d: Draft, t: Target) {
  return [
    html(sourceText(d, t)),
    t.link &&
      d.link.startsWith("obsidian://folio-reader?") &&
      '<a href="' + html(d.link) + '">↩</a>',
  ]
    .filter(Boolean)
    .join(" ");
}
export function imageHTML(d: Draft, t: Target) {
  const name = d.image?.trim();
  if (!name) return "";
  if (!t.map.image) throw Error("请先映射 Image 字段，或清空图片名。");
  if (!/^[\p{L}\p{N}._ -]+\.(?:png|gif|webp|jpe?g)$/iu.test(name) || name.includes(".."))
    throw Error("只能填写 Anki 媒体库已有的图片文件名。");
  return '<img src="' + html(name) + '">';
}
export function copyText(d: Draft, t: Target) {
  return [
    d.front,
    d.kind === "word" && d.phonetic,
    d.kind === "word" && d.pos,
    d.kind !== "main" && d.back,
    d.example,
    d.exampleTranslation,
    d.image,
    sourceText(d, t),
    t.link && d.link,
    tagsFor(t, d.title).join(" "),
  ]
    .filter(Boolean)
    .join("\n");
}
export function makeNote(d: Draft, t: Target) {
  if (d.kind === "main" || d.kind === "phrase") throw Error("请先核对目标笔记。");
  if (!d.front.trim() || !d.back.trim())
    throw Error("请填写正面和背面。可以直接手填释义或译文。");
  const values = Object.create(null) as Record<string, string>;
  const back: string[] = [];
  const part = (field: Field, value: string) => {
    if (!value || t.omit[field]) return;
    const name = t.map[field];
    if (name) values[name] = value;
    else back.push(value);
  };
  values[t.map.front] = html(d.front.trim());
  if (d.kind === "word") {
    part("phonetic", html(d.phonetic.trim()));
    part("pos", html(d.pos.trim()));
  }
  back.push(html(d.back.trim()));
  if (d.example.trim())
    part(
      "example",
      [exampleHTML(d), html(d.exampleTranslation?.trim() || "")].filter(Boolean).join("<br>"),
    );
  part("source", provenance(d, t));
  if (d.kind === "word") {
    if (d.image?.trim()) part("image", imageHTML(d, t));
    for (const key of Object.keys(extras) as Extra[]) {
      const name = t.map[key],
        value = d.extras?.[key];
      if (name && value) values[name] = html(value);
    }
  }
  values[t.map.back] = back.join("<br>");
  return {
    deckName: t.deck,
    modelName: t.model,
    fields: values,
    tags: tagsFor(t, d.title),
    options: { allowDuplicate: false },
  };
}
export type Note = ReturnType<typeof makeNote>;

export function localAddress(value: string) {
  const m = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):(\d{1,5})\/?$/i.exec(value.trim());
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 65535)
    throw Error("仅支持本机 AnkiConnect 地址，例如 " + defaultEndpoint);
  return "http://" + (m[1] === "[::1]" ? "[::1]" : "127.0.0.1") + ":" + Number(m[2]);
}

const reads = [
  "version",
  "deckNames",
  "modelNames",
  "modelFieldNames",
  "canAddNotesWithErrorDetail",
  "findNotes",
  "notesInfo",
  "cardsInfo",
] as const;
type ReadAction = (typeof reads)[number];
type WriteAction = "updateNoteFields" | "addTags" | "forgetCards" | "unsuspend" | "addNote";
type Action = ReadAction | WriteAction;
type Authorize = () => Promise<() => boolean>;
class Rejected extends Error {}
class Duplicate extends Rejected {}
const unavailable = "无法连接本机 AnkiConnect，请打开 Anki，确认插件和端口后重新连接。";
const invalid = "AnkiConnect 返回值异常，请检查插件版本。";
export function post(
  address: string,
  key: string,
  action: Action,
  params: object,
  timeout = 7000,
): Promise<unknown> {
  const url = localAddress(address);
  const body = JSON.stringify({ action, version: 6, params, ...(key ? { key } : {}) });
  return new Promise((resolve, reject) => {
    const fail = (msg: string) => reject(Error(msg));
    const req = request(
      url,
      {
        method: "POST",
        agent: false,
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body),
        },
      },
      (res) => {
        if (res.statusCode !== 200) {
          res.destroy();
          fail(unavailable);
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("error", () => fail(unavailable));
        res.on("data", (chunk: Buffer) => {
          if ((size += chunk.length) > 2 * 1024 * 1024) {
            res.destroy();
            fail(invalid);
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => {
          try {
            const reply: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
            if (!record(reply)) return fail(invalid);
            if (typeof reply?.error === "string" && reply.error) {
              if (/duplicate|重复/i.test(reply.error)) return reject(new Duplicate("重复笔记"));
              const msg = /key|unauthorized|authentication/i.test(reply.error)
                ? "请检查 AnkiConnect 密钥。"
                : "AnkiConnect 拒绝请求，请检查插件版本、笔记类型和字段。";
              return reject(new Rejected(msg));
            }
            if (reply?.error !== null || !("result" in reply)) return fail(invalid);
            resolve(reply.result);
          } catch {
            fail(invalid);
          }
        });
      },
    );
    const timer = timers.setTimeout(() => {
      fail("本机 AnkiConnect 响应超时。");
      req.destroy();
    }, timeout);
    req.on("close", () => timers.clearTimeout(timer));
    req.on("error", () => fail(unavailable));
    req.end(body);
  });
}
function names(raw: unknown): string[] {
  if (!list(raw) || !raw.every((x): x is string => typeof x === "string" && x.length > 0))
    throw Error(invalid);
  return raw;
}
export class AnkiClient {
  readonly call: (action: ReadAction, params?: object) => Promise<unknown>;
  private readonly write: (action: WriteAction, params: object) => Promise<unknown>;
  private readonly authorize?: Authorize;
  constructor(endpoint: string, key = "", transport = post, authorize?: Authorize) {
    const url = localAddress(endpoint);
    this.authorize = authorize;
    this.call = (action, params = {}) => {
      if (!reads.includes(action)) throw Error("仅允许只读操作。");
      return transport(url, key, action, params);
    };
    this.write = (action, params) => transport(url, key, action, params);
  }
  // One live authorization per confirmed operation. Never attached to a preview
  // or retained for the next card, including after a successful send.
  async beginWrite(alive: () => boolean) {
    if (!this.authorize) throw Error("请先登录 Books-Club 并验证会员。");
    const valid = await this.authorize();
    const guard = () => {
      if (!alive() || !valid()) throw Error("会员验证已失效，请重新核对。");
    };
    guard();
    return {
      guard,
      send: (action: WriteAction, params: object) => {
        guard();
        return this.write(action, params);
      },
    };
  }
  async catalog(): Promise<Catalog> {
    const version = await this.call("version");
    if (typeof version !== "number" || version < 6)
      throw Error("请使用支持 API v6 的 AnkiConnect。");
    const decks = names(await this.call("deckNames"));
    const models = names(await this.call("modelNames"));
    return { version, decks, models };
  }
  async fields(modelName: string) {
    return names(await this.call("modelFieldNames", { modelName }));
  }
  async check(note: Note) {
    const result = await this.call("canAddNotesWithErrorDetail", { notes: [note] });
    if (
      !list(result) ||
      result.length !== 1 ||
      !record(result[0]) ||
      typeof result[0].canAdd !== "boolean"
    )
      throw Error(invalid);
    if (result[0].canAdd) return "clear";
    if (typeof result[0].error === "string" && /duplicate|重复/i.test(result[0].error))
      return "duplicate";
    throw Error("Anki 无法生成卡片，请检查模板、必填字段和牌组。");
  }
  async send(d: Draft, t: Target, alive: () => boolean) {
    const note = makeNote(d, t);
    const catalog = await this.catalog();
    if (!catalog.models.includes(t.model)) throw Error("笔记类型已变化，请重新连接。");
    validate(t, catalog, await this.fields(t.model), d.kind);
    return this.add(note, alive);
  }
  async add(note: Note, alive: () => boolean) {
    if (!alive()) return "cancelled";
    if ((await this.check(note)) === "duplicate") return "duplicate";
    if (!alive()) return "cancelled";
    const writer = await this.beginWrite(alive);
    try {
      const id = await writer.send("addNote", { note });
      if (!Number.isSafeInteger(id) || Number(id) <= 0) throw Error(invalid);
      return "added";
    } catch (e) {
      if (e instanceof Duplicate) return "duplicate";
      if (e instanceof Rejected) throw e;
      // Keep the exact submitted payload for a read-only check, even if the draft changes.
      return { verify: () => this.check(note) };
    }
  }
}
