// The Calendar Feed (#60): no session, the token is the key. Unversioned like /api/health, because a subscribed link has
// to keep working. The path and token are never logged.
import { buildFeed, findStudentByFeedToken, hashFeedToken } from "@/server/data/calendar-feed";

export const dynamic = "force-dynamic";
const notFound = () => new Response(null, { status: 404 });

export async function GET(_: Request, { params }: { params: Promise<{ token: string }> }) {
  const token = (await params).token.replace(/\.ics$/, "");
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return notFound();
  try {
    const studentId = await findStudentByFeedToken(hashFeedToken(token));
    if (!studentId) return notFound();
    const ics = await buildFeed(studentId, process.env.APP_ORIGIN ?? "");
    return new Response(ics, { headers: { "content-type": "text/calendar; charset=utf-8", "cache-control": "private, max-age=300", "x-robots-tag": "noindex" } });
  } catch {
    console.error("feed request failed");
    return new Response(null, { status: 500 });
  }
}
