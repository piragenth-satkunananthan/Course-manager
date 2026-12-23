// Seam: PUT and DELETE /api/v1/phone (#192), called as the Android app calls them.
import { beforeEach, expect, it } from "vitest";
import * as phoneRoute from "@/app/api/v1/phone/route";
import { decrypt, loadKey } from "@/server/crypto";
import { pool } from "@/server/db/client";
import { PASSWORD, resetData, seedStudent } from "./api";
import { AppClient } from "./app-client";

const KEY = Buffer.alloc(32, 1).toString("base64");
const OTHER_KEY = Buffer.alloc(32, 2).toString("base64");
const EMAIL = "student@example.com";

let studentId: string;
let app: AppClient;

const signedIn = async (email = EMAIL) => {
  const client = new AppClient();
  expect((await client.signIn(email, PASSWORD)).status).toBe(200);
  return client;
};
const put = (client: AppClient, body: unknown = { address: "address-1", key: KEY }, origin?: string | null) =>
  client.call(phoneRoute.PUT, "PUT", "/api/v1/phone", { body, ...(origin !== undefined && { origin }) });
const remove = (client: AppClient, origin?: string) => client.call(phoneRoute.DELETE, "DELETE", "/api/v1/phone", { origin });
const phones = async () => (await pool.query("select id, student_id, session_id, address, key_enc, address_gone_at from phone order by created_at")).rows;
const sessionIds = async () => (await pool.query("select id from session where user_id = $1 order by created_at", [studentId])).rows.map((r) => r.id);

beforeEach(async () => {
  await resetData();
  studentId = (await seedStudent(EMAIL)).id;
  await pool.query("delete from session");
  app = await signedIn();
});

it("PUT keeps the phone with its session, and a repeat changes nothing", async () => {
  expect(await put(app)).toMatchObject({ status: 204, json: null });
  const before = await phones();
  expect(before).toMatchObject([{ student_id: studentId, session_id: (await sessionIds())[0], address: "address-1" }]);
  expect(await put(app)).toMatchObject({ status: 204, json: null });
  expect(await phones()).toMatchObject([{ id: before[0].id, session_id: before[0].session_id, address: "address-1" }]);
});

it("two PUTs at once leave one phone", async () => {
  const replies = await Promise.all([put(app), put(app), put(app, { address: "address-2", key: KEY })]);
  expect(replies.map((r) => r.status)).toEqual([204, 204, 204]);
  expect(await phones()).toHaveLength(1);
});

it("the phone's key is stored encrypted", async () => {
  await put(app);
  const [{ key_enc }] = await phones();
  expect(key_enc.includes(KEY)).toBe(false);
  expect(key_enc.includes(Buffer.from(KEY, "base64"))).toBe(false);
  expect(decrypt(key_enc, loadKey())).toBe(KEY);
});

it("a new address for the same session, and the same address for a new session, keep the phone", async () => {
  await put(app);
  const [{ id }] = await phones();
  await put(app, { address: "address-2", key: KEY });
  expect(await phones()).toMatchObject([{ id, address: "address-2" }]);

  const later = await signedIn();
  await put(later, { address: "address-2", key: OTHER_KEY });
  const [kept, ...rest] = await phones();
  expect(rest).toEqual([]);
  expect(kept).toMatchObject({ id, session_id: (await sessionIds())[1] });
  expect(decrypt(kept.key_enc, loadKey())).toBe(OTHER_KEY);
});

it("a session that takes over an address leaves only the phone with that address", async () => {
  await put(app);
  const second = await signedIn();
  await put(second, { address: "address-2", key: KEY });
  const [first] = await phones();
  await put(second); // the first phone's address
  expect(await phones()).toMatchObject([{ id: first.id, address: "address-1", session_id: (await sessionIds())[1] }]);
});

it("an address that was another Student's moves", async () => {
  await put(app);
  const [{ id: old }] = await phones();
  const other = await seedStudent("other@example.com");
  await put(await signedIn("other@example.com"));
  const now = await phones();
  expect(now).toMatchObject([{ student_id: other.id, address: "address-1" }]);
  expect(now[0].id).not.toBe(old); // a new phone: nothing sent to the first Student counts for it
});

it("asks the app to register again when Firebase had dropped the address, once", async () => {
  await put(app);
  await pool.query("update phone set address_gone_at = now()");
  expect(await put(app)).toMatchObject({ status: 200, json: { registerAgain: true } });
  expect(await phones()).toMatchObject([{ address_gone_at: null }]);
  expect((await put(app)).status).toBe(204);

  await pool.query("update phone set address_gone_at = now()");
  expect((await put(app, { address: "address-2", key: KEY })).status).toBe(204); // a new address is the repair
  expect(await phones()).toMatchObject([{ address: "address-2", address_gone_at: null }]);
});

it("DELETE removes only this session's phone, and is 204 when there is none", async () => {
  await put(app);
  const second = await signedIn();
  expect((await remove(second)).status).toBe(204);
  expect(await phones()).toHaveLength(1);
  await put(second, { address: "address-2", key: KEY });
  expect(await remove(second)).toMatchObject({ status: 204, json: null });
  expect(await phones()).toMatchObject([{ address: "address-1" }]);
});

it("a bad address or key is 400 with its field; a wrong Origin 403; no session 401", async () => {
  const bad = async (body: object) => {
    const { status, json } = await put(app, body);
    expect(status).toBe(400);
    return Object.keys(json.error.fieldErrors);
  };
  for (const address of [undefined, "", "a b", "a".repeat(501)]) expect(await bad({ address, key: KEY })).toEqual(["address"]);
  for (const key of [undefined, "", KEY.slice(0, -1), Buffer.alloc(31).toString("base64"), Buffer.alloc(33).toString("base64")]) expect(await bad({ address: "address-1", key })).toEqual(["key"]);
  await bad({ address: "address-1", key: KEY, studentId: "someone" });
  for (const origin of [null, "https://elsewhere.example"]) expect(await put(app, undefined, origin)).toMatchObject({ status: 403, json: { error: { code: "FORBIDDEN_ORIGIN" } } });
  expect((await remove(app, "https://elsewhere.example")).status).toBe(403);
  expect((await put(new AppClient())).status).toBe(401);
  expect((await remove(new AppClient())).status).toBe(401);
  expect(await phones()).toEqual([]);
});
