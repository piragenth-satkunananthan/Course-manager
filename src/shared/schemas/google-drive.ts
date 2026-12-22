// Google Drive (#126): what Settings → Online classes shows. Never the token.
import * as z from "zod";

export const DriveView = z.object({
  available: z.boolean(), // the server's Google OAuth client is set up
  email: z.string().nullable(),
  connectedAt: z.string().nullable(),
  disconnectedAt: z.string().nullable(), // Google refused the connection; connect again
  almostFull: z.boolean(), // #129: under 1 GB was free at the last check
});
export type DriveView = z.infer<typeof DriveView>;

/** The ?drive= result the callback sends Settings back with. */
export const DRIVE_RESULTS = {
  connected: "Google Drive connected",
  denied: "Google Drive wasn't connected: access wasn't allowed",
  "no-drive": "Google Drive wasn't connected: allow Course-manager to add its own files to your Drive, then try again",
  failed: "Google Drive couldn't be connected. Try again.",
} as const;
