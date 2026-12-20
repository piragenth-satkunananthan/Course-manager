// Online classes (#127, spec #124): a Zoom link on a class, and what the recorder reports.
import * as z from "zod";
import { Id, IsoDate, LocalTime } from "./common";

const NOT_ZOOM = "Paste a Zoom meeting link, like https://zoom.us/j/1234567890";

/** D10: Zoom meeting links only, on zoom.us or any subdomain of it. Taken without https:// too; parsed, so a look-alike host fails. */
export const ZoomLink = z
  .string()
  .trim()
  .max(500, NOT_ZOOM)
  .transform((s) => (/^[a-z]+:\/\//i.test(s) ? s : `https://${s}`))
  .refine((s) => {
    try {
      const u = new URL(s);
      return u.protocol === "https:" && (u.hostname === "zoom.us" || u.hostname.endsWith(".zoom.us")) && !u.username && !u.password && /^\/j\/\d{9,11}\/?$/.test(u.pathname);
    } catch {
      return false;
    }
  }, NOT_ZOOM);

/**
 * #128: the Zoom meeting links in a message's text, each once, as ZoomLink takes them (http:// read as https://, the
 * punctuation after a link left off). The AI never copies a link: the app takes it from the message with this.
 */
export function zoomLinksIn(text: string) {
  const found = (text.match(/\b(?:https?:\/\/)?[\w.-]*zoom\.us\/j\/[^\s<>"'()[\]]+/gi) ?? []).map((s) => ZoomLink.safeParse(s.replace(/^http:/i, "https:").replace(/[.,;:!?]+$/, "")));
  return [...new Set(found.flatMap((r) => (r.success ? [r.data] : [])))];
}

/** Add, Change or Remove (link null) the link of one class, or of every class of its weekly Class Session. */
export const OnlineLinkSet = z
  .strictObject({ courseId: Id, classSessionId: Id.nullable(), date: IsoDate, startTime: LocalTime, endTime: LocalTime, every: z.boolean().default(false), link: ZoomLink.nullable() })
  .refine((v) => !v.every || !!v.classSessionId, { path: ["every"], message: "An extra session has no other classes" });
export type OnlineLinkSet = z.output<typeof OnlineLinkSet>;

export const OnlineLinkForm = z.strictObject({ link: ZoomLink, every: z.boolean() });
export type OnlineLinkForm = z.output<typeof OnlineLinkForm>;

/** What the recorder reports for the class it was given (D4). done and failed are the last. */
export const RecorderStatus = z.strictObject({
  status: z.enum(["waiting_room", "recording", "uploading", "done", "failed", "skipped"]),
  reason: z.string().trim().max(200).optional(), // why it failed or was skipped, in words the Student reads
});
