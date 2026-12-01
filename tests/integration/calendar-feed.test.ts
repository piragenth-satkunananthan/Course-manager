// Seam: the Calendar Feed (#60) against a real Postgres: a valid fetch serves the Student's calendar and records the
// fetch; a reset, turning off or deleting the account stops the old link; the other Student's data never appears.
import { beforeAll, describe, expect, it } from "vitest";
import * as feed from "@/app/api/feed/[token]/route";
import * as assignments from "@/app/api/v1/assignments/route";
import * as calendarFeed from "@/app/api/v1/calendar-feed/route";
import * as classSessions from "@/app/api/v1/courses/[id]/class-sessions/route";
import * as courses from "@/app/api/v1/courses/route";
import * as semesters from "@/app/api/v1/semesters/route";
import { getCalendarFeed } from "@/server/data/calendar-feed";
import { addDays, todayIn } from "@/server/domain/time";
import { pool } from "@/server/db/client";
import { client, resetData, seedStudent } from "./api";

let a: ReturnType<typeof client>;
let b: ReturnType<typeof client>;
let aId: string;
const fetchFeed = async (url: string) => {
  const token = url.split("/api/feed/")[1]!;
  return feed.GET(new Request(url), { params: Promise.resolve({ token }) });
};
async function seed(who: typeof a, code: string, title: string) {
  const today = todayIn();
  const semesterId = (await who(semesters.POST, "POST", "/semesters", { body: { name: "S", startDate: addDays(today, -30), endDate: addDays(today, 60) } })).json.id;
  const courseId = (await who(courses.POST, "POST", "/courses", { body: { semesterId, code, name: "N", colour: "blue" } })).json.id;
  await who(classSessions.POST, "POST", `/courses/${courseId}/class-sessions`, { params: { id: courseId }, body: { kind: "lecture", weekday: 2, startTime: "10:00", endTime: "12:00", location: "B2" } });
  await who(assignments.POST, "POST", "/assignments", { body: { courseId, title, dueDate: addDays(today, 5) } });
}

beforeAll(async () => {
  await resetData();
  const sa = await seedStudent("a@example.com");
  a = client(sa.cookie);
  aId = sa.id;
  b = client((await seedStudent("b@example.com")).cookie);
  await seed(a, "CS2010", "Lab 4 report");
  await seed(b, "MA9999", "Secret essay");
});

describe("Calendar Feed", () => {
  it("serves the Student's classes and Deadlines, records the fetch, and stores only a hash", async () => {
    expect(await getCalendarFeed(aId)).toEqual({ active: false, createdAt: null, lastUsedAt: null });
    const made = await a(calendarFeed.POST, "POST", "/calendar-feed");
    expect(made.status).toBe(201);
    expect(made.json.url).toMatch(/\/api\/feed\/[A-Za-z0-9_-]{43}\.ics$/);
    const token = made.json.url.split("/api/feed/")[1].replace(".ics", "");
    expect(JSON.stringify((await pool.query("select * from calendar_feed_token")).rows)).not.toContain(token);

    const res = await fetchFeed(made.json.url);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/calendar; charset=utf-8");
    expect(res.headers.get("x-robots-tag")).toBe("noindex");
    const ics = await res.text();
    expect(ics).toContain("SUMMARY:CS2010 Lecture");
    expect(ics).toContain("SUMMARY:Due: CS2010 Lab 4 report (time not announced)");
    expect(ics).not.toMatch(/MA9999|Secret essay/);
    expect((await fetchFeed(made.json.url.replace(".ics", ""))).status).toBe(200); // also without .ics
    expect((await getCalendarFeed(aId)).lastUsedAt).not.toBeNull();
  });

  it("stops the old link on reset, on turn off, and when the account is deleted", async () => {
    const first = (await a(calendarFeed.POST, "POST", "/calendar-feed")).json.url;
    const second = (await a(calendarFeed.POST, "POST", "/calendar-feed")).json.url;
    expect((await fetchFeed(first)).status).toBe(404);
    expect(await (await fetchFeed(first)).text()).toBe("");
    expect((await fetchFeed(second)).status).toBe(200);
    expect((await a(calendarFeed.DELETE, "DELETE", "/calendar-feed")).status).toBe(204);
    expect((await fetchFeed(second)).status).toBe(404);
    const third = (await b(calendarFeed.POST, "POST", "/calendar-feed")).json.url;
    expect((await fetchFeed(third)).status).toBe(200);
    await pool.query(`delete from "user" where email = 'b@example.com'`);
    expect((await fetchFeed(third)).status).toBe(404);
    expect((await fetchFeed("https://x/api/feed/not-a-token.ics")).status).toBe(404);
  });
});
