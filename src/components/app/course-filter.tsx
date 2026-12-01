"use client";
// The Course filter of the Deadlines lists (design-system §7.3) and the Attendance page (#52): kept in the URL.
import { useRouter } from "next/navigation";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { COLOUR_BG } from "@/lib/course-colours";
import { type ListKind, type ListStatus, listHref } from "@/lib/deadline-list-href";
import type { CourseOption } from "./form";

const ALL = "all"; // Radix Select items can't have an empty value

// `hrefs` (from a server page, so links, not a function): each Course id, and "all", to its URL.
type Where = { kind: ListKind; status: ListStatus; hrefs?: undefined } | { hrefs: Record<string, string>; kind?: undefined; status?: undefined };
export function CourseFilter({ courses, value, kind, status, hrefs }: { courses: CourseOption[]; value: string | null } & Where) {
  const router = useRouter();
  return (
    <div className="flex items-center gap-2">
      <label htmlFor="course-filter" className="text-sm font-medium">Course</label>
      <Select value={value ?? ALL} onValueChange={(v) => router.push(hrefs ? hrefs[v]! : listHref(kind!, { status: status!, course: v === ALL ? null : v }))}>
        <SelectTrigger id="course-filter" className="min-w-40">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>All Courses</SelectItem>
          {courses.map((c) => (
            <SelectItem key={c.id} value={c.id}>
              <span aria-hidden="true" className={`size-3 rounded-full ${COLOUR_BG[c.colour]}`} />
              {c.code} {c.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
