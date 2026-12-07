// Product claims (KYN doc 5 Dec 2026), database side. Server only. The public QR pages (/t, /trace, /api/trace) never
// import this file.
import { createHash, randomBytes } from "crypto";
import { eq, and, isNull, lt, desc, asc, inArray, sql } from "drizzle-orm";
import { db } from "./db";
import { claims, claimPhotos, claimEvents } from "./db/schema";
import { formatClaim } from "./ids";
import { addNotification, addOrgNotification, addKynNotification, getBatchesByIds, getBatch, isUniqueViolation } from "./store";
import { lotScope } from "./logistic-org";
import { causeLabel, MAX_CLAIM_PHOTOS_PER_KIND, MAX_CLAIM_NOTE, MAX_REPLY_PHOTOS, CLAIM_ROLE_TH, afterThai, CLAIM_STATUS_TH, isOpenStatus, CLAIM_OUTCOMES, CLAIM_SENT_TO, OTHER_PREFIX, MAX_OUTCOME_AMOUNT, splitSentTo, outcomeLabel, type ClaimPhotoKind, type ClaimStatus } from "./claims-meta";
import { isVerified } from "./pack-photo";
import { similarFields } from "./similar";
import { todayBangkok, bangkokDate } from "./evidence";
import type { Batch, User } from "./types";

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
export const newAccessToken = () => randomBytes(24).toString("base64url");
export const validUploadKey = (k: unknown): k is string => typeof k === "string" && /^[A-Za-z0-9_-]{16,64}$/.test(k);

/** A bell is best effort: a failure is logged and the action it belongs to carries on. */
export async function bell(fn: () => Promise<unknown>): Promise<void> {
  try { await fn(); } catch (e) { console.warn("[claims] bell failed:", String((e as Error)?.message ?? e).slice(0, 160)); }
}
const trailing = (id: string) => { const m = /(\d+)$/.exec(id); return m ? parseInt(m[1], 10) : 0; };

// --- photos (unattached until the claim is submitted, found by upload_key) --------------------------------------------
/** Unattached photos (no claim yet) are all the public can add, so there is a global cap on them: more than 40 MB or 150
 *  rows and new uploads are refused (503) until the one-day cleanup frees room. The cleanup runs first. */
export const CLAIM_PENDING_MAX_BYTES = 40 * 1024 * 1024;
export const CLAIM_PENDING_MAX_ROWS = 150;
let brakeLogged = 0;
export async function claimPhotoIntakeFull(limits: { bytes?: number; rows?: number } = {}): Promise<boolean> {
  await db.delete(claimPhotos).where(and(isNull(claimPhotos.claimId), lt(claimPhotos.uploadedAt, new Date(Date.now() - 86400_000).toISOString())));
  const [t] = await db.select({ n: sql<number>`count(*)::int`, b: sql<number>`coalesce(sum(${claimPhotos.size}), 0)::bigint` }).from(claimPhotos).where(isNull(claimPhotos.claimId));
  const full = Number(t.n) > (limits.rows ?? CLAIM_PENDING_MAX_ROWS) || Number(t.b) > (limits.bytes ?? CLAIM_PENDING_MAX_BYTES);
  if (full && Date.now() - brakeLogged > 10 * 60_000) { brakeLogged = Date.now(); console.warn(`[claims] unattached photo cap reached (${t.n} rows, ${Math.round(Number(t.b) / 1024)} KB): refusing uploads`); }
  return full;
}
export async function addClaimPhoto(p: { batchId: string; uploadKey: string; kind: ClaimPhotoKind; mime: string; size: number; data: string; takenAt?: string; takenSrc: string; srcHash?: string | null }) {
  // photos of a claim that was never submitted go after a day
  await db.delete(claimPhotos).where(and(isNull(claimPhotos.claimId), lt(claimPhotos.uploadedAt, new Date(Date.now() - 86400_000).toISOString())));
  const row = { id: `CP-${randomBytes(6).toString("hex").toUpperCase()}`, claimId: null, ...p, takenAt: p.takenAt ?? null, srcHash: p.srcHash ?? null, uploadedAt: new Date().toISOString() };
  const sim = await similarFields(Buffer.from(p.data, "base64"), p.batchId); // flag only, staff-only, best effort
  await db.insert(claimPhotos).values({ ...row, ...sim });
  return { id: row.id, kind: p.kind, takenAt: row.takenAt ?? undefined, uploadedAt: row.uploadedAt, verified: isVerified(row.takenAt, row.uploadedAt) };
}
export async function countPendingClaimPhotos(uploadKey: string, kind: string): Promise<number> {
  return (await db.select({ id: claimPhotos.id }).from(claimPhotos).where(and(eq(claimPhotos.uploadKey, uploadKey), isNull(claimPhotos.claimId), eq(claimPhotos.kind, kind)))).length;
}
export async function pendingClaimPhotoIds(uploadKey: string, batchId: string): Promise<string[]> {
  return (await db.select({ id: claimPhotos.id }).from(claimPhotos).where(and(eq(claimPhotos.uploadKey, uploadKey), eq(claimPhotos.batchId, batchId), isNull(claimPhotos.claimId)))).map((r) => r.id);
}
export async function deletePendingClaimPhoto(id: string, uploadKey: string): Promise<boolean> {
  const r = await db.delete(claimPhotos).where(and(eq(claimPhotos.id, id), eq(claimPhotos.uploadKey, uploadKey), isNull(claimPhotos.claimId))).returning({ id: claimPhotos.id });
  return r.length > 0;
}
export async function getClaimPhotoFile(id: string) {
  const [row] = await db.select().from(claimPhotos).where(eq(claimPhotos.id, id)).limit(1);
  return row ?? null;
}
export const MAX_PER_KIND = MAX_CLAIM_PHOTOS_PER_KIND;

// --- the claim ---------------------------------------------------------------------------------------------------------
export interface NewClaim {
  batch: Batch; carrierOrg: string | null; uploadKey: string;
  cause: string; damagedQty: number | null; damagedUnit: string | null; description: string | null;
  name: string; phone: string | null; email: string | null; verifiedVia: "sms" | "email"; consentVersion: string;
}
/** Creates the case (CLM-YYMM-NNNN), attaches the unattached photos of this upload_key, writes the first event and
 *  rings the bells of the farm, the lot's carrier company and KYN. Returns the case number and the private token (only
 *  its sha256 is stored). */
export async function createClaim(n: NewClaim): Promise<{ id: string; token: string; photos: number }> {
  const token = newAccessToken();
  const now = new Date().toISOString();
  let id = "";
  for (let attempt = 0; attempt < 8; attempt++) {
    const ids = await db.select({ id: claims.id }).from(claims);
    id = formatClaim(ids.reduce((mx, r) => Math.max(mx, trailing(r.id)), 0) + 1);
    try {
      await db.insert(claims).values({
        id, batchId: n.batch.id, supplierId: n.batch.supplierId, carrierOrg: n.carrierOrg, status: "received", cause: n.cause,
        damagedQty: n.damagedQty, damagedUnit: n.damagedUnit, description: n.description, claimantName: n.name, claimantPhone: n.phone,
        claimantEmail: n.email, verifiedVia: n.verifiedVia, verifiedAt: now, consentAt: now, consentVersion: n.consentVersion,
        accessHash: sha256(token), createdAt: now, updatedAt: now,
      });
      break;
    } catch (e) {
      if (attempt === 7 || !isUniqueViolation(e)) throw e;
      await new Promise((r) => setTimeout(r, 15 + Math.random() * 60 * (attempt + 1))); // two claims at the same moment
    }
  }
  const photoIds = await pendingClaimPhotoIds(n.uploadKey, n.batch.id);
  if (photoIds.length) await db.update(claimPhotos).set({ claimId: id }).where(and(eq(claimPhotos.uploadKey, n.uploadKey), eq(claimPhotos.batchId, n.batch.id), isNull(claimPhotos.claimId)));
  await db.insert(claimEvents).values({
    id: `CE-${randomBytes(6).toString("hex").toUpperCase()}`, claimId: id, at: now, actorId: null, actorName: n.name, actorRole: "claimant",
    action: "created", detail: { cause: n.cause, photos: photoIds.length },
  });
  const title = `มีผู้แจ้งปัญหาสินค้า ${id}`;
  const body = `ล็อต ${n.batch.id} · ${causeLabel(n.cause)}`;
  await bell(() => addNotification({ supplierId: n.batch.supplierId, kind: "warning", title, body }));
  if (n.carrierOrg) await bell(() => addOrgNotification(n.carrierOrg!, { kind: "warning", title, body, branchId: n.batch.branchId }));
  await bell(() => addKynNotification({ kind: "warning", title, body }));
  return { id, token, photos: photoIds.length };
}

/** The case for the claimant's private link: only when the token matches. */
export async function getClaimByToken(id: string, token: string) {
  if (!/^CLM-\d{4}-\d{4,}$/.test(id) || !token) return null;
  const [c] = await db.select().from(claims).where(eq(claims.id, id)).limit(1);
  if (!c || c.accessHash !== sha256(token)) return null;
  return c;
}
export async function getClaimPhotoMeta(claimId: string) {
  return db.select({ id: claimPhotos.id, kind: claimPhotos.kind, takenAt: claimPhotos.takenAt, uploadedAt: claimPhotos.uploadedAt }).from(claimPhotos).where(eq(claimPhotos.claimId, claimId)).orderBy(claimPhotos.uploadedAt);
}
export async function getClaimEvents(claimId: string) {
  return db.select().from(claimEvents).where(eq(claimEvents.claimId, claimId)).orderBy(desc(claimEvents.at));
}


// --- staff side (farm, carrier, KYN) -------------------------------------------------------------------------------------
export type ClaimRow = typeof claims.$inferSelect;
export type StaffUser = Pick<User, "id" | "username" | "role" | "orgCode" | "branchId" | "supplierId">;

export async function getClaim(id: string): Promise<ClaimRow | null> {
  if (!/^CLM-\d{4}-\d{4,}$/.test(id)) return null;
  const [c] = await db.select().from(claims).where(eq(claims.id, id)).limit(1);
  return c ?? null;
}
export async function claimEventsAsc(claimId: string) {
  return db.select().from(claimEvents).where(eq(claimEvents.claimId, claimId)).orderBy(asc(claimEvents.at));
}

/** Whether this account may see / work on the case: the lot's farm, a carrier with the lot in scope, any KYN. */
export async function canSeeClaim(user: StaffUser, claim: Pick<ClaimRow, "supplierId" | "batchId">, lot?: Batch | null): Promise<boolean> {
  if (user.role === "kyn") return true;
  if (user.role === "supplier") return !!user.supplierId && user.supplierId === claim.supplierId;
  if (user.role === "logistic") {
    const l = lot ?? (await getBatch(claim.batchId));
    return !!l && (await lotScope(user))(l);
  }
  return false;
}

/** Cases this account may see, newest first, with the lot's product for the list. */
export async function listClaimsFor(user: StaffUser): Promise<{ claim: ClaimRow; lot: Batch | null }[]> {
  const rows = user.role === "supplier" && user.supplierId
    ? await db.select().from(claims).where(eq(claims.supplierId, user.supplierId)).orderBy(desc(claims.createdAt))
    : user.role === "kyn" || user.role === "logistic" ? await db.select().from(claims).orderBy(desc(claims.createdAt)) : [];
  if (!rows.length) return [];
  const lots = new Map((await getBatchesByIds(rows.map((r) => r.batchId))).map((b) => [b.id, b]));
  const test = user.role === "logistic" ? await lotScope(user) : null;
  return rows.map((claim) => ({ claim, lot: lots.get(claim.batchId) ?? null })).filter((r) => (test ? !!r.lot && test(r.lot) : true));
}
export async function countOpenClaims(user: StaffUser): Promise<number> {
  return (await listClaimsFor(user)).filter((r) => isOpenStatus(r.claim.status)).length;
}

const eid = () => `CE-${randomBytes(6).toString("hex").toUpperCase()}`;

/** Bells for the parties of a case, except the one who just acted (the claimant is not a party with a bell). */
export async function notifyClaimParties(claim: Pick<ClaimRow, "id" | "supplierId" | "carrierOrg" | "batchId">, exceptRole: string, title: string, body: string) {
  if (exceptRole !== "supplier") await bell(() => addNotification({ supplierId: claim.supplierId, kind: "info", title, body }));
  // about one lot: the carrier bell goes to that lot's branch (and head office), not to every branch of the company
  if (exceptRole !== "logistic" && claim.carrierOrg) await bell(async () => addOrgNotification(claim.carrierOrg!, { kind: "info", title, body, branchId: (await getBatch(claim.batchId))?.branchId }));
  if (exceptRole !== "kyn") await bell(() => addKynNotification({ kind: "info", title, body }));
}

export interface Actor { id: string; name: string; role: "supplier" | "logistic" | "kyn" }

/** received -> reviewing -> need_info -> closed. Any open status may move to any other; a closed case reopens (to
 *  reviewing) for KYN only. A note is required for need_info and closed; the need_info text is always shown to the
 *  claimant, other notes only when `visible` is set. Returns an error text, or null when done. */
export async function changeClaimStatus(claim: ClaimRow, actor: Actor, to: string, noteRaw: unknown, visibleRaw: unknown): Promise<{ error: string; status: number } | null> {
  if (!(to in CLAIM_STATUS_TH)) return { error: "สถานะไม่ถูกต้อง", status: 400 };
  const next = to as ClaimStatus;
  if (next === claim.status) return { error: "เคสอยู่ในสถานะนี้แล้ว", status: 409 };
  if (claim.status === "closed" && !(next === "reviewing" && actor.role === "kyn")) return { error: "เคสที่ปิดแล้วเปิดใหม่ได้เฉพาะ KYN", status: 403 };
  if (next === "received") return { error: "สถานะไม่ถูกต้อง", status: 400 };
  const note = String(noteRaw ?? "").trim();
  if ((next === "need_info" || next === "closed") && !note) return { error: next === "need_info" ? "กรุณาระบุข้อมูลที่ต้องการเพิ่ม" : "กรุณาระบุเหตุผลที่ปิดเคส", status: 400 };
  if (note.length > MAX_CLAIM_NOTE) return { error: `ข้อความยาวเกินไป (ไม่เกิน ${MAX_CLAIM_NOTE} ตัวอักษร)`, status: 400 };
  const visible = next === "need_info" ? true : visibleRaw === true;
  const now = new Date().toISOString();
  const done = await db.update(claims).set({ status: next, updatedAt: now }).where(and(eq(claims.id, claim.id), eq(claims.status, claim.status))).returning({ id: claims.id });
  if (!done.length) return { error: "เคสเพิ่งถูกเปลี่ยนสถานะ กรุณารีเฟรช", status: 409 };
  await db.insert(claimEvents).values({ id: eid(), claimId: claim.id, at: now, actorId: actor.id, actorName: actor.name, actorRole: actor.role, action: "status", detail: { from: claim.status, to: next, note: note || undefined, visible } });
  await notifyClaimParties(claim, actor.role, `${claim.id} เปลี่ยนสถานะเป็น ${CLAIM_STATUS_TH[next]}`, `โดย${afterThai(actor.role)} · ล็อต ${claim.batchId}`);
  return null;
}

/** A message on the case. `visible` = the claimant may read it on their private page (default off). */
export async function addClaimMessage(claim: ClaimRow, actor: Actor, textRaw: unknown, visibleRaw: unknown): Promise<{ error: string; status: number } | null> {
  const text = String(textRaw ?? "").trim();
  if (!text) return { error: "กรุณาพิมพ์ข้อความ", status: 400 };
  if (text.length > MAX_CLAIM_NOTE) return { error: `ข้อความยาวเกินไป (ไม่เกิน ${MAX_CLAIM_NOTE} ตัวอักษร)`, status: 400 };
  const now = new Date().toISOString();
  await db.update(claims).set({ updatedAt: now }).where(eq(claims.id, claim.id));
  await db.insert(claimEvents).values({ id: eid(), claimId: claim.id, at: now, actorId: actor.id, actorName: actor.name, actorRole: actor.role, action: "message", detail: { text, visible: visibleRaw === true } });
  await notifyClaimParties(claim, actor.role, `${claim.id} มีข้อความใหม่`, `จาก${afterThai(actor.role)} · ล็อต ${claim.batchId}`);
  return null;
}

/** The claimant's answer to a need_info request: text + up to 3 photos, status back to reviewing, bells to all parties. */
export async function addClaimantReply(claim: ClaimRow, uploadKey: string, textRaw: unknown): Promise<{ error: string; status: number } | { photos: number }> {
  if (claim.status !== "need_info") return { error: "เคสนี้ไม่ได้รอข้อมูลเพิ่ม", status: 409 };
  const text = String(textRaw ?? "").trim();
  if (!text) return { error: "กรุณาพิมพ์ข้อความ", status: 400 };
  if (text.length > MAX_CLAIM_NOTE) return { error: `ข้อความยาวเกินไป (ไม่เกิน ${MAX_CLAIM_NOTE} ตัวอักษร)`, status: 400 };
  const ids = await pendingClaimPhotoIds(uploadKey, claim.batchId);
  if (ids.length > MAX_REPLY_PHOTOS) return { error: `แนบได้ไม่เกิน ${MAX_REPLY_PHOTOS} รูป`, status: 400 };
  const now = new Date().toISOString();
  const done = await db.update(claims).set({ status: "reviewing", updatedAt: now }).where(and(eq(claims.id, claim.id), eq(claims.status, "need_info"))).returning({ id: claims.id });
  if (!done.length) return { error: "เคสนี้ไม่ได้รอข้อมูลเพิ่ม", status: 409 };
  if (ids.length) await db.update(claimPhotos).set({ claimId: claim.id }).where(inArray(claimPhotos.id, ids));
  await db.insert(claimEvents).values({ id: eid(), claimId: claim.id, at: now, actorId: null, actorName: claim.claimantName, actorRole: "claimant", action: "reply", detail: { text, photoIds: ids, from: "need_info", to: "reviewing" } });
  await notifyClaimParties(claim, "claimant", `${claim.id} ผู้แจ้งส่งข้อมูลเพิ่มแล้ว`, `เคสกลับเป็น ${CLAIM_STATUS_TH.reviewing} · ล็อต ${claim.batchId}`);
  return { photos: ids.length };
}

export interface OutcomeValues { sentTo: string | null; sentAt: string | null; outcome: string | null; outcomeAmount: number | null; outcomeNote: string | null }
export const outcomeOf = (c: Pick<ClaimRow, "sentTo" | "sentAt" | "outcome" | "outcomeAmount" | "outcomeNote">): OutcomeValues => ({ sentTo: c.sentTo, sentAt: c.sentAt, outcome: c.outcome, outcomeAmount: c.outcomeAmount, outcomeNote: c.outcomeNote });

/** The outcome block: who the case was sent to, when, the answer, the amount (baht) and a note. KYN and the lot's carrier
 *  may save it; the farm reads it. Validated here; one claim_events row with the before and after values; bells to the
 *  other parties. The claimant sees only the answer (see the follow-up page). */
export async function saveClaimOutcome(claim: ClaimRow, actor: Actor, body: Record<string, unknown>): Promise<{ error: string; status: number } | { changed: boolean }> {
  if (actor.role === "supplier") return { error: "ฝั่งผู้ผลิตดูผลการเคลมได้อย่างเดียว", status: 403 };
  const bad = (error: string) => ({ error, status: 400 });
  const kind = String(body.sentTo ?? "");
  if (kind && !CLAIM_SENT_TO.some((o) => o.v === kind)) return bad("ผู้รับเรื่องไม่ถูกต้อง");
  let sentTo: string | null = null;
  if (kind === "thaipost" || kind === "insurer") sentTo = CLAIM_SENT_TO.find((o) => o.v === kind)!.label;
  if (kind === "other") {
    const t = String(body.sentToText ?? "").trim();
    if (!t) return bad("กรุณาระบุผู้ที่ส่งเรื่องให้");
    if (t.length > 60) return bad("ชื่อผู้รับเรื่องยาวเกินไป (ไม่เกิน 60 ตัวอักษร)");
    sentTo = OTHER_PREFIX + t;
  }
  const d = String(body.sentAt ?? "").trim();
  let sentAt: string | null = null;
  if (d) {
    const t0 = Date.parse(`${d}T00:00:00Z`);
    const real = /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(t0) && new Date(t0).toISOString().slice(0, 10) === d;
    if (!real) return bad("วันที่ส่งไม่ถูกต้อง");
    if (d > todayBangkok()) return bad("วันที่ส่งต้องไม่เกินวันนี้");
    if (d < bangkokDate(claim.createdAt)) return bad("วันที่ส่งต้องไม่ก่อนวันที่แจ้งเคลม");
    sentAt = d;
  }
  const o = String(body.outcome ?? "");
  if (o && !CLAIM_OUTCOMES.some((x) => x.v === o)) return bad("ผลไม่ถูกต้อง");
  let amount: number | null = null;
  const rawAmt = body.outcomeAmount;
  if (rawAmt !== "" && rawAmt != null) {
    const n = typeof rawAmt === "number" ? rawAmt : /^\d+(\.\d{1,2})?$/.test(String(rawAmt).trim()) ? Number(String(rawAmt).trim()) : NaN;
    if (!Number.isFinite(n) || n < 0 || n > MAX_OUTCOME_AMOUNT) return bad("จำนวนเงินไม่ถูกต้อง (ตั้งแต่ 0 บาทขึ้นไป)");
    amount = Math.round(n * 100) / 100;
  }
  const note = String(body.outcomeNote ?? "").trim();
  if (note.length > MAX_CLAIM_NOTE) return bad(`หมายเหตุยาวเกินไป (ไม่เกิน ${MAX_CLAIM_NOTE} ตัวอักษร)`);
  const after: OutcomeValues = { sentTo, sentAt, outcome: o || null, outcomeAmount: amount, outcomeNote: note || null };
  const before = outcomeOf(claim);
  if (JSON.stringify(before) === JSON.stringify(after)) return { changed: false };
  const now = new Date().toISOString();
  await db.update(claims).set({ ...after, updatedAt: now }).where(eq(claims.id, claim.id));
  await db.insert(claimEvents).values({ id: eid(), claimId: claim.id, at: now, actorId: actor.id, actorName: actor.name, actorRole: actor.role, action: "outcome", detail: { before, after } });
  await notifyClaimParties(claim, actor.role, `${claim.id} บันทึกผลการเคลม`, `โดย${afterThai(actor.role)} · ล็อต ${claim.batchId}`);
  return { changed: true };
}
