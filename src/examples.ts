import { extracts, type Clip, type Locator } from "./core.ts";
import { processing, type Automatic } from "./automatic.ts";
import { type Cloud } from "./cloud.ts";

function canonical(text: string) {
  return text.normalize("NFC").replace(/\s+/gu, " ").trim();
}

function scope(loc: Locator) {
  return loc.book + ":" + loc.cfi.split("!", 1)[0];
}

export function fromExcerpt(note: string, clip: Clip, example: string) {
  if (!note.includes(clip.book) || !note.includes("%%folio-tr:")) return;
  const want = canonical(example);
  const matches = extracts(note, true).filter(
    (item) =>
      item.pair && scope(item.loc) === scope(clip) && canonical(item.pair.original) === want,
  );
  const at = clip.offset;
  const nearby = matches.filter(
    ({ loc, pair }) =>
      at !== undefined &&
      loc.offset !== undefined &&
      loc.offset <= at &&
      at < loc.offset + (pair?.original.length ?? 0),
  );
  const values = new Set(
    (nearby.length ? nearby : matches).map((item) => item.pair?.translation),
  );
  if (values.size === 1) return [...values][0];
}

type Notes = (clip: Clip, example: string, signal: AbortSignal) => Promise<string | undefined>;
type Source = "excerpt" | "memory" | "cloud";
type Result = { text: string; source: Source };
export class Examples {
  // Keep recent translations only in this plugin instance. The key is a whole
  // sentence, never the word that opened the lookup.
  private readonly recent = new Map<string, string>();
  private key(clip: Clip, text: string) {
    return scope(clip) + "\n" + canonical(text);
  }
  remember(clip: Clip, text: string, translation: string) {
    if (!translation.trim() || !text.trim()) return;
    const k = this.key(clip, text);
    this.recent.delete(k);
    this.recent.set(k, translation.trim());
    if (this.recent.size > 80) this.recent.delete(this.recent.keys().next().value!);
  }
  async resolve(
    clip: Clip,
    text: string,
    signal: AbortSignal,
    notes: Notes,
    automatic: Automatic,
    cloud: Cloud,
    allowCloud: boolean,
    progress: (message: string) => void,
  ): Promise<Result | undefined> {
    const profile = cloud.current();
    if (signal.aborted || !text.trim()) return;
    const local = await notes(clip, text, signal);
    if (signal.aborted) return;
    if (local) return { text: local, source: "excerpt" };
    const cached = this.recent.get(this.key(clip, text));
    if (cached) return { text: cached, source: "memory" };
    const same = automatic.jobs.find(
      (job) =>
        this.key(job.source, job.source.text) === this.key(clip, text) &&
        (processing(job) || job.result),
    );
    if (same) {
      if (processing(same)) {
        progress("正在等待同一句的双语摘录…");
        await new Promise<void>((resolve) => {
          const finish = () => {
            unsubscribe();
            signal.removeEventListener("abort", finish);
            resolve();
          };
          const unsubscribe = automatic.subscribe(() => {
            if (!processing(same)) finish();
          });
          signal.addEventListener("abort", finish, { once: true });
        });
        if (signal.aborted) return;
        const saved = await notes(clip, text, signal);
        if (signal.aborted) return;
        if (saved) return { text: saved, source: "excerpt" };
        if (!same.result) return;
      }
      if (same.result) return { text: same.result, source: "memory" };
    }
    if (!allowCloud || !profile || signal.aborted) return;
    if (!cloud.hasKey(cloud.requireCurrent(profile.revision))) return;
    progress("正在用 " + profile.model + " 翻译所在句…");
    const answer = await cloud.translate(profile.revision, text, signal);
    if (signal.aborted || cloud.current()?.revision !== profile.revision) return;
    this.remember(clip, text, answer);
    return { text: answer, source: "cloud" };
  }
}
