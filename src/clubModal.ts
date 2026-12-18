import { App, Modal } from "obsidian";
import type { Club } from "./club";

function action(parent: HTMLElement, text: string, fn: () => void) {
  const button = parent.createEl("button", { text, attr: { type: "button" } });
  button.onclick = fn;
  return button;
}
function field(parent: HTMLElement, name: string, type: string, placeholder = "") {
  const label = parent.createEl("label", { cls: "folio-anki-label" });
  label.createSpan({ text: name });
  return label.createEl("input", {
    type,
    placeholder,
    attr: { "aria-label": name, autocomplete: "off", spellcheck: "false" },
  });
}
export class ClubModal extends Modal {
  private readonly club: Club;
  private readonly done: () => void;
  private readonly controller = new AbortController();
  private busy = false;
  private password?: HTMLInputElement;
  private retryAt = 0;
  constructor(app: App, club: Club, done: () => void) {
    super(app);
    this.club = club;
    this.done = done;
  }
  onOpen() {
    this.modalEl.addClass("folio-club");
    this.setTitle("Books-Club 账号");
    this.draw();
  }
  private draw(phone = false) {
    const root = this.contentEl,
      club = this.club;
    if (this.password) this.password.value = "";
    root.empty();
    root.createDiv({
      cls: "setting-item-description",
      text: "仅发送和更新 Anki 卡片需要有效的 VIP 或 SVIP。会员验证只向 Books-Club 发送登录令牌，不含书籍或卡片内容。",
    });
    const body = root.createEl("fieldset");
    const result = root.createDiv({
      cls: "folio-club-message",
      attr: { role: "status", "aria-live": "polite" },
    });
    const footer = root.createDiv("folio-club-row");
    const status = (message: string, error = false) => {
      result.setText(message);
      result.toggleClass("is-error", error);
    };
    const signal = this.controller.signal;
    const run = async (message: string, task: () => Promise<void>) => {
      if (this.busy || signal.aborted) return;
      this.busy = true;
      body.disabled = true;
      status(message);
      try {
        await task();
      } catch (err) {
        if (!signal.aborted)
          status(err instanceof Error ? err.message : "操作失败，请重试。", true);
      } finally {
        this.busy = false;
        body.disabled = false;
      }
    };
    if (club.warning) status(club.warning, true);
    if (club.signedIn) {
      const details = body.createDiv("folio-club-profile");
      details.createEl("strong", { text: club.name || "Books-Club" });
      const label = details.createSpan({
        text: [club.level, club.expiry].filter(Boolean).join(" · "),
      });
      const row = body.createDiv("folio-club-row");
      action(
        row,
        "重新验证",
        () =>
          void run("正在验证会员…", async () => {
            try {
              await club.refresh(signal);
              if (!signal.aborted) this.draw();
            } catch (e) {
              if (signal.aborted) return;
              if (!club.signedIn) {
                club.warning = "登录已失效，请重新登录。";
                this.draw();
                return;
              }
              label.setText(club.level);
              throw e;
            }
          }),
      );
      action(row, "退出登录", () => {
        club.logout();
        this.draw();
      });
      footer.createEl("a", {
        text: "查看会员权益",
        href: "https://books-club.cn/membership",
        attr: { target: "_blank", rel: "noopener noreferrer" },
      });
      action(footer, "完成", () => this.close()).addClass("mod-cta");
      return;
    }
    const tabs = body.createDiv("folio-anki-tabs");
    action(tabs, "邮箱登录", () => {
      if (phone) this.draw(false);
    }).setAttribute("aria-pressed", String(!phone));
    action(tabs, "手机号登录", () => {
      if (!phone) this.draw(true);
    }).setAttribute("aria-pressed", String(phone));
    const id = field(
      body,
      phone ? "已绑定手机号" : "邮箱",
      phone ? "tel" : "email",
      phone ? "中国大陆手机号" : "Books-Club 登录邮箱",
    );
    const password = phone ? undefined : field(body, "密码", "password");
    this.password = password;
    const challenge = body.createDiv("folio-club-challenge");
    const code = field(
      challenge,
      phone ? "短信验证码" : "图形验证码",
      "text",
      phone ? "六位数字" : "输入图中字符",
    );
    code.maxLength = phone ? 6 : 16;
    const pic = phone ? undefined : challenge.createEl("img", { attr: { alt: "登录验证码" } });
    if (pic) pic.hidden = true;
    let challengeId = "";
    const change = action(
      challenge,
      phone ? "发送验证码" : "获取验证码",
      () =>
        void run("正在获取验证码…", async () => {
          if (phone) {
            const wait = Math.ceil((this.retryAt - Date.now()) / 1000);
            if (wait > 0) throw Error("请在 " + String(wait) + " 秒后重新发送。");
            const issued = await club.sms(id.value, signal);
            if (signal.aborted) return;
            challengeId = issued.id;
            this.retryAt = Date.now() + issued.retry * 1000;
            status("验证码已发送，请查看手机。");
          } else if (pic) {
            const issued = await club.captcha(signal);
            if (signal.aborted) return;
            pic.src = issued.image;
            pic.hidden = false;
            change.setText("换一张");
            challengeId = issued.id;
            status("");
          }
          code.value = "";
          body.disabled = false;
          code.focus();
        }),
    );
    if (phone)
      id.oninput = () => {
        challengeId = "";
        code.value = "";
      };
    const row = body.createEl("label", { cls: "folio-club-remember" });
    const remember = row.createEl("input", { type: "checkbox" });
    remember.disabled = !club.persistent;
    row.createSpan({
      text: club.persistent
        ? "在本机记住登录（Obsidian 密钥存储）"
        : "当前版本仅支持本次会话登录",
    });
    body.createDiv({
      cls: "setting-item-description",
      text: "登录信息仅提交到 books-club.cn，不保存密码或验证码。登录成功后仍需确认发送。",
    });
    const login = () => {
      void run("正在登录…", async () => {
        const base = { id: challengeId, code: code.value };
        try {
          await club.login(
            password ? { ...base, email: id.value, password: password.value } : base,
            remember.checked,
            signal,
          );
          if (!signal.aborted) this.draw();
        } catch (e) {
          if (password && challengeId) {
            challengeId = "";
            code.value = "";
            if (pic) pic.hidden = true;
            change.setText("重新获取");
          }
          throw e;
        } finally {
          if (password) password.value = "";
        }
      });
    };
    code.onkeydown = (e) => {
      if (e.key === "Enter" && !e.isComposing) {
        e.preventDefault();
        login();
      }
    };
    action(body, "登录", login).addClass("mod-cta", "folio-club-submit");
    footer.createEl("a", {
      text: "注册或管理账号",
      href: "https://books-club.cn/login",
      attr: { target: "_blank", rel: "noopener noreferrer" },
    });
    action(footer, "关闭", () => this.close());
    id.focus();
  }
  onClose() {
    this.controller.abort();
    if (this.password) this.password.value = "";
    this.contentEl.empty();
    this.done();
  }
}
