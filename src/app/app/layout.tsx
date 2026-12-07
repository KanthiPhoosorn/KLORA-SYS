import { notFound } from "next/navigation";
import Link from "next/link";
import { LifeBuoy } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { countOpenClaims } from "@/lib/claims";
import { getSupplier, getNotifications, remindExpiringCerts, remindOverdueLots } from "@/lib/store";
import PortalShell, { type PortalNavItem } from "@/components/portal/PortalShell";
import AccountButton from "@/components/portal/AccountButton";
import NotificationBell from "@/components/NotificationBell";
import ViewSwitch from "@/components/portal/ViewSwitch";
import { viewEntries } from "@/lib/accounts";

export const dynamic = "force-dynamic";

const ITEMS: PortalNavItem[] = [
  { href: "/app", label: "ภาพรวม", icon: "home", exact: true },
  { href: "/app/new", label: "เพิ่มข้อมูลรอบส่งออก", icon: "plus" },
  { href: "/app/dashboard", label: "แดชบอร์ดคาร์บอน", icon: "chart" },
  { href: "/app/history", label: "ประวัติการส่งออก", icon: "history" },
  { href: "/app/claims", label: "รายการเคลม", icon: "inbox" },
  { href: "/app/farm", label: "ข้อมูลฟาร์ม", icon: "farm" },
  { href: "/app/settings", label: "จัดการระบบ", icon: "settings" },
];

export default async function SupplierLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await requireRole("supplier");
  const supplier = user.supplierId ? await getSupplier(user.supplierId) : null;
  if (!supplier) notFound();
  if (supplier) await remindExpiringCerts(supplier).catch(() => undefined); // certificates expiring within 30 days → bell
  if (supplier) await remindOverdueLots(supplier).catch(() => undefined); // harvested but never handed over → bell
  const notifs = await getNotifications(user.supplierId);
  const views = await viewEntries(user).catch(() => []);

  // Freemium (Figma "Lock" state): ภาพรวม + แดชบอร์ดคาร์บอน are Pro-only; the rest stay free.
  const isPro = supplier.plan === "pro";
  const open = await countOpenClaims(user).catch(() => 0);
  const items = ITEMS.map((it) =>
    !isPro && (it.href === "/app" || it.href === "/app/dashboard") ? { ...it, locked: true } : it.href === "/app/claims" ? { ...it, badge: open } : it,
  );

  const header = (
    <>
      <div className="hidden min-w-0 truncate text-lg font-semibold text-slate-800 sm:block">{supplier.farmName}</div>
      <div className="ml-auto flex items-center gap-4">
        <Link
          href="/app/settings"
          className="hidden items-center gap-1.5 text-sm font-medium text-slate-500 hover:text-slate-800 sm:flex"
        >
          <LifeBuoy size={16} /> Help center
        </Link>
        <ViewSwitch entries={views} />
        <NotificationBell notifs={notifs} />
        <AccountButton label="ID" id={supplier.code ?? supplier.id} profileHref="/app/profile" avatar={user.avatar} />
      </div>
    </>
  );

  const footer = (
    <div className="flex max-h-[42vh] justify-center overflow-hidden">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/figma/farmer.webp" alt="" aria-hidden className="pointer-events-none w-full select-none object-contain object-bottom" />
    </div>
  );

  return (
    <PortalShell accent="pink" items={items} header={header} footer={footer} account={{ label: "ID", id: supplier.code ?? supplier.id }}>
      {children}
    </PortalShell>
  );
}
