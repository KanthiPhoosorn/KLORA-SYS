// Transactional email via Resend's HTTP API (no SDK needed — works on Vercel serverless).
// Env: RESEND_API_KEY (required to actually send) and EMAIL_FROM, e.g. "Corta <no-reply@corta.tech>"
// — the sender domain must be verified in Resend, otherwise Resend's sandbox sender only
// delivers to the Resend account owner's own inbox.
// Graceful fallback: with no RESEND_API_KEY the message is logged and { sent:false } returned,
// so every flow still works in local/dev. Callers must NOT leak OTP codes in production.

export interface Mail {
  to: string;
  subject: string;
  html: string;
}

export function emailConfigured(): boolean {
  return !!process.env.RESEND_API_KEY;
}

export async function sendEmail(mail: Mail): Promise<{ sent: boolean }> {
  // QA accounts (*.test, an unregistrable TLD) never get real mail, and their codes are not logged: the QA scripts read them from the database
  if (/\.test$/i.test(mail.to.trim())) return { sent: false };
  const key = process.env.RESEND_API_KEY;
  if (!key) {
    console.log(`[Corta] (email not configured) to=${mail.to} subject=${mail.subject}\n${mail.html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()}`);
    return { sent: false };
  }
  const from = process.env.EMAIL_FROM || "Corta <onboarding@resend.dev>";
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: mail.to, subject: mail.subject, html: mail.html }),
    });
    if (!res.ok) {
      console.error(`[Corta] Resend send failed: ${res.status} ${await res.text()}`);
      return { sent: false };
    }
    return { sent: true };
  } catch (e) {
    console.error("[Corta] Resend error", e);
    return { sent: false };
  }
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const wrap = (body: string) =>
  `<div style="font-family:'Noto Sans Thai',Inter,sans-serif;line-height:1.7;color:#0f172a;max-width:520px">` +
  `<p style="font-weight:700;color:#ff1694;font-size:18px;margin:0 0 12px">Corta</p>${body}` +
  `<p style="color:#94a3b8;font-size:12px;margin-top:24px">อีเมลนี้ส่งโดยระบบอัตโนมัติ กรุณาอย่าตอบกลับ</p></div>`;

// Password-reset OTP. Only the code is sent — never a link — so the message works on any domain.
export function sendOtpEmail(to: string, code: string) {
  return sendEmail({
    to,
    subject: "รหัสยืนยันการรีเซ็ตรหัสผ่าน Corta",
    html: wrap(
      `<p>คุณได้ขอรีเซ็ตรหัสผ่านสำหรับบัญชี Corta</p>` +
        `<p>รหัส OTP ของคุณคือ</p>` +
        `<p style="font-size:28px;font-weight:700;letter-spacing:6px;color:#ff1694">${code}</p>` +
        `<p style="color:#64748b;font-size:13px">รหัสนี้จะหมดอายุใน 10 นาที หากคุณไม่ได้เป็นผู้ร้องขอ กรุณาเพิกเฉยอีเมลฉบับนี้</p>`,
    ),
  });
}

// Claim verification code (the public "แจ้งปัญหาสินค้า" form, src/lib/verify.ts). Only the code, never a link.
export function sendClaimOtpEmail(to: string, code: string) {
  return sendEmail({
    to,
    subject: "รหัสยืนยันการแจ้งปัญหาสินค้า Corta",
    html: wrap(
      `<p>รหัสยืนยันสำหรับการแจ้งปัญหาสินค้าของคุณคือ</p>` +
        `<p style="font-size:28px;font-weight:700;letter-spacing:6px;color:#ff1694">${code}</p>` +
        `<p style="color:#64748b;font-size:13px">รหัสนี้ใช้ได้ครั้งเดียวและหมดอายุใน 10 นาที หากคุณไม่ได้แจ้งปัญหาสินค้า กรุณาเพิกเฉยอีเมลฉบับนี้</p>`,
    ),
  });
}

// Team invite (จัดการระบบ → เชิญผู้ใช้). The secret /join link creates an account INSIDE the
// inviting farm (see /api/auth/join) — not a new farm.
export function sendInviteEmail(to: string, orgName: string, role: string, joinUrl: string) {
  const roleTh = role === "org_admin" ? "ผู้ดูแลองค์กร" : "สมาชิก";
  return sendEmail({
    to,
    subject: `คุณได้รับเชิญให้เข้าร่วม ${orgName} บน Corta`,
    html: wrap(
      `<p><strong>${esc(orgName)}</strong> เชิญคุณเข้าร่วมทีมบน Corta ในบทบาท <strong>${roleTh}</strong></p>` +
        `<p>กดปุ่มด้านล่างเพื่อตั้งชื่อผู้ใช้และรหัสผ่านสำหรับอีเมลนี้ (${esc(to)}) แล้วเริ่มใช้งานได้ทันที</p>` +
        `<p><a href="${esc(joinUrl)}" style="display:inline-block;background:#ff1694;color:#fff;text-decoration:none;padding:10px 20px;border-radius:6px;font-weight:600">ตอบรับคำเชิญ</a></p>` +
        `<p style="color:#64748b;font-size:13px">หรือเปิดลิงก์ ${esc(joinUrl)}<br>ลิงก์นี้ใช้ได้ครั้งเดียว หากคุณไม่รู้จักผู้เชิญ กรุณาเพิกเฉยอีเมลฉบับนี้</p>`,
    ),
  });
}

// A branch's sign-up decided by its head office (doc "Logistic", 17 Oct 2026).
export function sendBranchDecisionEmail(to: string, company: string, branch: string, approved: boolean, loginUrl: string, reason?: string) {
  return sendEmail({
    to,
    subject: approved ? `สาขา${branch.replace(/^สาขา/, "")} ได้รับการอนุมัติแล้ว · Corta` : `การลงทะเบียน${branch} ไม่ได้รับการอนุมัติ · Corta`,
    html: wrap(
      approved
        ? `<p><strong>${esc(company)}</strong> อนุมัติ <strong>${esc(branch)}</strong> แล้ว สาขาเริ่มใช้งานได้ทันที</p>` +
          `<p><a href="${esc(loginUrl)}" style="display:inline-block;background:#2563eb;color:#fff;text-decoration:none;padding:10px 20px;border-radius:6px;font-weight:600">เข้าสู่ระบบ</a></p>`
        : `<p>สำนักงานใหญ่ของ <strong>${esc(company)}</strong> ไม่อนุมัติการลงทะเบียน <strong>${esc(branch)}</strong></p>` +
          (reason ? `<p>เหตุผล: ${esc(reason)}</p>` : "") +
          `<p style="color:#64748b;font-size:13px">หากมีข้อสงสัย กรุณาติดต่อสำนักงานใหญ่ของบริษัท</p>`,
    ),
  });
}

// A company's self sign-up checked by KYN.
export function sendCompanyDecisionEmail(to: string, company: string, approved: boolean, loginUrl: string, reason?: string) {
  return sendEmail({
    to,
    subject: approved ? `${company} เริ่มใช้งาน Corta ได้แล้ว` : `การลงทะเบียน ${company} ไม่ผ่านการตรวจสอบ · Corta`,
    html: wrap(
      approved
        ? `<p>ผู้ดูแลระบบตรวจสอบการลงทะเบียน <strong>${esc(company)}</strong> เรียบร้อยแล้ว บัญชีเริ่มใช้งานได้ทันที</p>` +
          `<p><a href="${esc(loginUrl)}" style="display:inline-block;background:#2563eb;color:#fff;text-decoration:none;padding:10px 20px;border-radius:6px;font-weight:600">เข้าสู่ระบบ</a></p>`
        : `<p>การลงทะเบียน <strong>${esc(company)}</strong> ไม่ผ่านการตรวจสอบ</p>` + (reason ? `<p>เหตุผล: ${esc(reason)}</p>` : "") +
          `<p style="color:#64748b;font-size:13px">หากมีข้อสงสัย กรุณาติดต่อ KYN</p>`,
    ),
  });
}
