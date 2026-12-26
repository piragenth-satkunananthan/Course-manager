// Azure Document Intelligence turns a photo or a scanned PDF from a Class Group into text (#140, ADR-0010). Its free plan
// reads 2 pages of a file and takes one request a second. The result is deleted there as soon as it is here.
import * as z from "zod";
import { azureToken } from "../azure-token";

const API = "api-version=2024-11-30";
const RESOURCE = "https://cognitiveservices.azure.com/";
export const MAX_CHARS = 60_000; // as for any Class File (F10)
const SURE = 0.8; // Azure's own confidence in a word, from 0 to 1

const Result = z.object({
  status: z.enum(["notStarted", "running", "succeeded", "failed"]),
  analyzeResult: z.object({
    content: z.string(),
    pages: z.array(z.object({ words: z.array(z.object({ content: z.string(), confidence: z.number() })).optional() })),
  }).optional(),
});

/** `unsure`: words with a digit (codes, dates, times) that Azure itself isn't sure of. */
export type PhotoText = { text: string; pages: number; truncated: boolean; unsure: string[] };
/** `only`: these pages of a PDF, not its first 2. */
export type ReadPhoto = (bytes: Uint8Array<ArrayBuffer>, only?: number[]) => Promise<PhotoText>;

/** The free pages of the month are used up, or Azure refused this file: trying again soon can't help. */
export class PhotoRefused extends Error {}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Null until PHOTO_READER_URL (the resource's own address) is set: then photos stay "couldn't read". */
export function photoReader(url = process.env.PHOTO_READER_URL, o: { everyMs?: number; timeoutMs?: number } = {}): ReadPhoto | null {
  if (!url) return null;
  const base = new URL(url);
  const call = async (method: "GET" | "POST" | "DELETE", to: URL, body?: Uint8Array<ArrayBuffer>) => {
    const res = await fetch(to, {
      method, body, redirect: "error", signal: AbortSignal.timeout(60_000),
      headers: { authorization: `Bearer ${await azureToken(RESOURCE)}`, ...(body && { "content-type": "application/octet-stream" }) },
    });
    if (res.ok) return res;
    // Never the reply's text: it could quote the photo.
    if ([400, 403, 413, 415].includes(res.status)) throw new PhotoRefused(`photo reader: ${res.status}`);
    throw new Error(`photo reader: ${res.status}`);
  };
  return async (bytes, only) => {
    const sent = await call("POST", new URL(`/documentintelligence/documentModels/prebuilt-layout:analyze?${API}&outputContentFormat=markdown${only ? `&pages=${only.join(",")}` : ""}`, base), bytes);
    const result = new URL(sent.headers.get("operation-location") ?? "", base);
    if (result.origin !== base.origin) throw new Error("photo reader: an answer from another address"); // the token goes there
    const until = Date.now() + (o.timeoutMs ?? 120_000);
    try {
      for (;;) {
        await sleep(o.everyMs ?? 2_000);
        const r = Result.parse(await (await call("GET", result)).json());
        if (r.status === "failed") throw new PhotoRefused("photo reader: failed");
        if (r.status === "succeeded" && r.analyzeResult) {
          const { content, pages } = r.analyzeResult;
          const words = pages.flatMap((p) => p.words ?? []);
          return {
            text: content.slice(0, MAX_CHARS), pages: pages.length, truncated: content.length > MAX_CHARS,
            unsure: [...new Set(words.filter((w) => w.confidence < SURE && /\d/.test(w.content)).map((w) => w.content))],
          };
        }
        if (Date.now() > until) throw new Error("photo reader: no answer in time");
      }
    } finally {
      await call("DELETE", result).catch(() => undefined); // Azure deletes it itself after 24 hours
    }
  };
}
