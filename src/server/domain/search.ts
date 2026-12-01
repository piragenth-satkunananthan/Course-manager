// Search rules (#56; design M2 Search), pure so each is unit tested.
import { listHref } from "@/lib/deadline-list-href";

/** The query's words: at most 5, each matched anywhere inside a word, ignoring case. */
export const searchWords = (q: string) => q.trim().split(/\s+/).filter(Boolean).slice(0, 5);

/** An ILIKE pattern for one word, with %, _ and \ escaped (backslash is Postgres's default LIKE escape). */
export const likePattern = (word: string) => `%${word.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** Where an Assignment or Exam result opens: its row in the Deadlines list, or its Course page when anything is archived. */
export function resultHref(r: { type: "assignment" | "exam"; id: string; courseId: string; archived: boolean; status?: string }) {
  if (r.archived) return `/courses/${r.courseId}`;
  if (r.type === "exam") return `${listHref("exams", { course: r.courseId })}#exam-${r.id}`;
  return `${listHref("assignments", { status: r.status === "submitted" ? "submitted" : "todo", course: r.courseId })}#assignment-${r.id}`;
}

/** About 120 characters of a Note's text around the first match, with "…" where it was cut. */
export function snippet(text: string, words: string[], size = 120) {
  const lower = text.toLowerCase();
  const hits = words.map((w) => lower.indexOf(w.toLowerCase())).filter((i) => i >= 0);
  const first = hits.length ? Math.min(...hits) : 0;
  const start = Math.max(0, Math.min(first - 40, text.length - size));
  const end = Math.min(text.length, start + size);
  return `${start > 0 ? "…" : ""}${text.slice(start, end).trim()}${end < text.length ? "…" : ""}`;
}
