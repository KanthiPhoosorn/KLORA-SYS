import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getCurrentUser, setSessionCookie, homeForRole } from "@/lib/auth";
import { accountRows } from "@/lib/store";
import { rowProblem, viewCookie } from "@/lib/accounts";

// POST /api/auth/switch { to: <row id> } — one account, several roles: re-issues the session for another role row of the
// SAME account (the target must be one of its rows, usable, and not KYN). POST only. Remembers the role in klora_view so the
// next sign-in lands on it.
export async function POST(req: Request) {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ error: "กรุณาเข้าสู่ระบบ" }, { status: 401 });
  let body: { to?: string };
  try { body = await req.json(); } catch { return NextResponse.json({ error: "ข้อมูลไม่ถูกต้อง" }, { status: 400 }); }
  const target = (await accountRows(me)).find((r) => r.id === String(body.to ?? ""));
  if (!target || target.role === "kyn") return NextResponse.json({ error: "สลับไปมุมมองนี้ไม่ได้" }, { status: 403 });
  const problem = await rowProblem(target);
  if (problem) return NextResponse.json({ error: problem.error }, { status: problem.status });
  await setSessionCookie(target.id);
  const vc = viewCookie(target.role);
  (await cookies()).set(vc.name, vc.value, vc.options);
  return NextResponse.json({ ok: true, redirect: homeForRole(target.role) });
}
