import { NextResponse } from "next/server";
import { getInviteByToken, getUserByLogin, getUserById, addUser, addMember, updateInvite, getSupplier, addNotification } from "@/lib/store";
import { KYN_ORG, isFarmOrg } from "@/lib/api-guard";
import { getBranch, getOrg } from "@/lib/logistic-org";
import { hashPassword, setSessionCookie, homeForRole } from "@/lib/auth";
import { accountGate, addLinkedRow, rememberView } from "@/lib/accounts";
import { clientIp, rateLimit, tooMany } from "@/lib/rate-limit";
import type { UserRole } from "@/lib/types";

// POST /api/auth/join — { token, username, password, confirmPassword }
// Accepts a team invite: creates a login INSIDE the inviting organisation (same supplierId /
// same company for logistic orgs), records the Member row, marks the invite accepted and
// signs the new user in. The invite's email is the account email — it cannot be changed here.
export async function POST(req: Request) {
  const rl = await rateLimit(`join:ip:${clientIp(req)}`, 10, 15 * 60 * 1000);
  if (!rl.allowed) return tooMany(rl.retryAfter);

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "ข้อมูลไม่ถูกต้อง" }, { status: 400 });
  }
  const s = (k: string) => (body[k] != null ? String(body[k]).trim() : "");
  const token = s("token");
  const username = s("username");
  const password = String(body.password ?? "");
  const confirm = String(body.confirmPassword ?? "");

  const invite = await getInviteByToken(token);
  if (!invite || invite.status !== "pending") {
    return NextResponse.json({ error: "ลิงก์คำเชิญไม่ถูกต้อง หรือถูกใช้/ยกเลิกไปแล้ว" }, { status: 404 });
  }
  // Which organisation is inviting: a farm (SUP-…) or a logistic/KYN account (USR-…).
  let role: UserRole = "supplier";
  let supplierId: string | undefined = invite.supplierId;
  let company: string | undefined;
  let branch: string | undefined;
  let orgCode: string | undefined;
  let branchId: string | undefined;
  if (invite.supplierId.startsWith("LBR-")) {
    // invited by a logistic branch → an account in that branch of that company
    const b = await getBranch(invite.supplierId);
    const org = b ? await getOrg(b.orgCode) : null;
    if (!b || !org || b.status === "rejected") return NextResponse.json({ error: "ไม่พบองค์กรที่เชิญ" }, { status: 404 });
    role = "logistic";
    supplierId = undefined;
    company = org.company;
    branch = b.name;
    orgCode = org.orgCode;
    branchId = b.id;
  } else if (isFarmOrg(invite.supplierId)) {
    if (!(await getSupplier(invite.supplierId))) return NextResponse.json({ error: "ไม่พบองค์กรที่เชิญ" }, { status: 404 });
  } else if (invite.supplierId === KYN_ORG) {
    role = "kyn";
    supplierId = undefined;
  } else {
    const inviter = await getUserById(invite.supplierId);
    if (!inviter) return NextResponse.json({ error: "ไม่พบองค์กรที่เชิญ" }, { status: 404 });
    role = inviter.role;
    supplierId = inviter.supplierId;
    company = inviter.company;
    branch = inviter.branch;
    orgCode = inviter.orgCode; // same organisation → same CID
    branchId = inviter.branchId; // …and the same branch (never head office by default)
  }

  // an invited email that already has an account gets this role added to it (after its old password); KYN is never linked
  const gate = await accountGate(req, { email: invite.email, role, existingPassword: s("existingPassword"), takenMessage: "อีเมลนี้มีบัญชี Corta อยู่แล้ว กรุณาเข้าสู่ระบบ" });
  if (gate.kind === "refuse") return gate.res;
  const linkRoot = gate.kind === "link" ? gate.root : null;
  if (!linkRoot) {
    if (!username || !password) return NextResponse.json({ error: "กรอกชื่อผู้ใช้และรหัสผ่าน" }, { status: 400 });
    if (password.length < 8) return NextResponse.json({ error: "รหัสผ่านต้องยาวอย่างน้อย 8 ตัวอักษร" }, { status: 400 });
    if (password !== confirm) return NextResponse.json({ error: "รหัสผ่านและการยืนยันไม่ตรงกัน" }, { status: 400 });
    if (await getUserByLogin(username)) return NextResponse.json({ error: "ชื่อผู้ใช้นี้ถูกใช้แล้ว" }, { status: 409 });
  }
  const user = linkRoot
    ? await addLinkedRow(linkRoot, { role, supplierId, company, branch, orgCode, branchId })
    : await (async () => { const { hash, salt } = hashPassword(password); return addUser({ role, supplierId, company, branch, orgCode, branchId, email: invite.email, username, passwordHash: hash, salt }); })();
  await addMember({ supplierId: invite.supplierId, name: user.username, email: invite.email, role: invite.role, lastActiveAt: new Date().toISOString() });
  await updateInvite(invite.id, "accepted");
  if (isFarmOrg(invite.supplierId)) {
    await addNotification({ supplierId: invite.supplierId, kind: "success", title: "สมาชิกใหม่เข้าร่วมทีม", body: `${user.username} (${invite.email}) ตอบรับคำเชิญแล้ว` });
  }
  await setSessionCookie(user.id);
  await rememberView(role);
  return NextResponse.json({ ok: true, redirect: homeForRole(role) }, { status: 201 });
}
