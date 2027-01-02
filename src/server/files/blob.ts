// Attachments' Blob storage (M2, #57; design M2 Blob storage): the Blob REST API through fetch, no SDK. Every link is a
// service SAS for one blob, signed with HMAC-SHA256 from the account key. There is no list call.
import { createHmac } from "node:crypto";

export type BlobConfig = { endpoint: string; account: string; key: string; container: string };
export const VERSION = "2022-11-02";

export function blobConfig(env = process.env): BlobConfig {
  const { ATTACHMENTS_BLOB_ENDPOINT: endpoint, ATTACHMENTS_ACCOUNT: account, ATTACHMENTS_ACCOUNT_KEY: key, ATTACHMENTS_CONTAINER: container = "attachments" } = env;
  if (!endpoint || !account || !key) throw new Error("Attachments storage is not configured");
  return { endpoint: endpoint.replace(/\/$/, ""), account, key, container };
}

/**
 * The worker's storage access (M3, #119; ADR-0001): a container link that can only create and read blobs, tied to a
 * stored access policy so it can be revoked. The worker never has the account key, so it can't delete anything.
 */
export type WorkerStorage = { endpoint: string; container: string; sas: string };

/** null until the production step is done: files then wait, unsaved, and nothing else is affected. */
export function workerStorage(env = process.env): WorkerStorage | null {
  const { ATTACHMENTS_BLOB_ENDPOINT: endpoint, ATTACHMENTS_WORKER_SAS: sas, ATTACHMENTS_CONTAINER: container = "attachments" } = env;
  return endpoint && sas ? { endpoint: endpoint.replace(/\/$/, ""), container, sas: sas.replace(/^\?/, "") } : null;
}

const iso = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, "Z");

/**
 * A service SAS query string for one blob (string-to-sign for version 2020-12-06 and later). `spr=https` is added when
 * the endpoint is https (always in production; Azurite runs over http).
 */
export function sign(cfg: BlobConfig, blobName: string, o: { permissions: string; expiry: Date; contentType?: string; contentDisposition?: string; version?: string }) {
  const sv = o.version ?? VERSION;
  const spr = cfg.endpoint.startsWith("https://") ? "https" : "";
  const se = iso(o.expiry);
  const toSign = [
    o.permissions, "", se, `/blob/${cfg.account}/${cfg.container}/${blobName}`, "", "", spr, sv, "b", "", "",
    "", o.contentDisposition ?? "", "", "", o.contentType ?? "",
  ].join("\n");
  const sig = createHmac("sha256", Buffer.from(cfg.key, "base64")).update(toSign, "utf8").digest("base64");
  // encodeURIComponent, not URLSearchParams: a space must be %20, because "+" isn't read as a space in rscd.
  const q: [string, string][] = [["sp", o.permissions], ["se", se], ...(spr ? [["spr", spr] as [string, string]] : []), ["sv", sv], ["sr", "b"]];
  if (o.contentDisposition) q.push(["rscd", o.contentDisposition]);
  if (o.contentType) q.push(["rsct", o.contentType]);
  q.push(["sig", sig]);
  return q.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&");
}

const blobUrl = (cfg: Pick<BlobConfig, "endpoint" | "container">, blobName: string) => `${cfg.endpoint}/${cfg.container}/${blobName.split("/").map(encodeURIComponent).join("/")}`;

/** A link that can only create this one blob ("c"), for 10 minutes. */
export function uploadUrl(cfg: BlobConfig, blobName: string, now = new Date()) {
  const expiresAt = new Date(now.getTime() + 10 * 60_000);
  return { url: `${blobUrl(cfg, blobName)}?${sign(cfg, blobName, { permissions: "c", expiry: expiresAt })}`, expiresAt };
}

/** A link that can only read this blob, for 5 minutes, with our content type and download name. */
export function readUrl(cfg: BlobConfig, blobName: string, contentType: string, contentDisposition: string, now = new Date()) {
  return `${blobUrl(cfg, blobName)}?${sign(cfg, blobName, { permissions: "r", expiry: new Date(now.getTime() + 5 * 60_000), contentType, contentDisposition })}`;
}

/** The first 8 bytes and the total size from one ranged GET, or null when the blob doesn't exist. */
export async function firstBytes(cfg: BlobConfig, blobName: string) {
  return readStart(`${blobUrl(cfg, blobName)}?${sign(cfg, blobName, { permissions: "r", expiry: new Date(Date.now() + 60_000) })}`);
}

/** The same check through the worker's link. */
export const workerFirstBytes = (s: WorkerStorage, blobName: string) => readStart(`${blobUrl(s, blobName)}?${s.sas}`);

/** Writes a new blob through the worker's link, all or nothing. */
export async function workerPutBlob(s: WorkerStorage, blobName: string, bytes: Uint8Array<ArrayBuffer>, contentType: string) {
  const res = await fetch(`${blobUrl(s, blobName)}?${s.sas}`, {
    method: "PUT",
    headers: { "x-ms-blob-type": "BlockBlob", "x-ms-version": VERSION, "content-type": contentType },
    body: bytes,
    signal: AbortSignal.timeout(60_000), // deleting a Note or Course waits for this
  });
  if (!res.ok) throw new Error(`Blob write failed (${res.status})`); // never the URL: it holds the link
}

/** A whole file through the worker's link, or null when it doesn't exist. */
export async function workerGetBlob(s: WorkerStorage, blobName: string) {
  const res = await fetch(`${blobUrl(s, blobName)}?${s.sas}`, { headers: { "x-ms-version": VERSION }, signal: AbortSignal.timeout(60_000) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Blob read failed (${res.status})`);
  return new Uint8Array(await res.arrayBuffer());
}

async function readStart(url: string) {
  const res = await fetch(url, { headers: { range: "bytes=0-7", "x-ms-version": VERSION } });
  if (res.status === 404) return null;
  if (!res.ok && res.status !== 416) throw new Error(`Blob read failed (${res.status})`);
  if (res.status === 416) return { bytes: new Uint8Array(), size: 0 }; // an empty blob has no byte 0
  const total = Number(res.headers.get("content-range")?.split("/")[1] ?? res.headers.get("content-length"));
  return { bytes: new Uint8Array(await res.arrayBuffer()), size: total };
}

/** The blob's bytes as a stream (never buffered), or null when it doesn't exist. */
export async function openBlob(cfg: BlobConfig, blobName: string) {
  const res = await fetch(`${blobUrl(cfg, blobName)}?${sign(cfg, blobName, { permissions: "r", expiry: new Date(Date.now() + 10 * 60_000) })}`, { headers: { "x-ms-version": VERSION } });
  if (res.status === 404) return null;
  if (!res.ok || !res.body) throw new Error(`Blob read failed (${res.status})`);
  return res.body;
}

/** Deletes a blob; "not found" counts as done. */
export async function deleteBlob(cfg: BlobConfig, blobName: string) {
  const res = await fetch(`${blobUrl(cfg, blobName)}?${sign(cfg, blobName, { permissions: "d", expiry: new Date(Date.now() + 60_000) })}`, {
    method: "DELETE",
    headers: { "x-ms-version": VERSION },
  });
  if (!res.ok && res.status !== 404) throw new Error(`Blob delete failed (${res.status})`);
}
