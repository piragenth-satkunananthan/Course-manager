// A Note's autosave (#55; design M2 Notes, decision 2), without React so it can be tested with fake timers:
// - saves 1.5 s after the last change, and only one save runs at a time: a change during a save is sent once it returns,
//   with the version that save gave back, so fast typing never causes a false 409;
// - a failed save retries after 2, 4 and 8 s, then every 30 s; a 409 stops autosave and hands over the other version;
// - when the page is hidden, a body under 60 KB is sent with fetch keepalive (browsers cap those near 64 KB); a larger
//   one isn't, and the browser's "Leave page?" warning shows while its save waits.
// shortcut: in a Note over 60 KB, closing the tab can lose up to the last 1.5 s of typing; add a localStorage draft if
// this happens in practice.

export type Draft = { title?: string; body?: unknown };
export type SaveResult = { ok: true; version: number } | { ok: false; conflict?: unknown; refused?: string };
export type Status = { kind: "idle" } | { kind: "saving" } | { kind: "saved"; at: Date } | { kind: "retrying" } | { kind: "conflict" } | { kind: "refused"; message: string };

export const KEEPALIVE_LIMIT = 60 * 1024;
const RETRIES = [2_000, 4_000, 8_000];
const size = (d: Draft) => new TextEncoder().encode(JSON.stringify(d)).length;

export function createAutosave(o: {
  version: number;
  save: (d: Draft & { expectedVersion: number }, keepalive: boolean) => Promise<SaveResult>;
  onStatus: (s: Status) => void;
  onConflict: (current: unknown) => void;
  delay?: number;
  now?: () => Date;
}) {
  let version = o.version;
  let draft: Draft | null = null; // waiting to be saved
  let timer: ReturnType<typeof setTimeout> | undefined;
  let inFlight = false;
  let failures = 0;
  let stopped = false;
  const delay = o.delay ?? 1_500;

  const schedule = (ms: number) => {
    clearTimeout(timer);
    timer = setTimeout(run, ms);
  };

  // Every save goes through here, keepalive ones too, so only one is ever in flight and each uses the latest version.
  async function run(keepalive = false) {
    if (stopped || inFlight || !draft) return;
    clearTimeout(timer);
    const sending = draft;
    draft = null;
    inFlight = true;
    o.onStatus({ kind: "saving" });
    const res = await o.save({ ...sending, expectedVersion: version }, keepalive).catch((): SaveResult => ({ ok: false }));
    inFlight = false;
    if (res.ok) {
      version = res.version;
      failures = 0;
      if (draft) return void run(); // typed during the save: one follow-up, with the new version
      o.onStatus({ kind: "saved", at: (o.now ?? (() => new Date()))() });
    } else if (res.conflict !== undefined) {
      stopped = true;
      draft = { ...sending, ...(draft ?? {}) }; // keep the unsaved text for "Keep mine"
      o.onStatus({ kind: "conflict" });
      o.onConflict(res.conflict);
    } else if (res.refused !== undefined) {
      // The server won't take this text (too long, nested too deeply): retrying can't help; the next change tries again.
      draft = { ...sending, ...(draft ?? {}) };
      o.onStatus({ kind: "refused", message: res.refused });
    } else if (!stopped) {
      draft = { ...sending, ...(draft ?? {}) };
      o.onStatus({ kind: "retrying" });
      schedule(RETRIES[failures++] ?? 30_000);
    }
  }

  return {
    /** A change from the editor: merged with what's waiting, saved 1.5 s after the last one. */
    change(d: Draft) {
      draft = { ...(draft ?? {}), ...d };
      if (!stopped) schedule(delay);
    },
    /** The page is being hidden: send what's waiting now with keepalive, if it's small enough. */
    hidden() {
      if (draft && size(draft) < KEEPALIVE_LIMIT) void run(true);
    },
    /** Whether leaving now could lose text: a save is waiting that keepalive can't carry, or that waits on another save. */
    leaveWarning: () => !!draft && (inFlight || size(draft) >= KEEPALIVE_LIMIT),
    /** "Keep mine": save the local text over the other version. "Load the other version": start again from it. */
    resume(fromVersion: number, keepMine: boolean) {
      version = fromVersion;
      stopped = false;
      if (!keepMine) draft = null;
      if (draft) void run();
      else o.onStatus({ kind: "idle" });
    },
    stop: () => {
      stopped = true;
      clearTimeout(timer);
    },
  };
}
