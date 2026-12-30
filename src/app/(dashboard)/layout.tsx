import { requireAuth } from "@/lib/rbac";
import { db } from "@/lib/db";
import { Navbar } from "@/components/layout/Navbar";
import { Sidebar } from "@/components/layout/Sidebar";
import { MobileBottomNav } from "@/components/layout/MobileBottomNav";
import { SessionTimeoutGuard } from "@/components/auth/SessionTimeoutGuard";
import { ForcePasswordChangeModal } from "@/components/auth/ForcePasswordChangeModal";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await requireAuth();
  const dbUser = await db.user.findUnique({
    where: { id: user.id },
    select: { mustChangePassword: true },
  });

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <SessionTimeoutGuard />
      {dbUser?.mustChangePassword && (
        <ForcePasswordChangeModal userName={user.fullName} />
      )}
      <Navbar user={user} />
      <div className="flex-1 flex max-w-7xl w-full mx-auto pb-16 md:pb-0">
        <Sidebar user={user} />
        <main className="flex-1 p-3 sm:p-5 lg:p-8 overflow-y-auto max-w-full">
          {children}
        </main>
      </div>
      <footer className="hidden md:block border-t border-slate-200/60 bg-white/60 py-4 text-center text-xs text-slate-500 space-y-0.5 mt-auto">
        <p>Madarasatul Islamiyya wa Tarbiyya &bull; All Rights Reserved © {new Date().getFullYear()}</p>
        <p className="font-semibold text-emerald-800 text-[11px]">Powered by MaSha Tech Innovations</p>
      </footer>
      <MobileBottomNav user={user} />
    </div>
  );
}
