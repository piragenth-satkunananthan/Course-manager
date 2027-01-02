import { cookies } from "next/headers";
import { AccountSection } from "@/components/app/account-section";
import { AiSection } from "@/components/app/ai-section";
import { EmailAlertsSection } from "@/components/app/email-alerts-section";
import { DashboardSection } from "@/components/app/dashboard-section";
import { DefaultsSection } from "@/components/app/defaults-section";
import { getAiStatus } from "@/server/data/ai-status";
import { getAiKeyView } from "@/server/data/nim";
import { NotificationsSection } from "@/components/app/notifications-section";
import { SemesterManager } from "@/components/app/semester-manager";
import { AppearanceSection } from "@/components/app/appearance-section";
import { CalendarFeedSection } from "@/components/app/calendar-feed-section";
import { DataSection } from "@/components/app/data-section";
import { storageUsed } from "@/server/data/attachments";
import { getCalendarFeed } from "@/server/data/calendar-feed";
import { OnlineClassesSection } from "@/components/app/online-classes-section";
import { getDrive } from "@/server/data/google-drive";
import { parseTheme, THEME_COOKIE } from "@/lib/theme";
import { WeeklyReviewSection } from "@/components/app/weekly-review-section";
import { WhatsAppSection } from "@/components/app/whatsapp-section";
import { listCourses } from "@/server/data/courses";
import { getWhatsApp } from "@/server/data/whatsapp";
import { listAllOffDays } from "@/server/data/off-days";
import { listSemesters } from "@/server/data/semesters";
import { getSettings } from "@/server/data/settings";
import { requireStudentEmail, requireStudentId } from "@/server/session";

// Settings (docs/designs/settings.md): a section list (a side list on desktop, a jump list on phones), then
// Notifications (#79), AI (#80, #81), Email and alerts (#82), Semesters, WhatsApp (with the Auto Changes switch, #15) and Account (#17).
const SECTIONS = [
  { id: "notifications", label: "Notifications" },
  { id: "weekly-review", label: "Weekly review" },
  { id: "ai", label: "AI" },
  { id: "email", label: "Email and alerts" },
  { id: "dashboard", label: "Dashboard" },
  { id: "defaults", label: "Defaults" },
  { id: "semesters", label: "Semesters" },
  { id: "whatsapp", label: "WhatsApp" },
  { id: "calendar-feed", label: "Calendar Feed" },
  { id: "online-classes", label: "Online classes" },
  { id: "appearance", label: "Appearance" },
  { id: "data", label: "Your data" },
  { id: "account", label: "Account" },
];

export default async function SettingsPage() {
  const studentId = await requireStudentId();
  const [semesters, offDays, email, whatsapp, settings, ai, aiKey] = await Promise.all([listSemesters(studentId), listAllOffDays(studentId), requireStudentEmail(), getWhatsApp(studentId), getSettings(studentId), getAiStatus(studentId), getAiKeyView(studentId)]);
  const feed = await getCalendarFeed(studentId); // after the Promise.all: the pool has 5 connections
  const drive = await getDrive(studentId);
  const used = await storageUsed(studentId);
  // Groups link to the current Semester (the Class Group) or one of its Courses.
  const current = semesters.find((s) => s.isCurrent) ?? null;
  const courses = current ? (await listCourses(studentId, { semesterId: current.id })).filter((c) => !c.archivedAt) : [];
  return (
    <>
      <h1 className="text-2xl font-bold md:text-display">Settings</h1>
      <p className="mt-1 text-sm text-muted-foreground">Times are in Sri Lanka time (Asia/Colombo).</p>
      <div className="mt-6 md:grid md:grid-cols-[12rem_1fr] md:gap-8">
        <nav aria-label="Settings sections" className="mb-6 md:sticky md:top-4 md:mb-0 md:self-start">
          <ul className="flex flex-wrap gap-2 md:flex-col md:gap-1">
            {SECTIONS.map((x) => (
              <li key={x.id}>
                <a href={`#${x.id}`} className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md px-3 text-sm font-medium hover:bg-muted md:justify-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:border max-md:border-input md:min-h-10 md:w-full">
                  {x.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <div className="min-w-0 space-y-6">
        <NotificationsSection initial={settings.notify} />
        <WeeklyReviewSection initial={settings.weeklyReview} />
        <AiSection status={ai} keyView={aiKey} askLectureFiles={settings.askLectureFiles} />
        <EmailAlertsSection email={settings.email} alertsOff={settings.alertsOff} />
        <DashboardSection initial={settings.dashboard} />
        <DefaultsSection initial={settings.defaults} />
        <SemesterManager semesters={semesters} offDays={offDays} inSettings />
        <WhatsAppSection
          initial={whatsapp}
          semester={current && { id: current.id, label: current.name }}
          autoChangesPaused={settings.autoChangesPaused}
          readClassFiles={settings.readClassFiles}
          courses={courses.map((c) => ({ id: c.id, label: `${c.code} ${c.name}`, code: c.practicalOfCourseId ? undefined : c.code }))}
        />
        <CalendarFeedSection initial={feed} />
        <OnlineClassesSection drive={drive} recording={settings.recording} courses={courses.map((c) => ({ id: c.id, label: `${c.code} ${c.name}`, recordOnline: c.recordOnline }))} />
        <AppearanceSection initial={parseTheme((await cookies()).get(THEME_COOKIE)?.value)} />
        <DataSection used={used} />
        <AccountSection email={email} />
        </div>
      </div>
    </>
  );
}
