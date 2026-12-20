// The recorder VM's start and deallocate (#127, spec #124 D1, D3): every minute, through the main VM's managed identity,
// whose custom role can only read, start and deallocate that one VM. Off unless RECORDER_VM_ID (its Azure resource id) is set.
import { recordableClasses, recorderClasses } from "@/server/data/online-classes";
import { recorderAction } from "@/server/domain/recorder";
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

/** Starts the VM 10 minutes before a class to record, and deallocates it after the day's last class (recorderAction). */
export async function runRecorderVm(now: Date, vm = azureVm()) {
  if (!vm) return;
  // Classes to record from 6 hours back to just over the hour ahead, and every class the recorder has, whatever its Course,
  // link or Session Change now says.
  const classes = [...(await recordableClasses(new Date(+now - 360 * MIN), new Date(+now + 61 * MIN))), ...(await recorderClasses())];
  const action = recorderAction(now, classes, await vm.powerState());
  if (!action) return;
  log.info("recorder vm", { action });
  await vm[action]();
}
