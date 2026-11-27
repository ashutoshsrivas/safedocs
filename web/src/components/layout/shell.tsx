"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import {
  Boxes,
  FileStack,
  FileUp,
  LayoutDashboard,
  LogOut,
  Menu,
  Network,
  PenTool,
  ScrollText,
  Sparkles,
  UserCog,
  Users,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { can, ROLE_LABELS, type Permission, type Role } from "@/lib/constants";
import { api, errorMessage } from "@/lib/client/api";
import { cn } from "@/lib/utils";
import { BrandMark } from "@/components/brand";

type NavItem = { href: string; label: string; icon: React.ComponentType<{ className?: string }>; permission?: Permission };
type NavGroup = { label: string; items: NavItem[] };

const NAV: NavGroup[] = [
  { label: "Overview", items: [{ href: "/dashboard", label: "Dashboard", icon: LayoutDashboard }] },
  {
    label: "Issue",
    items: [
      { href: "/issue", label: "Generate documents", icon: Sparkles, permission: "documents:issue" },
      { href: "/upload", label: "Upload scans", icon: FileUp, permission: "documents:issue" },
    ],
  },
  {
    label: "Records",
    items: [
      { href: "/batches", label: "Batches", icon: Boxes },
      { href: "/documents", label: "Documents", icon: FileStack },
    ],
  },
  { label: "Design", items: [{ href: "/templates", label: "Templates", icon: PenTool, permission: "templates:read" }] },
  {
    label: "Administration",
    items: [
      { href: "/users", label: "Users", icon: Users, permission: "users:manage" },
      { href: "/audit", label: "Audit log", icon: ScrollText, permission: "audit:read" },
      { href: "/network", label: "Blockchain network", icon: Network, permission: "network:read" },
    ],
  },
];

type ShellUser = { name: string; email: string; role: Role };

function NavLinks({ user, onNavigate }: { user: ShellUser; onNavigate?: () => void }) {
  const pathname = usePathname();
  return (
    <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-4" aria-label="Main">
      {NAV.map((group) => {
        const items = group.items.filter((i) => !i.permission || can(user.role, i.permission));
        if (items.length === 0) return null;
        return (
          <div key={group.label}>
            <p className="px-2 pb-1.5 text-xs text-faint">{group.label}</p>
            <ul className="space-y-0.5">
              {items.map((item) => {
                const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
                const Icon = item.icon;
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      onClick={onNavigate}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "relative flex items-center gap-2.5 rounded-md px-2 py-1.5 text-[0.8125rem] font-medium transition-colors",
                        active ? "bg-ink-50 text-ink-900" : "text-muted hover:bg-ink-50/70 hover:text-ink-900",
                      )}
                    >
                      {active ? <span className="absolute top-1.5 bottom-1.5 -left-3 w-0.75 rounded-r bg-ink-800" aria-hidden /> : null}
                      <Icon className={cn("size-4", active ? "text-ink-800" : "text-faint")} />
                      {item.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </nav>
  );
}

function UserFooter({ user }: { user: ShellUser }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <div className="border-t border-line p-3">
      <Link href="/account" className="flex items-center gap-2.5 rounded-md px-2 py-1.5 hover:bg-ink-50">
        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-ink-800 text-xs font-semibold text-white">
          {user.name
            .split(/\s+/)
            .slice(0, 2)
            .map((p) => p[0])
            .join("")
            .toUpperCase()}
        </span>
        <span className="min-w-0">
          <span className="block truncate text-[0.8125rem] font-medium text-text">{user.name}</span>
          <span className="block truncate text-xs text-muted">{ROLE_LABELS[user.role]}</span>
        </span>
        <UserCog className="ml-auto size-4 text-faint" aria-hidden />
      </Link>
      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            await api("/api/auth/logout", { method: "POST" });
            router.replace("/login");
            router.refresh();
          } catch (err) {
            toast.error(errorMessage(err));
            setBusy(false);
          }
        }}
        className="mt-1 flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-[0.8125rem] text-muted hover:bg-ink-50 hover:text-ink-900"
      >
        <LogOut className="size-4 text-faint" aria-hidden />
        Sign out
      </button>
    </div>
  );
}

export function Shell({ user, institution, devLedger, children }: { user: ShellUser; institution: string; devLedger: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const [lastPath, setLastPath] = useState(pathname);
  if (lastPath !== pathname) {
    setLastPath(pathname);
    setOpen(false);
  }

  const brand = (
    <Link href="/dashboard" className="flex items-center gap-2.5 px-5 py-4">
      <BrandMark className="size-8 text-ink-800" />
      <span className="leading-tight">
        <span className="block text-[0.9375rem] font-semibold text-ink-900">SafeDocs</span>
        <span className="block text-xs text-muted">{institution}</span>
      </span>
    </Link>
  );

  return (
    <div className="flex min-h-dvh">
      <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col border-r border-line bg-surface lg:flex">
        {brand}
        <NavLinks user={user} />
        <UserFooter user={user} />
      </aside>

      {open ? (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
          <button type="button" className="absolute inset-0 bg-ink-950/40" aria-label="Close navigation" onClick={() => setOpen(false)} />
          <aside className="relative flex h-full w-72 max-w-[85vw] flex-col bg-surface shadow-xl">
            <div className="flex items-center justify-between pr-3">
              {brand}
              <button type="button" onClick={() => setOpen(false)} className="rounded-md p-1.5 text-muted hover:bg-ink-50" aria-label="Close navigation">
                <X className="size-5" />
              </button>
            </div>
            <NavLinks user={user} onNavigate={() => setOpen(false)} />
            <UserFooter user={user} />
          </aside>
        </div>
      ) : null}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-line bg-surface/95 px-4 py-2.5 backdrop-blur lg:hidden">
          <button type="button" onClick={() => setOpen(true)} className="rounded-md p-1.5 text-ink-800 hover:bg-ink-50" aria-label="Open navigation">
            <Menu className="size-5" />
          </button>
          <BrandMark className="size-6 text-ink-800" />
          <span className="text-sm font-semibold text-ink-900">SafeDocs</span>
        </header>
        {devLedger ? (
          <div className="border-b border-pending-100 bg-pending-50 px-4 py-2 text-center text-xs font-medium text-pending-700">
            Development ledger active. Documents are not being written to Hyperledger Fabric. Do not issue real documents.
          </div>
        ) : null}
        <main className="min-w-0 flex-1">{children}</main>
      </div>
    </div>
  );
}
