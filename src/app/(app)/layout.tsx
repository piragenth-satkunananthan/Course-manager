import { AssistantPanel } from "@/components/app/assistant-panel";
import { Banners } from "@/components/app/banners";
import { NavBottom, NavSidebar } from "@/components/app/nav";
import { PrefsProvider } from "@/components/app/prefs";
import { getBanners } from "@/server/data/health";
import { getPrefs } from "@/server/data/settings";
import { requireStudentId } from "@/server/session";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const studentId = await requireStudentId();
  const [banners, { timeFormat, dueTime }] = await Promise.all([getBanners(studentId), getPrefs(studentId)]);
  return (
    <PrefsProvider prefs={{ timeFormat, dueTime }}>
      <NavSidebar />
      <main className="mx-auto max-w-[1200px] px-4 pt-4 pb-40 md:ml-[72px] md:px-8 md:pt-8 md:pb-24 lg:ml-60">
        <Banners banners={banners} />
        {children}
      </main>
      <NavBottom />
      <AssistantPanel />
    </PrefsProvider>
  );
}
