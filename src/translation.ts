import { App, Modal, Notice } from "obsidian";
import type { WordContext } from "./selection";
import {
  Cloud,
  endpoint,
  example,
  explanation,
  presets,
  type Profile,
  type Provider,
} from "./cloud";

export class CloudModal extends Modal {
  private cloud: Cloud;
  private test?: AbortController;
  private password?: HTMLInputElement;
  constructor(app: App, cloud: Cloud) {
    super(app);
    this.cloud = cloud;
  }
  onOpen() {
    this.setTitle("配置云端翻译");
    this.contentEl.addClass("folio-cloud");
    this.draw(this.cloud.current()?.provider ?? "deepseek");
  }
  private clearForm() {
    this.test?.abort();
    this.test = undefined;
    if (this.password) this.password.value = "";
    this.password = undefined;
    this.contentEl.empty();
  }
  onClose() {
    this.clearForm();
  }
  private draw(provider: Provider, notice = "") {
    this.clearForm();
    const el = this.contentEl,
      cloud = this.cloud;
    const current = cloud.current();
    const saved = cloud.profile(provider);
    const heading = el.createDiv("folio-cloud-head");
    heading.createSpan({
      text: current
        ? "当前使用 " + presets[current.provider].name + " · " + current.model
        : "尚未启用云端翻译",
    });
    if (current)
      heading.createEl("button", { text: "停用翻译" }).onclick = () =>
        act(() => {
          cloud.disable();
          this.draw(provider, "已停用。保留各服务配置，随时可以重新启用。");
        });
    const form = el.createDiv("folio-cloud-form");
    const field = (label: string) => {
      const row = form.createEl("label");
      row.createSpan({ text: label });
      return row;
    };
    const choose = field("云端服务").createEl("select", {
      attr: { "aria-label": "云端服务" },
    });
    for (const [id, preset] of Object.entries(presets))
      choose.createEl("option", {
        text: id === "custom" ? "自定义 · OpenAI 兼容接口" : preset.name,
        value: id,
      });
    choose.value = provider;
    choose.onchange = () => this.draw(choose.value as Provider);
    const input = (label: string, value: string, placeholder: string, type = "text") => {
      const control = field(label).createEl("input", {
        type,
        placeholder,
        attr: {
          "aria-label": label,
          autocomplete: "off",
          spellcheck: "false",
          autocapitalize: "off",
        },
      });
      control.value = value;
      return control;
    };
    const url = input("HTTPS 地址", saved.endpoint, "https://api.example.com/v1");
    const model = input("模型", saved.model, "服务商提供的模型名称");
    const key = (this.password = input("API 密钥", "", "填写此地址对应的密钥", "password"));
    const identity = el.createDiv("folio-cloud-identity");
    const tip = el.createDiv("folio-cloud-tip");
    tip.setText(
      cloud.persistent
        ? "密钥保存在当前仓库的 Obsidian 密钥存储中。"
        : "当前版本仅在本次会话中保留密钥，重载插件后需重新输入。",
    );
    const privacy = el.createDiv("folio-cloud-tip");
    privacy.setText(
      "手动翻译单词会发送单词和所在句，短语和段落仅发送选文。Anki 制卡默认在缺少例句译文时发送所在句，可在制卡设置关闭。查词始终离线。测试使用固定例句 “" +
        example +
        "” 测试和翻译均可能计费，保存不会发送请求。",
    );
    const status = el.createDiv({
      cls: "folio-cloud-status",
      attr: { role: "status" },
    });
    const actions = el.createDiv("folio-cloud-actions");
    const hasKey = cloud.hasKey(saved);
    const forget = actions.createEl("button", { text: "清除密钥" });
    forget.hidden = !hasKey && !saved.ref;
    const test = actions.createEl("button", { text: "测试连接" });
    const save = actions.createEl("button", {
      text: "保存并使用",
      cls: "mod-cta",
    });
    const draft = (): Profile => ({
      provider,
      endpoint: url.value,
      model: model.value,
    });
    const message = (text: string, error = false) => {
      status.toggleClass("is-error", error);
      status.setText(text);
    };
    function act(fn: () => void) {
      try {
        fn();
      } catch (e) {
        message(explanation(e), true);
      }
    }
    const reset = () => {
      this.test?.abort();
      this.test = undefined;
      test.setText("测试连接");
      forget.setText("清除密钥");
      message("");
    };
    let previous = url.value;
    const update = () => {
      reset();
      if (previous !== url.value) key.value = "";
      previous = url.value;
      let address = "";
      try {
        address = endpoint(url.value);
      } catch {
        /* Show validation on test or save. */
      }
      const existing = hasKey && address === saved.endpoint;
      key.placeholder = existing ? "已配置，留空沿用当前密钥" : "填写此地址对应的密钥";
      identity.empty();
      identity.createDiv({
        text: address ? "接收地址　" + address : "填写基础地址或完整的 Chat Completions 地址。",
      });
      if (existing && saved.ref) identity.createDiv({ text: "密钥引用　" + saved.ref });
      if (hasKey && !existing) identity.createDiv({ text: "地址已变更，请重新填写密钥。" });
    };
    update();
    message(notice);
    url.oninput = update;
    model.oninput = key.oninput = reset;
    forget.onclick = () =>
      act(() => {
        if (forget.textContent !== "确认清除") {
          reset();
          forget.setText("确认清除");
          message("清除 " + presets[provider].name + " 已保存的密钥？");
          return;
        }
        cloud.clear(provider);
        this.draw(provider, "已清除该服务的密钥。");
      });
    save.onclick = () =>
      act(() => {
        reset();
        cloud.save(draft(), key.value);
        this.draw(
          provider,
          cloud.persistent
            ? "已保存。选中英文单词、短语或句段后，点击「翻译」。"
            : "已启用。密钥仅本次会话有效。",
        );
      });
    test.onclick = async () => {
      if (this.test) {
        reset();
        message("已取消测试。");
        return;
      }
      reset();
      const task = (this.test = new AbortController());
      test.setText("取消测试");
      message("正在测试连接…");
      try {
        const result = await cloud.test(draft(), key.value, task.signal);
        if (!task.signal.aborted) message("连接成功 · " + result.slice(0, 140));
      } catch (e) {
        if (!task.signal.aborted) message(explanation(e), true);
      } finally {
        if (this.test === task) {
          this.test = undefined;
          test.setText("测试连接");
        }
      }
    };
  }
}

export function receiver(p: Profile) {
  const host = new URL(p.endpoint).host;
  return p.provider === "custom" ? host : presets[p.provider].name + " · " + host;
}

export function translationPanel(
  el: HTMLElement,
  cloud: Cloud,
  target: NonNullable<ReturnType<Cloud["current"]>>,
  source: string | WordContext,
  place: () => void,
  configure: () => void,
  excerptActions: (parent: HTMLElement, translation: string) => void,
) {
  const content = el.createDiv("folio-translated");
  const toolbar = content.createDiv("folio-cloud-line");
  toolbar.createSpan({
    text: presets[target.provider].name + " · " + target.model,
    attr: { title: target.endpoint },
  });
  const action = (parent: HTMLElement, label: string, fn: () => void | Promise<void>) => {
    const btn = parent.createEl("button", {
      cls: "folio-btn",
      text: label,
      attr: { "aria-label": label },
    });
    btn.onclick = () => {
      void fn();
    };
    return btn;
  };
  action(toolbar, "设置", configure);
  const original = content.createDiv({
    cls: "folio-source",
    attr: { tabindex: "0", "aria-label": "原文" },
  });
  if (typeof source === "string") original.setText(source);
  else {
    original.appendText(source.before);
    const term = original.createEl("strong", { text: source.word, cls: "folio-context-word" });
    original.appendText(source.after);
    original.scrollTop =
      term.offsetTop - original.offsetTop - (original.clientHeight - term.offsetHeight) / 2;
  }
  const answer = content.createDiv({
    cls: "folio-answer",
    attr: {
      role: "status",
      tabindex: "0",
      "aria-label": typeof source === "string" ? "简体中文译文" : "语境词义",
    },
  });
  const footer = content.createDiv("folio-lexicon-footer");
  footer.createSpan({ text: typeof source === "string" ? "简体中文" : "语境词义" });
  const buttons = footer.createDiv("folio-translation-actions");
  let job: AbortController | undefined;
  const current = (task: AbortController) =>
    job === task && el.isConnected && !task.signal.aborted;
  const stop = () => {
    job?.abort();
    job = undefined;
  };
  const retry = (reason: string) => {
    buttons.empty();
    answer.setText(reason);
    action(buttons, "重试", run);
    place();
  };
  async function run() {
    if (!el.isConnected || job) return;
    const task = (job = new AbortController());
    buttons.empty();
    answer.setText("正在翻译…");
    action(buttons, "取消翻译", () => {
      stop();
      retry("已取消翻译。");
    });
    place();
    try {
      const translated = await cloud.translate(target.revision, source, task.signal);
      if (!current(task)) return;
      buttons.empty();
      answer.setText(translated);
      answer.scrollTop = 0;
      action(buttons, "复制译文", async () => {
        try {
          await navigator.clipboard.writeText(translated);
          new Notice("已复制译文");
        } catch {
          new Notice("无法写入剪贴板");
        }
      });
      excerptActions(buttons, translated);
      place();
    } catch (e) {
      if (current(task)) retry(explanation(e));
    } finally {
      if (job === task) job = undefined;
    }
  }
  void run();
  return stop;
}
