import { Modal, Notice } from "obsidian";
import {
  AnkiClient,
  defaultsFor,
  fieldList,
  requiredField,
  canMerge,
  kindLabel,
  extras,
  type Extra,
  fields,
  localAddress,
  readConfig,
  suggest,
  validate,
  copyText,
  makeNote,
  sourceText,
  tagsFor,
  type Config,
  type Draft,
  type Kind,
  type Field,
  type Catalog,
} from "./anki";
import type Folio from "./main";
import type { Clip } from "./core";
import { explanation } from "./cloud";
import { prepare, type Plan } from "./ankiUpdate";
import { part, sound } from "./lexicon";

const storage = "folio-reader.anki.v1";
type Session = { endpoint: string; key: string };

function button(parent: HTMLElement, text: string, action: () => void | Promise<void>) {
  const el = parent.createEl("button", { text });
  el.onclick = () => {
    void action();
  };
  return el;
}
function label(parent: HTMLElement, text: string) {
  const el = parent.createEl("label", { cls: "folio-anki-label" });
  el.createSpan({ text });
  return el;
}
function input(
  parent: HTMLElement,
  text: string,
  value: string,
  change: (v: string) => void,
  rows = 0,
) {
  const wrap = label(parent, text);
  const el = rows
    ? wrap.createEl("textarea", { attr: { rows } })
    : wrap.createEl("input", { type: "text" });
  el.setAttribute("aria-label", text);
  el.value = value;
  el.oninput = () => change(el.value);
  return el;
}
function select(
  parent: HTMLElement,
  text: string,
  values: string[],
  value: string,
  change: (v: string) => void,
  empty = "请选择",
) {
  const el = label(parent, text).createEl("select", {
    cls: "dropdown",
    attr: { "aria-label": text },
  });
  if (empty) el.createEl("option", { text: empty, value: "" });
  if (value && !values.includes(value))
    el.createEl("option", { text: "已失效 · " + value, value, attr: { disabled: "" } });
  for (const v of values) el.createEl("option", { text: v, value: v });
  el.value = value;
  el.onchange = () => change(el.value);
  return el;
}
export class AnkiModal extends Modal {
  private config: Config;
  private kind: Kind;
  private client?: AnkiClient;
  private catalog?: Catalog;
  private fieldsByModel = new Map<string, string[]>();
  private plan?: Plan;
  private verify?: () => Promise<string>;
  private busy = false;
  private closed = false;
  private address!: HTMLInputElement;
  private key!: HTMLInputElement;
  private connection!: HTMLDetailsElement;
  private state!: HTMLElement;
  private targetEl!: HTMLElement;
  private tabs!: HTMLElement;
  private editorEl!: HTMLElement;
  private summary!: HTMLElement;
  private form!: HTMLFieldSetElement;
  private confirm!: HTMLButtonElement;
  private save!: HTMLButtonElement;
  private account!: HTMLButtonElement;
  private duplicate!: HTMLButtonElement;
  private readonly authTask = new AbortController();
  private membershipError = false;
  private edited = new Set<string>();
  private dirty = new Set<Kind>();
  private preferred = false;
  private exampleTask?: AbortController;
  private exampleField?: HTMLInputElement | HTMLTextAreaElement;
  private exampleLine?: HTMLElement;
  private exampleMessage = "";

  constructor(
    private host: Folio,
    private session: Session,
    private draft: Draft | undefined,
    private clip: Clip | undefined,
    private release: () => void,
  ) {
    super(host.app);
    this.config = readConfig(this.app.loadLocalStorage(storage));
    this.kind = draft?.kind ?? "main";
    if (draft?.kind === "word" && this.config.main.deck) this.kind = "main";
  }
  get target() {
    return this.config[this.kind];
  }
  get names() {
    return this.fieldsByModel.get(this.target.model) ?? [];
  }
  get updating() {
    return this.kind === "main" || this.kind === "phrase";
  }
  onOpen() {
    const d = this.draft,
      root = this.contentEl;
    this.modalEl.addClass("folio-anki");
    this.setTitle(d ? "发送到 Anki" : "配置 Anki 制卡");
    this.form = root.createEl("fieldset");
    this.connection = this.form.createEl("details");
    this.connection.createEl("summary", { text: "本机 AnkiConnect" });
    this.connection.open = !d;
    const row = this.connection.createDiv("folio-anki-row");
    this.address = input(row, "本机地址", this.config.endpoint, () => {
      this.key.value = "";
      this.invalidate();
    }) as HTMLInputElement;
    this.key = input(
      row,
      "密钥（可选，仅本次会话）",
      this.session.endpoint === this.config.endpoint ? this.session.key : "",
      () => this.invalidate(),
    ) as HTMLInputElement;
    this.key.type = "password";
    this.key.autocomplete = "off";
    this.connection.createDiv({
      cls: "setting-item-description",
      text: "AnkiConnect 仅限本机。查找时只读，发送和更新需在线核验 Books-Club VIP 或 SVIP。",
    });
    const connect = this.form.createDiv("folio-anki-connect");
    this.state = connect.createSpan({ attr: { role: "status", "aria-live": "polite" } });
    this.account = button(connect, "Books-Club", () => this.host.manageClub());
    this.account.addClass("folio-anki-account");
    this.account.title = "仅发送和更新卡片需要 VIP 或 SVIP。登录和验证不上传卡片。";
    button(connect, "重新连接", () => this.connect());
    if (!d) {
      const prefs = this.form.createDiv("folio-anki-options");
      const label = prefs.createEl("label");
      const toggle = label.createEl("input", { type: "checkbox" });
      toggle.checked = this.host.autoExamples;
      label.createSpan({ text: "制卡时自动翻译例句" });
      toggle.onchange = () => {
        try {
          this.host.autoExamples = toggle.checked;
        } catch {
          toggle.checked = !toggle.checked;
          this.status("无法保存自动翻译设置。", true);
        }
      };
      prefs.createSpan({
        cls: "setting-item-description",
        text: "优先用已有译文。缺失时发送所在句至已配置的翻译服务，可能计费。此开关即时生效。",
      });
    }
    this.tabs = this.form.createDiv(d ? "folio-anki-tabs" : "folio-anki-groups");
    this.editorEl = this.form.createDiv();
    this.targetEl = this.form.createDiv("folio-anki-target");
    this.summary = this.form.createDiv("folio-anki-summary");
    const footer = root.createDiv("folio-anki-footer");
    if (d)
      button(footer, "复制草稿", async () => {
        try {
          await navigator.clipboard.writeText(copyText(d, this.target));
          new Notice("已复制制卡草稿");
        } catch {
          new Notice("剪贴板不可用，请手动复制草稿。");
        }
      });
    this.save = button(footer, d ? "保存为默认" : "保存配置", () => this.remember());
    button(footer, d ? "取消" : "关闭", () => this.close());
    this.confirm = button(footer, "确认发送到 Anki", () => this.submit());
    this.duplicate = button(footer, "查重", () => this.checkDuplicate());
    footer.insertBefore(this.duplicate, this.confirm);
    this.confirm.hidden = !d;
    (d ? this.confirm : this.save).addClass("mod-cta");
    this.form.addEventListener("input", () => this.clearPlan());
    this.form.addEventListener("change", () => this.clearPlan());
    this.targetEl.addEventListener("input", () => this.dirty.add(this.kind));
    this.targetEl.addEventListener("change", () => this.dirty.add(this.kind));
    this.renderKinds();
    if (d) {
      this.lookup(d);
      if (d.example.trim() && !d.exampleTranslation?.trim() && d.kind !== "sentence")
        void this.translateExample(false);
    }
    this.connect();
  }
  private renderKinds() {
    const d = this.draft;
    this.tabs.empty();
    const choices: Kind[] = !d
      ? ["main", "phrase", "word", "sentence"]
      : this.kind === "main" || this.kind === "word"
        ? ["main", "word"]
        : ["phrase", "sentence"];
    for (const k of choices) {
      const b = button(this.tabs, kindLabel[k], () => {
        if (this.busy || this.verify) return;
        if (this.kind === k) {
          if (!d) {
            this.targetEl.hidden = !this.targetEl.hidden;
            b.setAttribute("aria-expanded", String(!this.targetEl.hidden));
          }
          return;
        }
        this.preferred = true;
        this.kind = k;
        this.plan = undefined;
        this.renderKinds();
        this.loadFields();
      });
      const active = this.kind === k;
      b.setAttribute("aria-label", kindLabel[k]);
      b.setAttribute(d ? "aria-pressed" : "aria-expanded", String(active));
      if (!d) {
        const preset = this.catalog && defaultsFor(k, this.catalog);
        b.createSpan({ text: this.config[k].deck || preset?.deck || "未设置" });
        if (active) {
          this.targetEl.hidden = false;
          this.tabs.appendChild(this.targetEl);
        }
      }
    }
    if (d) {
      d.kind = this.kind;
      this.editor(d);
    }
    this.preview();
  }
  private editor(d: Draft) {
    const active = this.exampleField;
    const selection =
      active && active.ownerDocument.activeElement === active
        ? ([active.selectionStart, active.selectionEnd] as const)
        : undefined;
    this.editorEl.empty();
    const parent = this.editorEl;
    const field = (
      el: HTMLElement,
      k: "front" | "back" | "example" | "pos" | "phonetic" | "exampleTranslation" | "image",
      name: string,
      rows = 0,
    ) => {
      return input(
        el,
        name,
        d[k] ?? "",
        (v) => {
          this.edited.add(k);
          d[k] = v;
          if (k === "exampleTranslation" || k === "example") {
            this.cancelExample();
            if (k === "example" && !this.edited.has("exampleTranslation")) {
              d.exampleTranslation = "";
              if (this.exampleField) this.exampleField.value = "";
            }
            this.exampleStatus(
              k === "example"
                ? "所在句已修改，请核对译文。"
                : v.trim()
                  ? "已手动编辑。"
                  : "已清空，不会自动回填。",
            );
          }
          if (k === "example" || k === "front") d.emphasis = undefined;
          if (k === "front") {
            d.lemma = undefined;
            d.extras = undefined;
          }
        },
        rows,
      );
    };
    const main = this.kind === "main",
      word = this.kind === "word",
      sentence = this.kind === "sentence";
    field(
      parent,
      "front",
      sentence ? "原文" : this.kind === "phrase" ? "短语" : "单词",
      sentence ? 3 : 0,
    );
    if (main) {
      parent.createDiv({
        cls: "setting-item-description",
        text:
          "按 Word 查找已有卡片。保留原有释义和音标。" +
          (d.lemma && d.lemma !== d.front ? "未命中时尝试原形 " + d.lemma + "。" : ""),
      });
    } else {
      field(parent, "back", sentence ? "译文或个人解释" : "释义", 2).placeholder =
        "可手动输入或修改";
    }
    if (!sentence || d.example) {
      field(parent, "example", "所在句", 2);
      this.exampleField = field(parent, "exampleTranslation", "例句译文（可选）", 2);
      this.exampleField.placeholder = "可直接输入或修改译文";
      this.exampleLine = parent.createDiv({
        cls: "folio-anki-translation",
        attr: { "aria-live": "polite" },
      });
      this.exampleStatus(this.exampleMessage);
      if (selection) {
        this.exampleField.focus({ preventScroll: true });
        this.exampleField.setSelectionRange(...selection);
      }
    }
    if (word) {
      const row = parent.createDiv("folio-anki-row");
      field(row, "phonetic", "音标");
      field(row, "pos", "词性");
      const data = d.extras;
      if (data) {
        const details = parent.createEl("details");
        details.createEl("summary", { text: "词典扩展字段 · 仅发送已映射项" });
        for (const k of Object.keys(extras) as Extra[]) {
          if (data[k])
            input(
              details,
              extras[k],
              data[k],
              (value) => {
                data[k] = value;
              },
              k === "definition" ? 2 : 0,
            );
        }
      }
    }
    if (main || word) {
      const details = parent.createEl("details");
      details.createEl("summary", { text: "附加图片（可选）" });
      field(details, "image", "Anki 媒体库中的图片文件名").placeholder =
        "例如 strategy.png，不会下载或上传图片";
    }
  }
  private exampleStatus(message: string) {
    this.exampleMessage = message;
    const line = this.exampleLine;
    if (!line || this.closed) return;
    line.empty();
    line.createSpan({ text: message });
    if (this.exampleTask) {
      button(line, "取消翻译", () => {
        this.cancelExample();
        this.exampleStatus("已取消，可手填或重新翻译。");
      });
    } else if (this.draft?.example.trim() && !this.draft.exampleTranslation?.trim()) {
      const p = this.host.cloud.current();
      if (p && this.host.cloud.hasKey(p)) {
        const b = button(line, "翻译例句", () => this.translateExample(true));
        b.title = "把当前所在句发送到 " + p.endpoint + "，可能产生费用";
      }
    }
  }
  private cancelExample() {
    this.exampleTask?.abort();
    this.exampleTask = undefined;
    this.ready();
  }
  private async translateExample(manual: boolean) {
    const d = this.draft,
      clip = this.clip;
    if (
      !d ||
      !clip ||
      this.closed ||
      this.exampleTask ||
      this.verify ||
      !d.example.trim() ||
      d.exampleTranslation?.trim()
    )
      return;
    this.clearPlan();
    const task = (this.exampleTask = new AbortController());
    const text = d.example;
    const active = () =>
      this.exampleTask === task && !this.closed && d.example === text && !task.signal.aborted;
    this.ready();
    this.exampleStatus("正在查找已有译文…");
    let message = "未找到可用译文，可手动填写。";
    try {
      const result = await this.host.examples.resolve(
        clip,
        text,
        task.signal,
        (source, sentence, signal) => this.host.exampleFromNotes(source, sentence, signal),
        this.host.automatic,
        this.host.cloud,
        manual || this.host.autoExamples,
        (status) => {
          if (active()) this.exampleStatus(status);
        },
      );
      if (!active()) return;
      if (result) {
        d.exampleTranslation = result.text;
        if (this.exampleField) this.exampleField.value = result.text;
        this.edited.delete("exampleTranslation");
        message =
          { excerpt: "已带入双语摘录译文", memory: "已带入已有译文", cloud: "已翻译所在句" }[
            result.source
          ] + "，可修改。";
      } else {
        const p = this.host.cloud.current();
        if (!p || !this.host.cloud.hasKey(p)) message = "翻译服务未配置或缺少密钥，可手填。";
        else if (!manual && !this.host.autoExamples)
          message = "自动翻译已关闭，可手填或单独翻译。";
      }
    } catch (e) {
      message = explanation(e) + " 可手填或重试。";
    } finally {
      if (active()) {
        this.exampleTask = undefined;
        this.exampleStatus(message);
        this.ready();
      }
    }
  }
  private lookup(d: Draft) {
    if (d.kind !== "word" && d.kind !== "main") return;
    const original = d.front;
    void this.host.dictionary
      .lookup(original)
      .then((hit) => {
        if (
          !hit ||
          this.closed ||
          this.form.disabled ||
          this.plan ||
          this.verify ||
          this.edited.has("front") ||
          d.front !== original
        )
          return;
        const e = hit.entry;
        d.lemma = hit.base?.word || e.lemma || e.word;
        if (!d.back && !this.edited.has("back")) d.back = e.translation;
        if (!this.edited.has("phonetic")) d.phonetic = sound(e);
        if (!this.edited.has("pos")) d.pos = part(e);
        if (e.extras) {
          d.extras = {};
          for (const k of Object.keys(extras) as Extra[]) {
            const value = e.extras[k];
            if (typeof value === "string" && value) d.extras[k] = value;
          }
        }
        this.editor(d);
      })
      .catch(() => {
        /* Manual entry works without a dictionary. */
      });
  }
  private options() {
    const t = this.target;
    let container = this.targetEl;
    if (!this.draft && this.kind === "main") {
      const details = this.targetEl.createEl("details");
      details.createEl("summary", { text: "来源、标签与复习选项" });
      container = details;
    }
    const wrap = container.createDiv("folio-anki-options");
    const options: ["book" | "chapter" | "link" | "bookTag" | "count" | "reset", string][] = [
      ["book", "书名"],
      ["chapter", "章节"],
      ["link", "本机回链"],
      ["bookTag", "书名标签"],
    ];
    if (this.kind === "main")
      options.push(["count", "遇词次数 +1"], ["reset", "遗忘并重新激活"]);
    for (const [name, text] of options) {
      const el = wrap.createEl("label");
      const box = el.createEl("input", { type: "checkbox" });
      box.checked = t[name];
      el.createSpan({ text });
      box.onchange = () => {
        t[name] = box.checked;
        this.preview();
      };
      if (name === "reset") el.addClass("folio-anki-warning");
    }
    input(wrap, "附加标签", t.tags, (v) => {
      t.tags = v;
      this.preview();
    }).placeholder = "用空格分隔";
  }
  private preview() {
    const t = this.target,
      d = this.draft;
    this.summary.empty();
    if (!d) {
      this.summary.setText("保存已修改的配置。仅在本机当前仓库生效，密钥不会写入配置。");
      return;
    }
    const source = [
      !t.omit.source && sourceText(d, t),
      !t.omit.source && t.link ? "↩ 含仓库相对路径" : "",
      tagsFor(t, d.title).join("  "),
    ].filter(Boolean);
    this.summary.setText(source.join(" · ") || "不附带书名、章节、回链或标签");
    this.summary.title = t.link && !t.omit.source ? d.link : "";
    if (this.plan) {
      const panel = this.summary.createDiv("folio-anki-plan");
      panel.createEl("strong", { text: this.plan.label + " · " + t.deck });
      panel.createDiv({ text: this.plan.changes.join("，") });
      if (this.plan.reset) panel.addClass("folio-anki-warning");
    }
  }
  private status(message: string, error = false) {
    this.state.setText(message);
    this.state.toggleClass("is-error", error);
    if (!error) this.membershipError = false;
  }
  accountChanged() {
    if (this.closed) return;
    if (this.membershipError && this.host.club.active) {
      this.status("会员验证通过，请核对草稿后再确认。");
    }
    this.ready();
  }
  private checkDuplicate() {
    const d = this.draft,
      client = this.client;
    if (!d || !client || !this.catalog || this.updating || this.verify) return;
    void this.run(
      "正在本机查重…",
      async () => {
        if (!this.catalog) return;
        validate(this.target, this.catalog, this.names, d.kind);
        const result = await client.check(makeNote(d, this.target));
        this.status(
          result === "duplicate" ? "已有相同笔记，未写入。" : "未发现重复笔记，未写入。",
        );
      },
      true,
    );
  }
  private ready() {
    const club = this.host.club;
    this.account.setText(club.signedIn ? "Books-Club · " + club.level : "登录 Books-Club");
    this.confirm.title =
      this.verify || (this.updating && !this.plan)
        ? "本机只读操作，无需会员"
        : "发送和更新需要有效的 Books-Club VIP 或 SVIP，确认时在线验证";
    this.duplicate.hidden = !this.draft || this.updating || !!this.verify;
    this.duplicate.disabled = this.busy || !this.client;
    this.confirm.disabled = this.busy || !!this.exampleTask || (!this.verify && !this.client);
    this.save.disabled = this.busy || !this.client || !!this.verify;
    this.confirm.setText(
      this.verify
        ? "核验上次发送"
        : (!this.updating || this.plan) && !club.signedIn
          ? "登录后发送"
          : this.plan?.reset
            ? "确认更新并重置复习"
            : this.plan
              ? "确认发送到 Anki"
              : this.kind === "main"
                ? "查找主卡片"
                : this.kind === "phrase"
                  ? "检查短语"
                  : "确认发送到 Anki",
    );
  }
  private clearPlan() {
    if (!this.plan) return;
    this.plan = undefined;
    this.preview();
    this.ready();
    this.status("草稿已修改，请重新核对。");
  }
  private invalidate() {
    this.catalog = undefined;
    this.client = undefined;
    this.fieldsByModel.clear();
    this.targetEl.empty();
    this.status("修改连接信息后请重新连接。");
    this.ready();
  }
  private async run(message: string, action: () => Promise<void>, sending = false) {
    if (this.busy || this.closed) return;
    this.busy = true;
    if (sending) this.form.disabled = true;
    const controls = this.form.querySelectorAll<HTMLInputElement>(
      "details input,button,select",
    );
    controls.forEach((el) => (el.disabled = true));
    this.ready();
    this.status(message);
    try {
      await action();
    } catch (e) {
      if (this.closed) return;
      if (!this.catalog) this.connection.open = true;
      this.status(e instanceof Error ? e.message : "操作未完成，请重试。", true);
      this.state.scrollIntoView({ block: "nearest" });
    } finally {
      this.busy = false;
      this.form.disabled = false;
      controls.forEach((el) => (el.disabled = false));
      this.ready();
    }
  }
  private connect() {
    this.clearPlan();
    void this.run("正在读取本机 Anki…", async () => {
      this.client = undefined;
      this.catalog = undefined;
      this.targetEl.empty();
      this.fieldsByModel.clear();
      const endpoint = localAddress(this.address.value);
      const client = new AnkiClient(endpoint, this.key.value, undefined, async () => {
        this.status("正在验证 Books-Club 会员…");
        try {
          const valid = await this.host.club.authorize(this.authTask.signal);
          if (!this.closed) this.status("正在写入本机 Anki…");
          return valid;
        } catch (error) {
          this.membershipError = true;
          throw error;
        }
      });
      const catalog = await client.catalog();
      if (this.closed) return;
      this.config.endpoint = endpoint;
      this.client = client;
      this.catalog = catalog;
      this.session.endpoint = endpoint;
      this.session.key = this.key.value;
      this.connection.open = false;
      if (
        this.draft?.kind === "word" &&
        !this.preferred &&
        !this.edited.size &&
        catalog.decks.includes("COCA30000") &&
        catalog.models.includes("COCA30000")
      )
        this.kind = "main";
      this.renderKinds();
      await this.populate();
    });
  }
  private loadFields() {
    void this.run("正在读取字段…", () => this.populate());
  }
  private async populate() {
    const t = this.target,
      c = this.catalog;
    this.targetEl.empty();
    if (!this.client || !c) {
      this.status("请先连接本机 Anki。");
      return;
    }
    const suggested = defaultsFor(this.kind, c);
    if (!t.deck) t.deck = suggested.deck;
    if (!t.model) t.model = suggested.model;
    if (c.models.includes(t.model) && !this.fieldsByModel.has(t.model))
      this.fieldsByModel.set(t.model, await this.client.fields(t.model));
    if (!Object.values(t.map).some(Boolean)) t.map = suggest(this.kind, this.names);
    this.renderTarget(c);
    const stale =
      (t.deck && !c.decks.includes(t.deck)) ||
      (t.model && !c.models.includes(t.model)) ||
      Object.values(t.map).some((v) => v && !this.names.includes(v));
    if (stale) this.status("牌组或字段已变化，请修正后重试。", true);
    else this.status("已连接 · API v" + c.version + " · " + c.decks.length + " 个牌组");
  }
  private renderTarget(c: Catalog) {
    const t = this.target,
      kind = this.kind;
    const row = this.targetEl.createDiv("folio-anki-row");
    select(row, "牌组", c.decks, t.deck, (v) => {
      t.deck = v;
      if (!this.draft)
        this.tabs.querySelector('button[aria-expanded="true"] span')?.setText(v || "未设置");
    });
    select(row, "笔记类型", c.models, t.model, (v) => {
      t.model = v;
      t.map = suggest(kind, []);
      t.omit = {};
      this.dirty.add(kind);
      this.clearPlan();
      this.loadFields();
    });
    const group = this.targetEl.createEl("details");
    group.open =
      !this.draft ||
      fieldList(kind).some(
        (f) =>
          (requiredField(kind, f) && !t.map[f]) ||
          (!!t.map[f] && !this.names.includes(t.map[f] ?? "")),
      );
    const caption = group.createEl("summary");
    const update = () =>
      caption.setText(
        "字段映射 · " +
          (t.map.front || "未选") +
          " → " +
          ((this.updating ? t.map.example : t.map.back) || "未选"),
      );
    update();
    const grid = group.createDiv("folio-anki-row");
    const extended = kind === "word" ? group.createEl("details") : null;
    extended?.createEl("summary", { text: "ECDICT 扩展字段（可空）" });
    const more = extended?.createDiv("folio-anki-row");
    const keyLabels: Partial<Record<Kind, Partial<Record<Field, string>>>> = {
      main: { front: "Word", example: "Example", source: "Source" },
      phrase: { front: "Phrase", back: "Meaning", example: "Examples" },
      word: { front: "单词", back: "释义" },
    };
    for (const f of fieldList(kind)) {
      const optional = !requiredField(kind, f);
      const merge = canMerge(kind, f);
      const name = keyLabels[kind]?.[f] ?? { ...fields, ...extras }[f];
      const empty = !optional
        ? "请选择"
        : merge
          ? "合并到背面"
          : kind === "phrase" && f === "back"
            ? "合并到例句"
            : "（空）";
      const omitted = "\u0001omit";
      const el = select(
        f in extras && more ? more : grid,
        name + "字段",
        this.names,
        t.map[f] ?? "",
        (v) => {
          t.map[f] = v === omitted ? "" : v;
          if (v === omitted) t.omit[f] = true;
          else delete t.omit[f];
          update();
          this.preview();
        },
        empty,
      );
      if (merge) {
        el.createEl("option", { text: "不发送", value: omitted });
        if (t.omit[f]) el.value = omitted;
      }
    }
    const hints = {
      main: "只更新已有单词，追加例句并去重。Times 映射后仅新例句计数。遗忘会重置复习进度。",
      phrase: "按短语匹配。有则追加例句和新释义，无则新增。Meaning 留空时合并到 Examples。",
      word: "按首字段新增，重复跳过。扩展字段从新导入的 ECDICT 中预填。",
      sentence: "按首字段新增，重复跳过。可使用 Basic 模板。",
    };
    group.createDiv({
      cls: "setting-item-description",
      text: hints[kind] + (this.updating ? "Source 留空时，勾选的出处随例句保存。" : ""),
    });
    this.options();
    this.preview();
  }
  private remember() {
    if (!this.catalog || !this.client || this.busy) return;
    try {
      const data = readConfig(this.app.loadLocalStorage(storage));
      data.endpoint = this.config.endpoint;
      const kinds = this.draft || !this.dirty.size ? [this.kind] : [...this.dirty];
      for (const k of kinds) {
        const t = this.config[k];
        try {
          validate(t, this.catalog, this.fieldsByModel.get(t.model) ?? [], k);
        } catch (e) {
          throw Error(kindLabel[k] + " · " + (e instanceof Error ? e.message : "字段无效"));
        }
        data[k] = readConfig(this.config)[k];
      }
      this.app.saveLocalStorage(storage, data);
      this.dirty.clear();
      this.status("已保存" + kinds.map((k) => kindLabel[k]).join("、") + "配置");
    } catch (e) {
      this.status(e instanceof Error ? e.message : "无法保存配置。", true);
    }
  }
  private submit() {
    const d = this.draft;
    if (!d || this.exampleTask) return;
    if (!this.verify && (!this.updating || this.plan) && !this.host.club.signedIn) {
      this.host.manageClub();
      return;
    }
    void this.run(
      this.verify ? "正在核验上次发送…" : "正在核对 Anki…",
      async () => {
        if (this.verify) {
          const message = await this.verify();
          this.verify = undefined;
          this.status(message);
          return;
        }
        if (!this.catalog || !this.client) return;
        validate(this.target, this.catalog, this.names, this.kind);
        if (this.updating && !this.plan) {
          this.plan = await prepare(this.client, d, this.target);
          if (this.closed) return;
          this.preview();
          this.summary.scrollIntoView({ block: "nearest" });
          this.status("请核对下方变更，确认后写入。");
          return;
        }
        const plan = this.plan;
        this.plan = undefined;
        this.preview();
        const alive = () => !this.closed;
        const result = await (plan
          ? plan.commit(alive)
          : this.client.send(d, this.target, alive));
        if (result === "cancelled" || this.closed) return;
        if (result === "added" || result === "updated") {
          if (this.clip && d.exampleTranslation?.trim() && !this.target.omit.example)
            this.host.examples.remember(this.clip, d.example, d.exampleTranslation);
          new Notice(
            (result === "added" ? "已添加到 Anki · " : "已更新 Anki · ") + this.target.deck,
          );
          this.close();
        } else if (result === "duplicate")
          this.status("已有相同笔记，已跳过。原卡片和复习进度未改动。");
        else {
          this.verify =
            "inspect" in result
              ? result.inspect
              : async () =>
                  (await result.verify()) === "duplicate"
                    ? "已查到相同笔记，未再次写入。"
                    : "未查到重复笔记。检查草稿后可再次确认发送。";
          this.status("发送结果未确认，请先核验。核验不会再次写入。", true);
        }
      },
      true,
    );
  }
  onClose() {
    this.closed = true;
    this.authTask.abort();
    this.exampleTask?.abort();
    this.exampleTask = undefined;
    this.client = undefined;
    this.verify = undefined;
    this.draft = undefined;
    this.contentEl.empty();
    this.release();
  }
}
