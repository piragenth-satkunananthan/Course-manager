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

// An address on zoom.us in a text, up to the first character a Zoom link doesn't have (WhatsApp's * ~ `, a curly quote).
// The host's length is bounded, so a long text can't make the search slow.
const ZOOM_ADDRESS = /(?<![a-z0-9])(?:https?:\/\/)?[a-z0-9.-]{0,100}zoom\.us\/[\w./?&=%+#:;,!@$-]+/gi;

/** #128: `text` with each Zoom address replaced by "Zoom": for what the AI writes, which is stored and exported as plain text. */
export const withoutZoomLinks = (text: string) => text.replace(ZOOM_ADDRESS, "Zoom");

/**
 * #128: the Zoom meeting links in a message's text, each once, as ZoomLink takes them (http:// read as https://, the
 * punctuation after a link left off). The AI never copies a link: the app takes it from the message with this.
 */
export function zoomLinksIn(text: string) {
  const found = [...text.matchAll(ZOOM_ADDRESS)].map((m) => {
    // A passcode can end in _, so a last _ is WhatsApp's italics only when one was opened earlier on the line.
    const line = text.slice(text.lastIndexOf("\n", m.index) + 1, m.index);
    const italic = (line.match(/(?<!\w)_|_(?!\w)/g)?.length ?? 0) % 2 === 1;
    return ZoomLink.safeParse(m[0].replace(/^http:/i, "https:").replace(italic ? /[.,;:!?_]+$/ : /[.,;:!?]+$/, ""));
  });
  return [...new Set(found.flatMap((r) => (r.success ? [r.data] : [])))];
}

/** Add, Change or Remove (link null) the link of one class, or of every class of its weekly Class Session. */
export const OnlineLinkSet = z
  .strictObject({ courseId: Id, classSessionId: Id.nullable(), date: IsoDate, startTime: LocalTime, endTime: LocalTime, every: z.boolean().default(false), link: ZoomLink.nullable() })
  .refine((v) => !v.every || !!v.classSessionId, { path: ["every"], message: "An extra session has no other classes" });
export type OnlineLinkSet = z.output<typeof OnlineLinkSet>;

export const OnlineLinkForm = z.strictObject({ link: ZoomLink, every: z.boolean() });
export type OnlineLinkForm = z.output<typeof OnlineLinkForm>;

const Reason = z.string().trim().max(200).optional(); // why it failed or was skipped, in words the Student reads

/** What the recorder reports for the class it was given (D4). done (with its Drive file) and failed are the last. */
export const RecorderStatus = z
  .strictObject({
    status: z.enum(["waiting_room", "recording", "uploading", "done", "failed", "skipped"]),
    reason: Reason,
    error: Reason, // the same as reason: the name the recorder's contract uses for a failure
    driveFileId: z.string().regex(/^[\w-]{1,200}$/).optional(), // Drive's id for the uploaded file; only with done
    durationSeconds: z.number().int().positive().max(86_400).optional(), // the recording's length, from ffmpeg; only with done
  })
  .refine((v) => (v.status === "done") === !!v.driveFileId, { path: ["driveFileId"], message: "done comes with its Drive file, and only done" })
  .refine((v) => v.status === "done" || v.durationSeconds === undefined, { path: ["durationSeconds"], message: "only done has a length" });

/** The recorder asks where to upload its recording (#127): a resumable upload session in the Course's Drive folder. */
export const RecorderUpload = z.strictObject({
  name: z.string().trim().min(1).max(200).regex(/^[^/\\]+$/),
  sizeBytes: z.number().int().positive(),
  mimeType: z.literal("video/mp4"),
});
export type RecorderUpload = z.output<typeof RecorderUpload>;
