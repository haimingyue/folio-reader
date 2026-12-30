import { Notice, TFile } from "obsidian";
import type Folio from "./main";
import type { Reader } from "./reader";
import {
  deviceFile,
  fileLimit,
  latestVisit,
  newerVisits,
  readVisits,
  readVisit,
  writeVisits,
  type ProgressFile,
  type RemoteVisit,
  type Visits,
  type Visit,
} from "./positions";

type Local = { mine: Visits; seen: Record<string, number>; pending: boolean };
const key = "folio-reader.local-progress.v1";
function empty(): Local {
  return { mine: {}, seen: {}, pending: false };
}

// Device-local timestamps and decisions stay off the shared highlight stream.
// Only deliberate movement writes a new timestamp. Reflow, restore and incoming
// positions must never send the same bookmark back to other computers.
export class ReadingProgress {
  private state = empty();
  private peers: ProgressFile[] = [];
  private sessions = new Set<Reader>();
  private timer = 0;
  private writing = Promise.resolve();
  private closed = false;
  private generation = 0;
  private cacheKey = "";
  private warning = "";
  status = "";
  constructor(private host: Folio) {
    this.loadCache();
  }
  private loadCache() {
    // A different sync root can be shared with a different group of people.
    // Never republish old reading history or carry over dismissed reminders.
    const next = key + ":" + this.path;
    if (this.cacheKey === next) return;
    this.cacheKey = next;
    this.state = empty();
    try {
      const saved = this.host.app.loadLocalStorage(next) as Local | null;
      if (saved) {
        for (const [hash, v] of Object.entries(saved.mine))
          this.state.mine[hash] = readVisit(hash, v);
        for (const [hash, t] of Object.entries(saved.seen))
          if (/^[a-f0-9]{64}$/.test(hash) && Number.isSafeInteger(t)) this.state.seen[hash] = t;
        this.state.pending = saved.pending === true;
      }
    } catch {
      this.state = empty();
    }
  }
  private get sync() {
    return this.host.highlights;
  }
  private get folder() {
    return this.sync.folder + "/Progress";
  }
  private get path() {
    return this.folder + "/" + this.sync.device + ".json";
  }
  private save() {
    try {
      this.host.app.saveLocalStorage(this.cacheKey, this.state);
    } catch {
      this.error("无法保存本机进度缓存");
    }
  }
  private error(msg: string) {
    this.status = msg;
    if (this.warning !== msg) new Notice(msg, 8000);
    this.warning = msg;
  }
  start() {
    const vault = this.host.app.vault;
    const change = (path: string) => {
      const prefix = this.folder + "/";
      if (
        this.sync.mode &&
        path.startsWith(prefix) &&
        deviceFile.test(path.slice(prefix.length))
      )
        this.schedule();
    };
    this.host.registerEvent(vault.on("create", (f) => change(f.path)));
    this.host.registerEvent(vault.on("modify", (f) => change(f.path)));
    this.host.registerEvent(
      vault.on("rename", (f, old) => {
        change(f.path);
        change(old);
      }),
    );
    this.host.registerEvent(vault.on("delete", (f) => change(f.path)));
    this.host.registerEvent(
      this.host.app.workspace.on("active-leaf-change", (leaf) => {
        for (const reader of this.sessions) if (reader.leaf === leaf) this.schedule();
      }),
    );
    this.schedule();
  }
  close() {
    this.closed = true;
    this.generation++;
    window.clearTimeout(this.timer);
    for (const r of this.sessions) r.clearReminder();
    this.sessions.clear();
  }
  opened(reader: Reader) {
    if (this.closed) return;
    this.sessions.add(reader);
    this.schedule();
  }
  detach(reader: Reader) {
    this.sessions.delete(reader);
    reader.clearReminder();
  }
  changed() {
    this.generation++;
    this.loadCache();
    this.peers = [];
    this.warning = "";
    this.status = "";
    for (const reader of this.sessions) {
      reader.clearReminder();
      if (!this.sync.mode) reader.cancelPosition();
    }
    if (this.sync.mode && Object.keys(this.state.mine).length) {
      this.state.pending = true;
      this.save();
    }
    return this.run();
  }
  private schedule(delay = 350) {
    if (!this.sync.mode || this.closed || this.timer) return;
    this.timer = window.setTimeout(() => {
      this.timer = 0;
      void this.run();
    }, delay);
  }
  remember(hash: string, visit: Visit) {
    if (!this.sync.mode || this.closed) return;
    const v = readVisit(hash, visit);
    v.time = Math.max(v.time, (this.state.mine[hash]?.time ?? 0) + 1);
    this.state.mine[hash] = v;
    this.state.pending = true;
    this.save();
    this.schedule(600);
  }
  acknowledge(hash: string, visit: Visit) {
    this.state.seen[hash] = Math.max(this.state.seen[hash] ?? 0, visit.time);
    this.save();
  }
  private candidate(reader: Reader, manual = false): RemoteVisit | undefined {
    const book = reader.edition;
    if (!book || !this.sync.mode) return;
    const h = book.hash;
    const after = manual ? 0 : Math.max(this.state.seen[h] ?? 0, this.state.mine[h]?.time ?? 0);
    return latestVisit(this.peers, this.sync.device, h, book.spine.length, after);
  }
  async check(reader: Reader) {
    if (!this.sync.mode) {
      this.host.manageSync();
      return;
    }
    await this.run(reader);
  }
  run(manual?: Reader) {
    if (!this.sync.mode || this.closed) return Promise.resolve();
    const generation = this.generation;
    const valid = () => !this.closed && generation === this.generation;
    this.writing = this.writing
      .then(async () => {
        if (!valid()) return;
        const vault = this.host.app.vault;
        const folder = this.folder,
          path = this.path;
        const files: ProgressFile[] = [];
        let own: string | undefined;
        let faulty = 0;
        for (const file of [...(vault.getFolderByPath(folder)?.children ?? [])]) {
          if (!(file instanceof TFile) || !deviceFile.test(file.name)) continue;
          try {
            if (file.stat.size > fileLimit) throw Error("过大的进度文件");
            const raw = await vault.read(file);
            const data = readVisits(raw, file.basename);
            if (!valid()) return;
            if (file.path === path) {
              own = raw;
              this.state.mine = newerVisits(this.state.mine, data.books);
            } else files.push(data);
          } catch {
            if (file.path === path) throw Error("本机进度文件无法读取，已保留原文件");
            faulty++;
          }
        }
        if (!valid()) return;
        this.peers = files;
        if (this.state.pending) {
          const raw = writeVisits(this.sync.device, this.sync.deviceName, this.state.mine);
          if (raw !== own) {
            if (!vault.getFolderByPath(folder)) {
              try {
                await vault.createFolder(folder);
              } catch (e) {
                if (!vault.getFolderByPath(folder)) throw e;
              }
            }
            if (!valid()) return;
            const file = vault.getAbstractFileByPath(path);
            if (!file && own === undefined) await vault.create(path, raw);
            else if (file instanceof TFile && own !== undefined)
              await vault.process(file, (current) => {
                if (!valid() || current !== own) throw Error("进度文件已改变，请重新检查");
                return raw;
              });
            else throw Error("进度目录内有同名项目，请检查");
          }
          if (!valid()) return;
          this.state.pending =
            raw !== writeVisits(this.sync.device, this.sync.deviceName, this.state.mine);
          if (this.state.pending) this.schedule();
          this.save();
        }
        if (faulty) this.error("已跳过 " + faulty + " 个损坏的进度文件");
        else {
          this.warning = "";
          this.status = "已读取 " + files.length + " 台其他设备的进度";
        }
        for (const r of this.sessions) {
          if (manual && r !== manual) continue;
          const visit = this.candidate(r, !!manual);
          if (visit) r.offerProgress(visit, !!manual);
          else {
            r.clearReminder();
            if (manual) new Notice("其他设备暂无这本书的阅读进度");
          }
          r.checkedProgress();
        }
      })
      .catch((e: unknown) => {
        if (valid())
          this.error("进度同步未完成。" + (e instanceof Error ? e.message : "请检查同步目录"));
      });
    return this.writing;
  }
}
