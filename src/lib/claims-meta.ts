// Product claims (KYN doc 5 Dec 2026): words and limits shared by the public form, the follow-up page and the API.
// No database access here, so client components may import it.

export const CONSENT_VERSION = "claim-consent-2026-12";
export const CONSENT_TEXT = "ยินยอมให้ Corta ใช้ชื่อ เบอร์โทร และรูปที่ส่ง เพื่อตรวจสอบเคสนี้ และส่งต่อให้สวน ผู้ขนส่ง และ KYN";

export const CLAIM_CAUSES = [
  { v: "box_damaged", label: "กล่องเสียหาย/บุบ" },
  { v: "spoiled", label: "สินค้าช้ำหรือเน่า" },
  { v: "short_qty", label: "จำนวนไม่ครบ" },
  { v: "wrong_item", label: "ได้ของไม่ตรงรายการ" },
  { v: "late", label: "ส่งช้า" },
  { v: "other", label: "อื่นๆ" },
] as const;
export const causeLabel = (v: string) => CLAIM_CAUSES.find((c) => c.v === v)?.label ?? v;

export type ClaimStatus = "received" | "reviewing" | "need_info" | "closed";
export const CLAIM_STATUS_TH: Record<ClaimStatus, string> = { received: "รับเรื่อง", reviewing: "กำลังตรวจ", need_info: "ขอข้อมูลเพิ่ม", closed: "ปิดเคส" };

export const CLAIM_PHOTO_KINDS = [
  { v: "box", label: "กล่อง" },
  { v: "waybill", label: "ใบปะหน้า" },
  { v: "product", label: "สินค้า" },
] as const;
export type ClaimPhotoKind = (typeof CLAIM_PHOTO_KINDS)[number]["v"];
export const MAX_CLAIM_PHOTOS_PER_KIND = 3;
export const MAX_CLAIM_DESCRIPTION = 500;

export const MAX_CLAIM_NOTE = 500;
export const MAX_REPLY_PHOTOS = 3;
export const CLAIM_ROLE_TH: Record<string, string> = { supplier: "ผู้ผลิต", logistic: "ผู้ขนส่ง", kyn: "KYN", claimant: "ผู้แจ้งเคลม" };
/** the role after a Thai word: a space before KYN ("ข้อความจาก KYN"), none before Thai words. */
export const afterThai = (role: string) => (role === "kyn" || role === "KYN" ? " KYN" : CLAIM_ROLE_TH[role] ?? role);
export const isOpenStatus = (s: string) => s !== "closed";

// --- outcome of a claim (sent to Thai Post / an insurer, the answer, the amount) -----------------------------------
export const CLAIM_SENT_TO = [
  { v: "thaipost", label: "ไปรษณีย์ไทย" },
  { v: "insurer", label: "บริษัทประกัน" },
  { v: "other", label: "อื่นๆ" },
] as const;
export const CLAIM_OUTCOMES = [
  { v: "pending", label: "รอผล" },
  { v: "approved", label: "อนุมัติ" },
  { v: "partial", label: "อนุมัติบางส่วน" },
  { v: "denied", label: "ไม่อนุมัติ" },
] as const;
export const outcomeLabel = (v: string | null | undefined) => CLAIM_OUTCOMES.find((o) => o.v === v)?.label ?? "";
export const OTHER_PREFIX = "อื่นๆ: ";
/** sent_to is stored as the Thai words; "อื่นๆ: <text>" carries the free text. */
export function splitSentTo(s: string | null | undefined): { kind: "" | "thaipost" | "insurer" | "other"; text: string } {
  if (!s) return { kind: "", text: "" };
  if (s === "ไปรษณีย์ไทย") return { kind: "thaipost", text: "" };
  if (s === "บริษัทประกัน") return { kind: "insurer", text: "" };
  return { kind: "other", text: s.startsWith(OTHER_PREFIX) ? s.slice(OTHER_PREFIX.length) : s };
}
export const MAX_OUTCOME_AMOUNT = 100_000_000;
/** "q***@domain" for the claimant's email (shown on their own page and on the printed report). */
export const maskEmail = (e: string | null | undefined) => (e && e.includes("@") ? `${e.slice(0, 1)}***${e.slice(e.indexOf("@"))}` : "");
