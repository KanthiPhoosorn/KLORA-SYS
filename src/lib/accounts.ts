// One login, several roles (Chunk F). A person who is both a farm and a carrier has ONE email and ONE password but one
// `users` row per role, linked by users.account_id to the root row that holds the credentials. The session cookie always
// points at one row, so every guard (user.role, supplierId, orgCode, branchId) keeps working untouched. Server only.
import { randomBytes } from "crypto";
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { hashPassword, verifyPassword, getCurrentUser } from "./auth";
import { accountRows, rootOf, addUser, getSupplier, getUserByLogin, getNotifications, getOrgNotifications } from "./store";
import { logisticAccess } from "./logistic-org";
import { clientIp, rateLimit, tooMany, peekRate, resetRate, restartRate, lockedOut } from "./rate-limit";
import type { User, UserRole } from "./types";

export const VIEW_COOKIE = "klora_view"; // the role used last (set on login and on switch)
export const viewCookie = (role: UserRole) => ({ name: VIEW_COOKIE, value: role, options: { httpOnly: true, sameSite: "lax" as const, path: "/", maxAge: 60 * 60 * 24 * 365, secure: process.env.NODE_ENV === "production" } });
export const viewFromHeader = (cookieHeader: string): UserRole | undefined => {
  const v = decodeURIComponent(new RegExp(`(?:^|;\\s*)${VIEW_COOKIE}=([^;]+)`).exec(cookieHeader)?.[1] ?? "");
  return v === "supplier" || v === "logistic" ? v : undefined;
};
export async function preferredView(): Promise<UserRole | undefined> {
  const v = (await cookies()).get(VIEW_COOKIE)?.value;
  return v === "supplier" || v === "logistic" ? v : undefined;
}

/** Remember the role just signed in as (klora_view), so the next sign-in lands on it. */
export async function rememberView(role: UserRole): Promise<void> {
  const c = viewCookie(role);
  (await cookies()).set(c.name, c.value, c.options);
}

export interface RowProblem { status: number; error: string }
/** Why this role row cannot be used right now (suspended login, suspended farm, blocked carrier), or null. Per role. */
export async function rowProblem(row: User): Promise<RowProblem | null> {
  if (row.status === "suspended") return { status: 403, error: "บัญชีนี้ถูกระงับการใช้งาน กรุณาติดต่อ KYN" };
  if (row.role === "supplier" && row.supplierId) {
    const sup = await getSupplier(row.supplierId);
    if (sup?.status === "suspended") return { status: 403, error: "บัญชีฟาร์มนี้ถูกระงับการใช้งาน กรุณาติดต่อ KYN" };
  }
  if (row.role === "logistic") {
    // pending is fine: it lands on the waiting page
    const a = await logisticAccess(row);
    if (a.state === "blocked") return { status: 403, error: a.reason ?? "บัญชีนี้ใช้งานไม่ได้" };
  }
  return null;
}

/** Which row of the account a sign-in lands on: the role last used (klora_view), then the root, then the others (oldest
 *  first); rows that are not usable are skipped. None usable: the root's own error. Used by password login and Google. */
export async function pickLandingRow(root: User, preferredRole?: UserRole): Promise<{ row: User } | { problem: RowProblem }> {
  const rows = await accountRows(root);
  const ordered = [
    ...rows.filter((r) => preferredRole && r.role === preferredRole),
    ...rows.filter((r) => r.id === root.id),
    ...rows,
  ].filter((r, i, a) => a.findIndex((x) => x.id === r.id) === i);
  for (const r of ordered) if (!(await rowProblem(r))) return { row: r };
  return { problem: (await rowProblem(root)) ?? { status: 403, error: "บัญชีนี้ใช้งานไม่ได้" } };
}

/** Adds a role row to an account: the root's email and username, the new role's own fields, an unusable random hash
 *  (credentials live on the root only, so a missed sync fails closed). */
export async function addLinkedRow(root: User, role: Omit<User, "id" | "createdAt" | "email" | "username" | "passwordHash" | "salt" | "accountId">): Promise<User> {
  const { hash, salt } = hashPassword(randomBytes(32).toString("hex"));
  return addUser({ ...role, email: root.email, username: root.username, passwordHash: hash, salt, accountId: root.id });
}

export type AccountGate =
  | { kind: "new" }
  | { kind: "link"; root: User }
  | { kind: "refuse"; res: NextResponse };

const FAIL_MAX = 5, FAIL_WINDOW = 5 * 60 * 1000;
/** Sign-up with an email that may already have an account. No account: "new" (the ordinary sign-up goes on). An account
 *  without this role: proof is a live session on the same account or `existingPassword` (checked against the root with
 *  the same per-IP limit and login:fail:<email> lock as login); then "link". Same role, or a KYN account: 409, no link. */
export async function accountGate(req: Request, o: { email: string; role: UserRole; existingPassword?: string; takenMessage?: string }): Promise<AccountGate> {
  const found = await getUserByLogin(o.email);
  const no = (error: string, status: number, extra: Record<string, unknown> = {}): AccountGate => ({ kind: "refuse", res: NextResponse.json({ error, ...extra }, { status }) });
  if (!found) return { kind: "new" };
  const rows = await accountRows(found);
  if (o.role === "kyn" || found.role === "kyn" || rows.some((r) => r.role === "kyn")) return no(o.takenMessage ?? "อีเมลหรือชื่อผู้ใช้นี้ถูกใช้แล้ว", 409);
  if (rows.some((r) => r.role === o.role)) return no("อีเมลนี้มีบัญชีนี้อยู่แล้ว กรุณาเข้าสู่ระบบ", 409);
  const me = await getCurrentUser();
  if (me && rootOf(me) === found.id) return { kind: "link", root: found };
  if (!o.existingPassword) return no("อีเมลนี้มีบัญชี Corta อยู่แล้ว ใส่รหัสผ่านของบัญชีเดิมเพื่อเพิ่มบทบาทนี้เข้าบัญชีเดียวกัน", 409, { code: "ACCOUNT_EXISTS" });
  const ip = await rateLimit(`login:ip:${clientIp(req)}`, 10, 5 * 60 * 1000);
  if (!ip.allowed) return { kind: "refuse", res: tooMany(ip.retryAfter) };
  const failKey = `login:fail:${o.email.toLowerCase()}`;
  const already = await peekRate(failKey, FAIL_MAX, FAIL_WINDOW);
  if (!already.allowed) return { kind: "refuse", res: lockedOut(already.retryAfter, "ใส่รหัสผ่านผิดเกิน 5 ครั้ง กรุณารอสักครู่แล้วลองใหม่") };
  if (!verifyPassword(o.existingPassword, found.salt, found.passwordHash)) {
    const fail = await rateLimit(failKey, FAIL_MAX, FAIL_WINDOW);
    if (fail.count >= FAIL_MAX) {
      await restartRate(failKey, FAIL_MAX);
      return { kind: "refuse", res: lockedOut(FAIL_WINDOW / 1000, "ใส่รหัสผ่านผิดเกิน 5 ครั้ง กรุณารอสักครู่แล้วลองใหม่") };
    }
    return no("รหัสผ่านบัญชีเดิมไม่ถูกต้อง", 401);
  }
  await resetRate(failKey);
  return { kind: "link", root: found };
}

export interface ViewEntry { id: string; role: UserRole; label: string; sub: string; current: boolean; unread: boolean; blocked: boolean }
/** The entries of the switch control (farm and carrier headers), labelled by what the user sees: the farm's name, the
 *  carrier company and branch. Never the portal names. Empty (control hidden) when the account has only one row. */
export async function viewEntries(current: User): Promise<ViewEntry[]> {
  const rows = (await accountRows(current)).filter((r) => r.role !== "kyn");
  if (rows.length < 2) return [];
  return Promise.all(rows.map(async (r) => {
    if (r.role === "supplier") {
      const sup = r.supplierId ? await getSupplier(r.supplierId) : null;
      const unread = r.supplierId ? (await getNotifications(r.supplierId)).some((n) => !n.read) : false;
      return { id: r.id, role: r.role, label: "มุมมองฟาร์ม", sub: sup?.farmName ?? r.username, current: r.id === current.id, unread, blocked: !!(await rowProblem(r)) };
    }
    const a = await logisticAccess(r);
    const where = a.branch ? (a.branch.isHq ? "สำนักงานใหญ่" : a.branch.name) : r.branch ?? "";
    const unread = r.orgCode ? (await getOrgNotifications(r.orgCode, { hq: a.hq, branchId: r.branchId })).some((n) => !n.read) : false;
    return { id: r.id, role: r.role, label: "มุมมองโรงคัด/ขนส่ง", sub: [a.org?.company ?? r.company, where].filter(Boolean).join(" · "), current: r.id === current.id, unread, blocked: !!(await rowProblem(r)) };
  }));
}
