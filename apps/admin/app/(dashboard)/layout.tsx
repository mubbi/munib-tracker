export const dynamic = "force-dynamic";

import { Sidebar } from "@/components/layout/sidebar";
import { SIDEBAR_OFFSET_CLASS } from "@/components/layout/sidebar-layout";
import { requirePageSession } from "@/lib/auth/guards";
import { paletteCommandsFor, paletteSearchScopesFor } from "@/lib/command-palette";
import { getAttentionItems } from "@/lib/queries/attention";
import { cn } from "@/lib/utils";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const session = await requirePageSession();
  const attention = await getAttentionItems(session.role);
  const badges = Object.fromEntries(attention.map((item) => [item.module, item.count]));

  return (
    <div className={cn("relative z-10 min-h-[100dvh] min-w-0", SIDEBAR_OFFSET_CLASS)}>
      <Sidebar
        role={session.role}
        email={session.email}
        badges={badges}
        commands={paletteCommandsFor(session.role)}
        scopes={paletteSearchScopesFor(session.role)}
      />
      <main className="min-w-0 px-4 pb-8 pt-[calc(3.5rem+env(safe-area-inset-top,0px))] sm:px-6 lg:px-8 lg:pb-8 lg:pt-8">
        {children}
      </main>
    </div>
  );
}
