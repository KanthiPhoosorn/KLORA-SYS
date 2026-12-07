import { requireRole } from "@/lib/auth";
import PortalShell, { type PortalNavItem } from "@/components/portal/PortalShell";
import AccountButton from "@/components/portal/AccountButton";
import NotificationBell from "@/components/NotificationBell";
import { getKynNotifications } from "@/lib/store";
import { countOpenClaims } from "@/lib/claims";

export const dynamic = "force-dynamic";

const ITEMS: PortalNavItem[] = [
  { href: "/kyn", label: "ภาพรวม", icon: "home", exact: true },
  { href: "/kyn/incoming", label: "รายการรับเข้าจากผู้ผลิต", icon: "inbox" },
  { href: "/kyn/report", label: "รายงานสรุป", icon: "report" },
  { href: "/kyn/suppliers", label: "จัดการผู้ใช้งาน", icon: "users" },
  { href: "/kyn/carriers", label: "บริษัทขนส่ง", icon: "building" },
  { href: "/kyn/factors", label: "ค่าสัมประสิทธิ์ (EF)", icon: "sliders" },
  { href: "/kyn/packaging", label: "ตารางบรรจุภัณฑ์", icon: "file" },
  { href: "/kyn/review", label: "รายการรอตรวจสอบ", icon: "inbox" },
  { href: "/kyn/claims", label: "รายการเคลม", icon: "inbox" },
  { href: "/kyn/log", label: "Action Log", icon: "history" },
  { href: "/kyn/qrlog", label: "Shipment / QR Log", icon: "qr" },
];

export default async function KynLayout({ children }: { children: React.ReactNode }) {
  const user = await requireRole("kyn");
  const notifs = await getKynNotifications();
  const open = await countOpenClaims(user).catch(() => 0);

  const header = (
    <>
      <div className="hidden min-w-0 truncate text-lg font-semibold text-slate-800 sm:block">KYN Console</div>
      <div className="ml-auto flex items-center gap-4">
        <NotificationBell notifs={notifs} />
        <AccountButton label="KYN ID" id={user.username} profileHref="/kyn/profile" avatar={user.avatar} />
      </div>
    </>
  );

  return (
    <PortalShell accent="purple" items={ITEMS.map((it) => (it.href === "/kyn/claims" ? { ...it, badge: open } : it))} header={header} account={{ label: "KYN ID", id: user.username }}>
      {children}
    </PortalShell>
  );
}
