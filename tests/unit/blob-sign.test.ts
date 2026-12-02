// The SAS signer (#57) against a fixed example: signatures made by Microsoft's own SDK (`az storage blob generate-sas`)
// with Azurite's published development key, with and without spr=https.
import { expect, it } from "vitest";
import { sign } from "@/server/files/blob";

const key = "Eby8vdM02xNOcqFlqUwJPLlmEtlCDXJ1OUzFT50uSRZ6IFsuFq2UVErCz4I6tq/K1SZFPTOtr/KBHBeksoGMGw==";
const opts = { permissions: "r", expiry: new Date("2026-12-02T10:00:00Z"), contentType: "application/pdf", contentDisposition: 'inline; filename="a.pdf"', version: "2026-04-06" };
const cfg = (endpoint: string) => ({ endpoint, account: "devstoreaccount1", key, container: "attachments" });

it("signs like Microsoft's SDK, with and without spr=https", () => {
  const https = sign(cfg("https://x.blob.core.windows.net"), "u1/a1", opts);
  expect(https).toContain("spr=https");
  expect(https).toContain(`sig=${encodeURIComponent("2Wv1fzTbqVc+ecPh5Oh9yAWJQ3RefEzQv7fiAsgynb0=")}`);
  const http = sign(cfg("http://127.0.0.1:10010/devstoreaccount1"), "u1/a1", opts);
  expect(http).not.toContain("spr=");
  expect(http).toContain(`sig=${encodeURIComponent("o9AsJjdQu5/xVGuExmo+o/80ZEjpJz4A6q22g6ax42M=")}`);
  expect(http).toContain("rscd=inline%3B%20filename%3D%22a.pdf%22"); // spaces as %20, never "+"
});
