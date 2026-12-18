import {
  type AnkiClient,
  type Draft,
  type Target,
  type Note,
  exampleHTML,
  provenance,
  imageHTML,
  html,
  tagsFor,
  validate,
} from "./anki.ts";
import { list, record } from "./shape.ts";

type Existing = {
  id: number;
  key: string;
  fields: Record<string, string>;
  tags: string[];
  cards: number[];
};
export type Plan = {
  label: string;
  changes: string[];
  reset: boolean;
  commit: (
    alive: () => boolean,
  ) => Promise<
    Awaited<ReturnType<AnkiClient["add"]>> | "updated" | { inspect: () => Promise<string> }
  >;
};
const invalid = "无法核对 Anki 的笔记或卡片，请刷新后重试。";
function ids(value: unknown): number[] {
  if (
    !list(value) ||
    !value.every((n): n is number => typeof n === "number" && Number.isSafeInteger(n) && n > 0)
  )
    throw Error(invalid);
  return [...new Set(value)].sort((a, b) => a - b);
}
function normalized(s: string) {
  return s.normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();
}
function plain(s: string) {
  // Treat all Anki content as text. Never mount card HTML in the renderer.
  return s
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#(?:39|x27);|&apos;/gi, "'")
    .replace(/&#91;/g, "[")
    .replace(/&#123;/g, "{")
    .replace(/&amp;/g, "&");
}
function quote(s: string) {
  return '"' + s.replace(/[\\*"_]/g, (c) => "\\" + c) + '"';
}
function parse(raw: unknown, t: Target, expected: number[]): Existing[] {
  if (!list(raw) || raw.length !== expected.length) throw Error(invalid);
  return raw.map((value) => {
    if (
      !record(value) ||
      typeof value.noteId !== "number" ||
      !expected.includes(value.noteId) ||
      value.modelName !== t.model ||
      !record(value.fields) ||
      !list(value.tags) ||
      !value.tags.every((v): v is string => typeof v === "string")
    )
      throw Error(invalid);
    const fields = Object.create(null) as Record<string, string>;
    for (const name of Object.values(t.map)) {
      if (!name) continue;
      const f = value.fields[name];
      if (!record(f) || typeof f.value !== "string") throw Error(invalid);
      fields[name] = f.value;
    }
    return {
      id: value.noteId,
      key: plain(fields[t.map.front]),
      fields,
      tags: [...value.tags].sort(),
      cards: ids(value.cards),
    };
  });
}
async function find(client: AnkiClient, t: Target, d: Draft) {
  const terms = [d.front.trim()];
  if (d.kind === "main" && d.lemma?.trim() && normalized(d.lemma) !== normalized(d.front))
    terms.push(d.lemma.trim());
  for (const term of terms) {
    const query = [
      quote("deck:" + t.deck),
      quote("note:" + t.model),
      quote(t.map.front + ":" + term),
    ].join(" ");
    const notes = ids(await client.call("findNotes", { query }));
    if (!notes.length) continue;
    if (notes.length > 40) throw Error("匹配结果过多，请缩小牌组或检查查找字段。");
    const matches = parse(await client.call("notesInfo", { notes }), t, notes).filter(
      (n) => normalized(n.key) === normalized(term),
    );
    if (!matches.length) continue;
    // Anki deck searches also include children. Accept only cards in the selected deck.
    const cards = matches.flatMap((n) => n.cards);
    if (!cards.length) throw Error(invalid);
    const result = await client.call("cardsInfo", { cards });
    if (!list(result) || result.length !== cards.length) throw Error(invalid);
    const local = new Set<number>();
    for (const card of result) {
      if (
        !record(card) ||
        typeof card.cardId !== "number" ||
        typeof card.deckName !== "string" ||
        !matches.some((n) => n.id === card.note && n.cards.includes(Number(card.cardId)))
      )
        throw Error(invalid);
      if (card.deckName === t.deck) local.add(card.cardId);
    }
    const exact = matches.filter((n) => n.cards.some((id) => local.has(id)));
    if (exact.length > 1) throw Error("找到多条同名单词或短语，请在 Anki 中核对。未批量修改。");
    if (exact.length === 1) {
      const note = exact[0];
      note.cards = note.cards.filter((id) => local.has(id));
      return note;
    }
  }
  return undefined;
}
function lines(existing: string) {
  return existing
    .split(/<br\s*\/?>|<\/?(?:div|p|li)\b[^>]*>|\r?\n/gi)
    .map((x) => normalized(plain(x)))
    .filter(Boolean);
}
function alreadyPresent(existing: string, text: string, title?: string) {
  // Compare whole lines including manually pasted multi-line examples.
  const wanted = lines(html(text)).join("\n");
  const body = "\n" + lines(existing).join("\n") + "\n";
  const suffixes = title ? ["", "-" + normalized(title), " - " + normalized(title)] : [""];
  return suffixes.some((suffix) => body.includes("\n" + wanted + suffix + "\n"));
}
function append(old: string, addition: string) {
  return old.trim() ? old + "<br><br>" + addition : addition;
}
function nextCount(old: string) {
  const raw = plain(old).trim();
  if (!/^\d*$/.test(raw) || !Number.isSafeInteger(Number(raw) + 1))
    throw Error("Times 不是有效次数。请修正原值或取消遇词计数。");
  return String(Number(raw) + 1);
}
function changesFor(d: Draft, t: Target, n?: Existing) {
  const fields = Object.create(null) as Record<string, string>;
  const main = d.kind === "main",
    map = t.map;
  const before = (key: string) => n?.fields[key] ?? "";
  const summary: string[] = [];
  const source = provenance(d, t);
  const old = before(map.example);
  let examples = old;
  const isNew = !!d.example.trim() && !alreadyPresent(old, d.example, d.title);
  if (!main && d.back.trim()) {
    const field = map.back || map.example;
    if (!alreadyPresent(before(field), d.back)) {
      const meaning = append(before(field), html(d.back.trim()));
      if (map.back) fields[field] = meaning;
      else examples = meaning;
      summary.push("补充释义到 " + field);
    }
  }
  if (isNew) {
    const example = [
      exampleHTML(d),
      html(d.exampleTranslation?.trim() || ""),
      !map.source && source,
    ]
      .filter(Boolean)
      .join("<br>");
    examples = append(examples, example);
    summary.push("追加例句到 " + map.example);
    if (main && t.count && map.times) {
      fields[map.times] = nextCount(before(map.times));
      summary.push(map.times + " 变为 " + fields[map.times]);
    }
  }
  if (examples !== old) fields[map.example] = examples;
  if (source && map.source && !before(map.source).includes(source)) {
    fields[map.source] = append(before(map.source), source);
    summary.push("追加来源到 " + map.source);
  }
  if (main && d.image?.trim()) {
    const image = imageHTML(d, t);
    if (map.image && !before(map.image).includes(image)) {
      fields[map.image] = append(before(map.image), image);
      summary.push("追加图片到 " + map.image);
    }
  }
  const tags = tagsFor(t, d.title).filter(
    (tag) => !n?.tags.some((existing) => normalized(tag) === normalized(existing)),
  );
  if (tags.length) summary.push("添加标签 " + tags.join("、"));
  const reset = main && isNew && t.reset;
  if (reset) summary.push("将遗忘并激活 " + String(n?.cards.length) + " 张卡，重置复习进度");
  return { fields, tags, summary, reset };
}

export async function prepare(client: AnkiClient, draft: Draft, target: Target): Promise<Plan> {
  const d = { ...draft },
    t = { ...target, map: { ...target.map } };
  if (d.kind !== "main" && d.kind !== "phrase") throw Error("请使用新增笔记流程。");
  const main = d.kind === "main";
  if (!d.front.trim() || /[\r\n]/.test(d.front)) throw Error("请输入单行的单词或短语。");
  if (main && !d.example.trim()) throw Error("请填写要追加的所在句。");
  if (!main && !d.back.trim() && !d.example.trim()) throw Error("请填写短语释义或例句。");
  const check = async () => {
    const catalog = await client.catalog();
    validate(t, catalog, await client.fields(t.model), d.kind);
    return find(client, t, d);
  };
  const n = await check();
  if (main && !n)
    throw Error("未找到该单词或其原形。请检查牌组和 Word 字段，或切换到「生词本」新增。");
  const { fields, tags, summary, reset } = changesFor(d, t, n);
  if (!n) {
    const note: Note = {
      deckName: t.deck,
      modelName: t.model,
      fields: { [t.map.front]: html(d.front.trim()), ...fields },
      tags,
      options: { allowDuplicate: false },
    };
    return {
      label: "新增短语 · " + d.front,
      changes: summary,
      reset: false,
      commit: async (alive) => {
        if (await check()) throw Error("已出现同名短语，请重新核对。");
        return client.add(note, alive);
      },
    };
  }
  if (!summary.length) throw Error("已有相同内容，已跳过。没有增加次数或改变复习进度。");
  const label = "更新 " + n.key + " · 笔记 " + n.id;
  return {
    label,
    changes: summary,
    reset,
    commit: async (alive) => {
      if (!alive()) return "cancelled";
      const writer = await client.beginWrite(alive);
      const current = await check();
      if (JSON.stringify(current) !== JSON.stringify(n))
        throw Error("目标笔记已变化，请重新核对后发送。");
      if (!alive()) return "cancelled";
      writer.guard();
      let step = "字段";
      const inspect = async () => {
        const saved = await find(client, t, d);
        if (saved?.id !== n.id) return "未找到原笔记，请到 Anki 核对。";
        const ok = Object.entries(fields).every(
          ([name, value]) => saved.fields[name] === value,
        );
        const tagged = tags.every((tag) =>
          saved.tags.some((v) => normalized(v) === normalized(tag)),
        );
        return (
          (ok ? "目标字段已写入。" : "部分字段未确认。") +
          (tagged ? "" : "标签未完全写入。") +
          (reset ? "请在 Anki 核对复习状态，未再次执行遗忘。" : "") +
          "请核对后再操作。"
        );
      };
      try {
        if (Object.keys(fields).length)
          await writer.send("updateNoteFields", { note: { id: n.id, fields } });
        step = "标签";
        if (tags.length && alive())
          await writer.send("addTags", { notes: [n.id], tags: tags.join(" ") });
        if (!alive()) return "cancelled";
        step = "写入核对";
        const saved = await find(client, t, d);
        if (
          saved?.id !== n.id ||
          JSON.stringify(saved.cards) !== JSON.stringify(n.cards) ||
          Object.entries(fields).some(([name, value]) => saved.fields[name] !== value) ||
          tags.some((tag) => !saved.tags.some((v) => normalized(v) === normalized(tag)))
        )
          throw Error(invalid);
        if (reset && alive()) {
          step = "遗忘";
          const outcome = await writer.send("forgetCards", { cards: n.cards });
          if (outcome === false) throw Error(invalid);
          step = "激活";
          if (alive()) await writer.send("unsuspend", { cards: n.cards });
        }
        return "updated";
      } catch {
        return { inspect: async () => "上次在「" + step + "」步骤中断。" + (await inspect()) };
      }
    },
  };
}
