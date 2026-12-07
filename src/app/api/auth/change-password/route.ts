import { NextResponse } from "next/server";
import { getCurrentUser, verifyPassword, hashPassword } from "@/lib/auth";
import { updateUser, getRootRow, rootOf } from "@/lib/store";
import { rateLimit, tooMany } from "@/lib/rate-limit";

// POST /api/auth/change-password — { oldPassword, newPassword }
export async function POST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "กรุณาเข้าสู่ระบบ" }, { status: 401 });
  // Brute-force guard: the old-password check is a password oracle for anyone holding the cookie.
  const rl = await rateLimit(`pwcheck:user:${rootOf(user)}`, 5, 15 * 60 * 1000);
  if (!rl.allowed) return tooMany(rl.retryAfter);
  let body: { oldPassword?: string; newPassword?: string };
  try { body = await req.json(); } catch { return NextResponse.json({ error: "ข้อมูลไม่ถูกต้อง" }, { status: 400 }); }
  const oldPassword = String(body.oldPassword ?? "");
  const newPassword = String(body.newPassword ?? "");
  // credentials live on the account's root row, whichever role view is open
  const root = await getRootRow(user);
  if (!root) return NextResponse.json({ error: "ไม่พบบัญชี" }, { status: 404 });
  if (!verifyPassword(oldPassword, root.salt, root.passwordHash))
    return NextResponse.json({ error: "รหัสผ่านเดิมไม่ถูกต้อง" }, { status: 400 });
  if (newPassword.length < 8)
    return NextResponse.json({ error: "รหัสผ่านใหม่ต้องยาวอย่างน้อย 8 ตัวอักษร" }, { status: 400 });
  const { hash, salt } = hashPassword(newPassword);
  await updateUser(root.id, { passwordHash: hash, salt });
  return NextResponse.json({ ok: true });
}
