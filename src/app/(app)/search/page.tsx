import { BookOpen, FileText, GraduationCap, NotebookText, Search as SearchIcon, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { EmptyState } from "@/components/app/empty-state";
import { Highlight } from "@/components/app/highlight";
import { SearchBox } from "@/components/app/search-box";
import { COLOUR_BG } from "@/lib/course-colours";
import { formatDate } from "@/lib/format";
import { search } from "@/server/data/search";
import { searchWords } from "@/server/domain/search";
import { instantToLocal } from "@/server/domain/time";
import { requireStudentId } from "@/server/session";
import { SearchQuery, type SearchResults } from "@/shared/schemas/search";

type Row = { key: string; href: string; colour: SearchResults["courses"][number]["colour"]; title: string; meta: string; snippet?: string };

function Group({ id, label, icon: Icon, rows, words }: { id: string; label: string; icon: LucideIcon; rows: Row[]; words: string[] }) {
  if (!rows.length) return null;
  return (
    <section aria-labelledby={`${id}-heading`} className="mt-6">
      <h2 id={`${id}-heading`} className="text-title font-semibold">
        {label} <span className="text-muted-foreground">({rows.length})</span>
      </h2>
      <ul className="mt-3 divide-y divide-border rounded-md border border-border bg-card">
        {rows.map((r) => (
          <li key={r.key}>
            <Link href={r.href} className="flex min-h-14 items-stretch gap-3 px-4 py-2 hover:bg-muted">
              <span aria-hidden="true" className={`w-1 shrink-0 rounded-full ${COLOUR_BG[r.colour]}`} />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1 text-sm text-muted-foreground">
                  <Icon size={16} aria-hidden="true" />
                  {r.meta}
                </span>
                <span className="block font-medium"><Highlight text={r.title} words={words} /></span>
                {r.snippet && <span className="block text-sm text-muted-foreground"><Highlight text={r.snippet} words={words} /></span>}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

const meta = (...parts: (string | null | false)[]) => parts.filter(Boolean).join(" · ");

// Search (#56): every Semester; results grouped by type with counts.
export default async function SearchPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const studentId = await requireStudentId();
  const raw = (await searchParams).q ?? "";
  const parsed = SearchQuery.safeParse({ q: raw });
  const r = parsed.success ? await search(studentId, parsed.data.q) : null;
  const words = parsed.success ? searchWords(parsed.data.q) : [];
  const total = r ? r.courses.length + r.assignments.length + r.exams.length + r.notes.length : 0;
  return (
    <>
      <h1 className="text-2xl font-bold md:text-display">Search</h1>
      <SearchBox initial={raw} />
      {raw.trim().length === 1 && <p className="mt-4 text-sm text-muted-foreground">Type at least 2 characters.</p>}
      {r && total === 0 && (
        <EmptyState icon={SearchIcon}>No results for &quot;{parsed.data!.q}&quot;. Search looks at titles and Note text, not inside Attachments.</EmptyState>
      )}
      {r && (
        <>
          <Group id="courses" label="Courses" icon={BookOpen} words={words}
            rows={r.courses.map((c) => ({ key: c.id, href: `/courses/${c.id}`, colour: c.colour, title: `${c.code} ${c.name}`, meta: meta("Course", c.semesterName, c.archived && "Archived") }))} />
          <Group id="assignments" label="Assignments" icon={FileText} words={words}
            rows={r.assignments.map((a) => ({ key: a.id, href: a.href, colour: a.colour, title: a.title, meta: meta("Assignment", a.courseCode, `Due ${formatDate(a.dueDate)}`, a.status === "submitted" && "Submitted", a.semesterName) }))} />
          <Group id="exams" label="Exams" icon={GraduationCap} words={words}
            rows={r.exams.map((e) => ({ key: e.id, href: e.href, colour: e.colour, title: e.title, meta: meta("Exam", e.courseCode, e.date ? formatDate(e.date) : "Date TBA", e.semesterName) }))} />
          <Group id="notes" label="Notes" icon={NotebookText} words={words}
            rows={r.notes.map((n) => ({ key: n.id, href: `/courses/${n.courseId}/notes/${n.id}`, colour: n.colour, title: n.title, snippet: n.snippet, meta: meta("Note", n.courseCode, formatDate(instantToLocal(new Date(n.updatedAt)).date, { weekday: false }), n.semesterName) }))} />
        </>
      )}
    </>
  );
}
