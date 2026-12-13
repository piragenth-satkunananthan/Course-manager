// The test database, shared by the integration and end-to-end suites.
import { createHmac } from "node:crypto";
import type { Pool } from "pg";

export const TEST_DATABASE_URL = process.env.DATABASE_URL_TEST ?? "postgres://app:app@127.0.0.1:5432/course_manager_test";

// Azurite, Microsoft's local Blob emulator, with its published development account (Attachments, #57).
export const AZURITE_ENV = {
  ATTACHMENTS_BLOB_ENDPOINT: process.env.AZURITE_BLOB_ENDPOINT ?? "http://127.0.0.1:10010/devstoreaccount1",
  ATTACHMENTS_ACCOUNT: "devstoreaccount1",
  ATTACHMENTS_ACCOUNT_KEY: "Eby8vdM02xNOcqFlqUwJPLlmEtlCDXJ1OUzFT50uSRZ6IFsuFq2UVErCz4I6tq/K1SZFPTOtr/KBHBeksoGMGw==",
  ATTACHMENTS_CONTAINER: "attachments",
};

/**
 * The worker's link (#119), as Azure would generate it from the stored access policy "worker" (create and read only)
 * that scripts/azurite-setup.sh makes. Signed here so the tests need no output from that script.
 */
export function workerSas() {
  const { ATTACHMENTS_ACCOUNT: account, ATTACHMENTS_ACCOUNT_KEY: key, ATTACHMENTS_CONTAINER: container } = AZURITE_ENV;
  const toSign = ["", "", "", `/blob/${account}/${container}`, "worker", "", "", "2022-11-02", "c", "", "", "", "", "", "", ""].join("\n");
  const sig = createHmac("sha256", Buffer.from(key, "base64")).update(toSign, "utf8").digest("base64");
  return `sv=2022-11-02&sr=c&si=worker&sig=${encodeURIComponent(sig)}`;
}

export const resetDatabase = (pool: Pool) =>
  pool.query("drop schema if exists public cascade; drop schema if exists drizzle cascade; create schema public;");
