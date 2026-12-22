// The WhatsApp Link (design files 60, 61, 62): the only code that opens or closes the socket. It pairs by phone
// code, follows the disconnect table (§8), syncs group names, and feeds messages to Ingest. It never sends
// messages, presence or read receipts.
import makeWASocket, { fetchLatestWaWebVersion, jidNormalizedUser, makeCacheableSignalKeyStore, type WASocket } from "baileys";
import { eq } from "drizzle-orm";
import pino, { type DestinationStream } from "pino";
import { db } from "@/server/db/client";
import { recordHealth } from "@/server/data/health";
import { waGroup, waSession } from "@/server/db/schema";
import { log, safeMessage } from "@/server/log";
import { downloader } from "../files/download";
import { raiseAlert } from "@/server/data/alerts";
import { loadAuthState, wipeAuth } from "./auth-store";

type Auth = Awaited<ReturnType<typeof loadAuthState>>;
import { disconnectAction } from "./disconnect";
import type { Ingest } from "./ingest";

const PAIRING_TIMEOUT_MS = 3 * 60_000;
const GROUP_SYNC_MS = 6 * 3_600_000;
const DEVICE_LIMIT = "WhatsApp's linked-device limit is reached. Remove a device in WhatsApp → Linked devices, then try again.";

type Status = "unlinked" | "pairing" | "connected" | "logged_out" | "error";

/** Baileys' own logs: what went wrong and nothing else, because its other fields hold WhatsApp ids and message content. */
export const libraryLogger = (to?: DestinationStream) =>
  pino({ level: "error", formatters: { log: ({ err, error }) => ({ err, error }) }, serializers: { err: safeMessage, error: safeMessage } }, to);

export class WhatsAppLink {
  private sock: WASocket | null = null;
  private open = false;
  private attempt = 0;
  private pairingPhone: string | null = null;
  private pairingTimer: NodeJS.Timeout | null = null;
  private groupTimer: NodeJS.Timeout | null = null;
  private generation = 0; // ignores events from a socket that has been replaced
  private auth: Auth | null = null; // kept across reconnects: after pairing, restartRequired reconnects with these creds

  constructor(
    private readonly studentId: string,
    private readonly key: Buffer,
    private readonly ingest: Ingest,
  ) {}

  /** At startup: reconnect if a link exists. */
  async start() {
    const [s] = await db.select({ creds: waSession.credsEnc, status: waSession.status }).from(waSession).where(eq(waSession.studentId, this.studentId));
    if (s?.creds && s.status === "connected") await this.connect();
  }

  /** Pairing (file 61): fresh credentials, then a code for the phone number once the socket is connecting. */
  async startPairing(phone: string) {
    const previous = this.sock;
    this.close();
    await previous?.logout().catch(() => undefined); // re-pairing while linked removes the old device too
    await wipeAuth(this.studentId);
    this.auth = null;
    this.pairingPhone = phone;
    await this.setStatus("pairing", { pairingCode: null, lastError: null });
    this.pairingTimer = setTimeout(() => void this.failPairing("Pairing timed out; try again."), PAIRING_TIMEOUT_MS);
    await this.connect();
  }

  /** Unlinking from Settings: log out on WhatsApp's side too, then forget everything. */
  async unlink() {
    const sock = this.sock;
    this.close();
    await sock?.logout().catch(() => undefined);
    await wipeAuth(this.studentId);
    this.auth = null;
    await this.setStatus("unlinked", { pairingCode: null, lastError: null, disconnectedAt: null });
    await this.health(true, "unlinked"); // deliberately unlinked counts as healthy (§10)
  }

  /** Stores what has arrived before the worker exits: WhatsApp won't send it again. */
  async stop() {
    this.close();
    await this.ingest.saved();
  }

  /** On request from Settings (file 62): fetches the group names now, not at the next 6-hour sync. */
  async refreshGroups() {
    if (this.sock && this.open) await this.syncGroups(this.sock);
  }

  /** How the file saver downloads (M3, #119); null while WhatsApp isn't connected. */
  downloader() {
    return this.sock && this.open ? downloader(this.sock) : null;
  }

  private close() {
    this.generation++;
    if (this.pairingTimer) clearTimeout(this.pairingTimer);
    if (this.groupTimer) clearInterval(this.groupTimer);
    this.pairingTimer = this.groupTimer = null;
    this.sock?.end(undefined);
    this.sock = null;
    this.open = false;
  }

  private async connect() {
    const gen = ++this.generation;
    const auth = (this.auth ??= await loadAuthState(this.studentId, this.key));
    await auth.flush();
    const logger = libraryLogger();
    // WhatsApp refuses an out-of-date web client with 405, and Baileys' bundled version ages (Dec 2026 outage).
    // Falls back to the bundled version when web.whatsapp.com can't be reached.
    const { version, error } = await fetchLatestWaWebVersion({ signal: AbortSignal.timeout(10_000) });
    if (gen !== this.generation) return; // closed or replaced while fetching
    if (error) log.warn("whatsapp web version not fetched; using Baileys' own", { error });
    const sock = makeWASocket({
      version,
      auth: { creds: auth.creds, keys: makeCacheableSignalKeyStore(auth.keys, logger) },
      logger,
      markOnlineOnConnect: false, // keeps notifications on the phone
      syncFullHistory: false,
      shouldSyncHistoryMessage: () => false, // no look-back
      shouldIgnoreJid: this.ingest.shouldIgnoreJid, // unlinked chats are dropped before decryption
    });
    this.sock = sock;
    const live = () => gen === this.generation;
    let codeRequested = false;

    sock.ev.on("creds.update", () => void auth.saveCreds());
    this.ingest.listen(sock.ev, live, {
      admins: async (group) => {
        // Messages wait for this, and Docker gives the worker 10 s to store them when it stops.
        const late = new Promise<never>((_, reject) => setTimeout(() => reject(new Error("no answer in 4 s")), 4_000).unref());
        const { participants } = await Promise.race([sock.groupMetadata(group), late]);
        return participants.filter((p) => p.admin).flatMap((p) => [p.id, p.lid, p.phoneNumber].filter((id): id is string => !!id));
      },
      otherId: (id) => (id.endsWith("@lid") ? sock.signalRepository.lidMapping.getPNForLID(id) : sock.signalRepository.lidMapping.getLIDForPN(id, { useUSync: false })),
    });

    sock.ev.on("connection.update", async (u) => {
      if (!live()) return;
      try {
        // Only once the QR event shows the handshake is done: asking on "connecting" gets a 401 from WhatsApp.
        if (this.pairingPhone && !auth.creds.registered && !codeRequested && u.qr) {
          codeRequested = true;
          const code = await sock.requestPairingCode(this.pairingPhone).catch((e) => void log.warn("whatsapp refused a pairing code", { error: e }));
          if (!live()) return;
          if (!code) return await this.failPairing("WhatsApp didn't give a code. Check the number and try again.");
          await this.setStatus("pairing", { pairingCode: code });
        }
        if (u.connection === "open") await this.opened(sock);
        if (u.connection === "close") await this.closed((u.lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode, u.lastDisconnect?.error?.message);
      } catch (e) {
        log.error("whatsapp connection handling failed", { error: e });
      }
    });
  }

  private async opened(sock: WASocket) {
    this.open = true;
    this.attempt = 0;
    this.pairingPhone = null;
    if (this.pairingTimer) clearTimeout(this.pairingTimer);
    this.pairingTimer = null;
    this.ingest.setOwnJids([sock.user?.id, sock.user?.lid].filter((j): j is string => !!j).map(jidNormalizedUser));
    await this.setStatus("connected", { pairingCode: null, lastError: null, lastConnectedAt: new Date(), disconnectedAt: null });
    await this.health(true);
    await this.syncGroups(sock);
    if (this.groupTimer) clearInterval(this.groupTimer);
    this.groupTimer = setInterval(() => void this.syncGroups(sock), GROUP_SYNC_MS);
  }

  private async closed(code: number | undefined, message: string | undefined) {
    this.open = false;
    const pairing = this.pairingPhone !== null;
    const action = disconnectAction(code, this.attempt, message);
    log.warn("whatsapp closed", { code, action: action.action, reason: message });

    // While pairing, restartRequired is the normal next step; any other close ends the attempt with a readable error.
    if (pairing && !(action.action === "reconnect" && action.delayMs === 0)) {
      // shortcut: WhatsApp's exact signal for the linked-device limit isn't documented; this matches on the message.
      return this.failPairing(/limit|device/i.test(message ?? "") ? DEVICE_LIMIT : "Linking didn't finish. Check the code and try again.");
    }
    this.sock = null;
    if (this.groupTimer) clearInterval(this.groupTimer);
    this.groupTimer = null;
    if (action.action === "logged_out") {
      await wipeAuth(this.studentId);
      this.auth = null;
      await this.setStatus("logged_out", { disconnectedAt: new Date(), lastError: "WhatsApp logged this device out. Link it again from Settings." });
      await this.health(false, "logged out");
      await raiseAlert(this.studentId, "whatsapp_logged_out", { code }, new Date());
    } else if (action.action === "replaced" || action.action === "mismatch") {
      await this.setStatus("error", { disconnectedAt: new Date(), lastError: action.action === "replaced" ? "Another copy of the app connected to WhatsApp." : "WhatsApp reported a multi-device mismatch." });
      await this.health(false, action.action);
      await raiseAlert(this.studentId, action.action === "replaced" ? "whatsapp_replaced" : "whatsapp_mismatch", { code }, new Date());
    } else {
      if (action.delayMs > 0) {
        this.attempt++;
        await this.health(false, `reconnecting after ${code}`);
      }
      const gen = this.generation;
      setTimeout(() => void (gen === this.generation && this.connect()), action.delayMs);
    }
  }

  private async failPairing(lastError: string) {
    this.close();
    this.pairingPhone = null;
    await wipeAuth(this.studentId);
    this.auth = null;
    // Never linked, so no "disconnected" banner: disconnectedAt stays empty.
    await this.setStatus("error", { pairingCode: null, lastError, disconnectedAt: null });
  }

  /** Group names (file 62): after pairing, every 6 hours, and when Settings asks. Links belong to the Student and aren't touched. */
  private async syncGroups(sock: WASocket) {
    try {
      const groups = Object.values(await sock.groupFetchAllParticipating());
      for (const g of groups) {
        await db
          .insert(waGroup)
          .values({ studentId: this.studentId, waJid: g.id, subject: g.subject || g.id })
          .onConflictDoUpdate({ target: [waGroup.studentId, waGroup.waJid], set: { subject: g.subject || g.id } });
      }
    } catch (e) {
      log.warn("group sync failed", { error: e });
    }
  }

  private setStatus(status: Status, extra: Partial<typeof waSession.$inferInsert> = {}) {
    return db.update(waSession).set({ status, ...extra }).where(eq(waSession.studentId, this.studentId));
  }

  private health(ok: boolean, detail?: string) {
    return recordHealth("wa_socket", ok, detail ?? null);
  }
}
