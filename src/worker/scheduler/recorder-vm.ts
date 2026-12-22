// The recorder VM's start and deallocate (#127, spec #124 D1, D3): every minute, through the main VM's managed identity,
// whose custom role can only read, start and deallocate that one VM. Off unless RECORDER_VM_ID (its Azure resource id) is set.
// And what goes wrong with it (#129): a recorder that stops, classes it never took, a VM that doesn't start or shut down.
import { eq, ne } from "drizzle-orm";
import { raiseAlert } from "@/server/data/alerts";
import { beginRestart, endMissedClasses, failClass, firstDue, markRestarted, recordableClasses, recorderClasses } from "@/server/data/online-classes";
import { db } from "@/server/db/client";
import { recorderVmTrying, user } from "@/server/db/schema";
import { needsRestart, recorderAction, recorderLost, restarting, TELL_AFTER_MIN, vmTrying } from "@/server/domain/recorder";
import { log } from "@/server/log";

export type RecorderVm = { powerState(): Promise<string>; start(): Promise<void>; deallocate(): Promise<void> };

const COMPUTE_API = "api-version=2026-04-01";
const ARM = "https://management.azure.com/";
let token: { value: string; until: number } | null = null; // the managed identity's, kept until 5 minutes before it expires

async function bearer() {
  if (token && Date.now() < token.until) return token.value;
  const imds = process.env.AZURE_IMDS_URL ?? "http://169.254.169.254";
  const res = await fetch(`${imds}/metadata/identity/oauth2/token?api-version=2018-02-01&resource=${encodeURIComponent(ARM)}`, { headers: { Metadata: "true" }, signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`managed identity token: ${res.status}`);
  const t = (await res.json()) as { access_token: string; expires_on: string };
  token = { value: t.access_token, until: Number(t.expires_on) * 1000 - 5 * 60_000 };
  return token.value;
}

export function azureVm(vmId = process.env.RECORDER_VM_ID): RecorderVm | null {
  if (!vmId) return null;
  const base = (process.env.AZURE_MANAGEMENT_URL ?? ARM).replace(/\/$/, "");
  const call = async (method: "GET" | "POST", action: string) => {
    const res = await fetch(`${base}${vmId}/${action}?${COMPUTE_API}`, { method, headers: { authorization: `Bearer ${await bearer()}` }, signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`recorder vm ${action}: ${res.status}`);
    return res;
  };
  return {
    async powerState() {
      const view = (await (await call("GET", "instanceView")).json()) as { statuses?: { code?: string }[] };
      return view.statuses?.find((s) => s.code?.startsWith("PowerState/"))?.code ?? "unknown";
    },
    start: async () => void (await call("POST", "start")),
    deallocate: async () => void (await call("POST", "deallocate")),
  };
}

const MIN = 60_000;

/** When this worker started: a silence from before it was running may be the main VM's own. */
const workerStart = () => new Date(Date.now() - process.uptime() * 1000);

/**
 * Starts the VM 10 minutes before a class to record, and deallocates it after the day's last class (recorderAction).
 * First it ends the classes that can't be recorded any more, and restarts a recorder that stopped during one (#129).
 * Azure failing is logged and tried again next minute; a database error is thrown, once the VM has been seen to.
 */
export async function runRecorderVm(now: Date, vm = azureVm(), watchingSince = workerStart()) {
  if (!vm) return;
  // Classes to record from 6 hours back (or the first still to be told about, if the worker was down since) to just over
  // the hour ahead, and every class the recorder has, whatever its Course, link or Session Change now says. The recorder's
  // are read last: one it takes in between is then in both lists, and never in neither, which would shut its VM down.
  const since = new Date(Math.min(+now - 360 * MIN, +((await firstDue()) ?? now)));
  let failure: unknown = null;
  const recordable = await recordableClasses(since, new Date(+now + 61 * MIN)).catch((e) => ((failure = e), null));
  const recorder = await recorderClasses(since);
  if (recordable) await endMissedClasses(now, recordable, recorder).catch((e) => (failure = e));

  const has: typeof recorder = [];
  for (const c of recorder) {
    const lost = recorderLost(c, now, watchingSince);
    if (!lost) has.push(c);
    else await failClass(c, lost).catch((e) => (has.push(c), log.error("a lost online class couldn't be ended", { onlineClassId: c.id, error: e })));
  }

  const power = await vm.powerState().catch((e) => (log.warn("recorder vm state unknown", { error: e }), "unknown"));
  for (const c of has.filter((x) => needsRestart(x, now, power, watchingSince))) {
    if (await beginRestart(c, now)) {
      log.warn("recorder stopped during a class: restarting its vm", { onlineClassId: c.id });
      c.restartAt = now;
    } else c.reportedAt = now; // heard from again while Azure answered
  }
  const classes = [...(recordable ?? []).filter((c) => c.status === "scheduled"), ...has]; // the recorder's own as they are now
  const action = recorderAction(now, classes, power);
  // With the classes to come unknown, the VM isn't deallocated: one may be about to start. The thrown error is told (§10).
  if (action && (recordable || action === "start" || has.some((c) => restarting(c, now)))) {
    log.info("recorder vm", { action });
    // Written before the start: if Azure starts the VM but its answer is lost, the next minute mustn't shut it down again.
    // A start that did fail is asked for again anyway, as the class still needs the VM.
    if (action === "start") for (const c of has.filter((x) => restarting(x, now))) await markRestarted(c.id, now);
    try {
      await vm[action]();
    } catch (e) {
      log.warn("recorder vm call failed", { action, error: e });
    }
  }
  // Also with the classes to come unknown: a VM left on for that is told like one that can't be shut down.
  await tellTrouble(now, vmTrying(now, classes, power));
  if (failure) throw failure;
}

/** The VM still isn't as asked: told once each time, after 30 minutes for shutting it down, or by the class's start for starting it. */
async function tellTrouble(now: Date, action: "start" | "deallocate" | null) {
  await db.delete(recorderVmTrying).where(action ? ne(recorderVmTrying.action, action) : undefined);
  if (!action) return;
  await db.insert(recorderVmTrying).values({ action, since: now }).onConflictDoNothing();
  const [t] = await db.select().from(recorderVmTrying).where(eq(recorderVmTrying.action, action));
  if (!t || +now - +t.since < TELL_AFTER_MIN[action] * MIN) return;
  for (const s of await db.select({ id: user.id }).from(user)) await raiseAlert(s.id, action === "start" ? "recorder_not_starting" : "recorder_not_shutting_down", {}, now, t.since);
}
