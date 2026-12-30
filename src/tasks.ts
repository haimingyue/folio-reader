import { Modal, Notice, Setting } from "obsidian";
import { processing, states, type Work } from "./automatic";
import { presets } from "./cloud";
import type Folio from "./main";

export function confirmAutomatic(host: Folio) {
  const p = host.cloud.current();
  if (!host.data.auto) {
    new Notice("请先开启「高亮即摘录」。");
    return;
  }
  if (!p || !host.cloud.hasKey(p)) {
    new Notice("请先配置云端服务和密钥，保存后再开启双语自动摘录。");
    host.manageCloud();
    return;
  }
  const modal = new Modal(host.app);
  modal.setTitle("开启双语自动摘录？");
  const content = modal.contentEl;
  content.addClass("folio-autoconfirm");
  content.createEl("p", {
    text: "在本机当前仓库，每次新高亮英文时，先保存原文和 ↩，再自动发送所选英文，收到译文后补在原文下方。",
  });
  const address = content.createDiv("folio-task-target");
  address.createEl("strong", { text: presets[p.provider].name + " · " + p.model });
  address.createDiv({ text: p.endpoint });
  content.createEl("p", {
    text: "新高亮与旧摘录合并时，会发送合并后的整段英文，可能包含本次选区之外的原文。单词不附上下文，不发送书名、回链或笔记。中文、混排和手动整理历史摘录不会自动翻译。",
  });
  content.createEl("p", {
    text: "每条请求可能产生费用。关闭后会停止待发任务，已发出的请求仍可能计费。切换服务、地址或模型后需重新确认。",
  });
  const bar = content.createDiv("folio-cloud-actions");
  bar.createEl("button", { text: "取消" }).onclick = () => modal.close();
  bar.createEl("button", { text: "确认开启", cls: "mod-cta" }).onclick = () => {
    try {
      host.automatic.enable(p);
      modal.close();
      new Notice("已开启双语自动摘录，仅处理新的英文高亮。");
    } catch (error) {
      new Notice(error instanceof Error ? error.message : "未能开启，请检查翻译配置。");
    }
  };
  modal.open();
  return modal;
}

export class TranslationTasks extends Modal {
  private host: Folio;
  private unsubscribe?: () => void;
  constructor(host: Folio) {
    super(host.app);
    this.host = host;
  }
  onOpen() {
    this.setTitle("双语自动摘录与任务");
    const { automatic: queue, cloud, data } = this.host;
    const el = this.contentEl;
    el.addClass("folio-tasks");
    const p = cloud.current();
    new Setting(el)
      .setName("双语自动摘录")
      .setDesc(
        !data.auto
          ? "高亮即摘录已关闭，自动翻译暂停。"
          : !p || !cloud.hasKey(p)
            ? "请先配置可用的云端服务和密钥。"
            : presets[p.provider].name + " · " + p.model + " · " + new URL(p.endpoint).host,
      )
      .addButton((btn) =>
        btn.setButtonText("配置服务").onClick(() => {
          this.close();
          this.host.manageCloud();
        }),
      )
      .addToggle((t) => {
        this.unsubscribe = queue.subscribe(() => {
          t.setValue(queue.enabled);
          this.draw();
        });
        t.setValue(queue.enabled).onChange((value) => {
          if (value === queue.enabled) return;
          t.setValue(queue.enabled);
          this.host.toggleBilingual();
        });
      });
    this.draw();
  }
  onClose() {
    this.unsubscribe?.();
    this.contentEl.empty();
  }
  private draw() {
    const queue = this.host.automatic;
    const el = this.contentEl;
    const scroll = this.modalEl.scrollTop;
    const previous = el.querySelector(".folio-task-list");
    const hadFocus = previous?.contains(el.ownerDocument.activeElement);
    previous?.remove();
    el.querySelector(".folio-task-summary")?.remove();
    const n = queue.jobs.filter(processing).length;
    const action = queue.jobs.filter((j) => !processing(j) && j.state !== "done").length;
    el.createDiv({
      cls: "folio-task-summary",
      attr: { role: "status" },
      text: queue.jobs.length
        ? "处理中 " + n + "　待处理 " + action + "　·　重试可能再次计费。"
        : "暂无翻译任务。开启后，新英文高亮的翻译进度会显示在这里。",
    });
    const list = el.createDiv("folio-task-list");
    for (const job of queue.jobs) if (job.state !== "done") this.row(list, job);
    for (const job of queue.jobs) if (job.state === "done") this.row(list, job);
    if (hadFocus)
      el.querySelector<HTMLElement>(".checkbox-container")?.focus({ preventScroll: true });
    this.modalEl.scrollTop = scroll;
  }
  private row(list: HTMLElement, job: Work) {
    const queue = this.host.automatic;
    const row = list.createDiv("folio-task");
    row.dataset.state = job.state;
    const top = row.createDiv("folio-task-top");
    top.createSpan({ text: job.source.title + " · " + job.source.chapter });
    top.createEl("strong", { text: states[job.state] });
    row.createDiv({ cls: "folio-task-source", text: job.source.text });
    const dest = row.createDiv({
      cls: "folio-task-meta",
      text: job.path + " · " + job.target.model,
    });
    dest.title = job.target.endpoint;
    if (job.message) row.createDiv({ cls: "folio-task-message", text: job.message });
    const result = job.result;
    if (result)
      row.createDiv({ cls: "folio-task-answer", text: result, attr: { tabindex: "0" } });
    if (processing(job)) return;
    const buttons = row.createDiv("folio-task-buttons");
    if (result)
      buttons.createEl("button", { text: "复制译文" }).onclick = async () => {
        try {
          await navigator.clipboard.writeText(result);
          new Notice("已复制译文");
        } catch {
          new Notice("无法写入剪贴板");
        }
      };
    if (queue.canRetry(job)) {
      buttons.createEl("button", { text: "重试翻译", cls: "mod-cta" }).onclick = () =>
        queue.retry(job);
    } else if (job.state === "failed" || job.state === "paused") {
      buttons.createSpan({ text: "请启用原服务、原模型及两个摘录开关后重试。" });
    }
    const dismiss = buttons.createEl("button", { text: "移出列表" });
    dismiss.title = "仅移除任务记录，保留笔记和高亮";
    dismiss.onclick = () => queue.dismiss(job);
  }
}
