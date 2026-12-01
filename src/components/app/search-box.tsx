"use client";
// The search field (#56): the query lives in the URL (?q=), updated 300 ms after typing stops.
import { Search } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Input } from "@/components/ui/input";

export function SearchBox({ initial }: { initial: string }) {
  const router = useRouter();
  const path = usePathname();
  const [q, setQ] = useState(initial);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  function change(v: string) {
    setQ(v);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => router.replace(v.trim() ? `${path}?q=${encodeURIComponent(v.trim())}` : path, { scroll: false }), 300);
  }

  return (
    <div className="relative mt-4">
      <Search size={20} strokeWidth={1.75} aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground" />
      <label htmlFor="search-q" className="sr-only">Search</label>
      <Input id="search-q" type="search" value={q} onChange={(e) => change(e.target.value)} placeholder="Courses, Assignments, Exams, Notes" autoFocus autoComplete="off" className="min-h-11 pl-10" />
    </div>
  );
}
