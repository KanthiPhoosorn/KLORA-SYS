// The case page for staff: one timeline sorted by time, every item with its source, plus the plain facts box and the
// edit history. Server only; the public QR pages never import this.
import { getBatch, getSupplier, getPackPhotos, getUserById, activePrintOf, carrierOfLot } from "./store";
import { claimEventsAsc, type ClaimRow } from "./claims";
import { db } from "./db";
import { claimPhotos } from "./db/schema";
import { eq } from "drizzle-orm";
import { CLAIM_PHOTO_KINDS, CLAIM_ROLE_TH, afterThai, CLAIM_STATUS_TH, causeLabel, outcomeLabel, maskEmail, type ClaimStatus } from "./claims-meta";
import { shownTime, isVerified, packTime, type PackPhoto } from "./pack-photo";
import { bangkokDate, overdueLimitDays } from "./evidence";
import { similarLotsOf } from "./similar";
import type { Batch } from "./types";

export type Source = "ผู้ผลิตแจ้ง" | "บันทึกโดยผู้ขนส่ง" | "เวลาจากระบบ" | "ผู้แจ้งเคลม";
export interface TimelinePhoto { id: string; url: string; label: string; badge?: "verified" | "unverified" | "reused"; reusedIn?: string[]; similarLots?: string[] }
export interface TimelineItem { key: string; at: string; source: Source; title: string; lines: string[]; photos: TimelinePhoto[] }
export interface HistoryRow { id: string; at: string; who: string; role: string; what: string }
export interface CaseView {
  claim: ClaimRow; lot: Batch; farmName: string; carrierName: string; product: string;
  items: TimelineItem[]; history: HistoryRow[];
  facts: { receivedAt?: string; condition?: string; note?: string; claimAt: string; gap?: string; overdue?: string };
}

const DAY = 86_400_000;
const gapText = (ms: number) => {
  const m = Math.round(Math.abs(ms) / 60_000);
  const d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mm = m % 60;
  return d ? `${d} วัน ${h} ชม.` : h ? `${h} ชม. ${mm} นาที` : `${mm} นาที`;
};
const cutAt = (ymd: string) => `${ymd}T00:00:00+07:00`;
const photoOf = (p: PackPhoto, label: string): TimelinePhoto => ({ id: p.id, url: p.url, label, badge: p.reused ? "reused" : p.verified ? "verified" : "unverified", reusedIn: p.reusedIn });

/** `opts.maskEmail`: the printed report shows the claimant's email masked, like the claimant's own page. */
export async function buildCase(claim: ClaimRow, opts: { maskEmail?: boolean } = {}): Promise<CaseView | null> {
  const lot = await getBatch(claim.batchId);
  if (!lot) return null;
  const [farm, packs, events, cps, print, receiver] = await Promise.all([
    getSupplier(lot.supplierId), getPackPhotos(lot.id, { withLots: true }), claimEventsAsc(claim.id),
    db.select({ id: claimPhotos.id, kind: claimPhotos.kind, takenAt: claimPhotos.takenAt, uploadedAt: claimPhotos.uploadedAt }).from(claimPhotos).where(eq(claimPhotos.claimId, claim.id)).orderBy(claimPhotos.uploadedAt),
    activePrintOf(lot.id), lot.receivedBy ? getUserById(lot.receivedBy) : Promise.resolve(null),
  ]);
  const product = lot.variety || lot.productType || "สินค้า";
  const items: TimelineItem[] = [];
  const add = (i: TimelineItem) => items.push(i);

  add({ key: "cut", at: cutAt(lot.cutDate), source: "ผู้ผลิตแจ้ง", title: "วันที่เก็บเกี่ยวที่ผู้ผลิตกรอก", lines: [new Date(cutAt(lot.cutDate)).toLocaleDateString("th-TH", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Bangkok" }) + " (กรอกเป็นวันที่ ไม่มีเวลา)"], photos: [] });
  const group = (stage: PackPhoto["stage"]) => packs.filter((p) => p.stage === stage);
  for (const [stage, title, source] of [["harvest", "รูปตอนเก็บเกี่ยว", "ผู้ผลิตแจ้ง"], ["pack", "รูปตอนแพ็ก", "ผู้ผลิตแจ้ง"], ["label", "รูปกล่องพร้อมฉลาก", "เวลาจากระบบ"]] as const) {
    for (const p of group(stage)) {
      const at = stage === "label" ? p.uploadedAt : shownTime(p);
      add({ key: `ph-${p.id}`, at, source, title, lines: stage === "label" ? [] : [`ขึ้นระบบ ${packTime(p.uploadedAt)}`], photos: [photoOf(p, title)] });
    }
  }
  if (print) {
    const by = print.printedRole === "supplier" ? "ผู้ผลิตพิมพ์เอง" : "ผู้ขนส่งพิมพ์";
    add({ key: "print", at: print.printedAt, source: "เวลาจากระบบ", title: "พิมพ์ฉลาก QR", lines: [by], photos: [] });
  }
  if (lot.receivedAt) {
    const who = receiver?.username;
    const lines = [`สภาพสินค้า: ${lot.receivedCondition === "damaged" ? "เสียหาย" : "ปกติ"}`];
    if (lot.receivedNote) lines.push(`หมายเหตุ: ${lot.receivedNote}`);
    if (lot.trackingNo) lines.push(`เลขพัสดุ: ${lot.trackingNo}`);
    if (who) lines.push(`ผู้รับของ: ${who}`);
    const days = Math.round((Date.parse(bangkokDate(lot.receivedAt)) - Date.parse(lot.cutDate)) / DAY);
    lines.push(`จากวันเก็บเกี่ยวถึงรับของ ${Math.max(0, days)} วัน (เกณฑ์ที่ระบบตั้งไว้ ${overdueLimitDays(lot)} วัน)`);
    add({ key: "recv", at: lot.receivedAt, source: "บันทึกโดยผู้ขนส่ง", title: "ผู้ขนส่งรับของ", lines, photos: group("receipt").map((p) => photoOf(p, "รูปกล่องตอนรับของ")) });
  }

  const replyPhotoIds = new Set(events.flatMap((e) => (e.action === "reply" ? (((e.detail ?? {}) as { photoIds?: string[] }).photoIds ?? []) : [])));
  const cpPhoto = (c: (typeof cps)[number]): TimelinePhoto => {
    const verified = isVerified(c.takenAt, c.uploadedAt);
    return { id: c.id, url: `/api/claims/photos/${c.id}`, label: `รูป${CLAIM_PHOTO_KINDS.find((k) => k.v === c.kind)?.label ?? ""}`, badge: verified ? "verified" : "unverified" };
  };
  const first = ["สาเหตุ: " + causeLabel(claim.cause)];
  if (claim.damagedQty != null) first.push(`จำนวนที่เสียหาย: ${claim.damagedQty.toLocaleString("th-TH")} ${claim.damagedUnit ?? ""}`.trim());
  if (claim.description) first.push(claim.description);
  first.push(`ผู้แจ้ง: ${claim.claimantName}${claim.claimantPhone ? ` · ${claim.claimantPhone}` : ""}${claim.claimantEmail ? ` · ${opts.maskEmail ? maskEmail(claim.claimantEmail) : claim.claimantEmail}` : ""}`);
  add({ key: "claim", at: claim.createdAt, source: "ผู้แจ้งเคลม", title: "แจ้งปัญหาสินค้า", lines: first, photos: cps.filter((c) => !replyPhotoIds.has(c.id)).map(cpPhoto) });

  const history: HistoryRow[] = [];
  for (const e of events) {
    const d = (e.detail ?? {}) as { from?: ClaimStatus; to?: ClaimStatus; note?: string; visible?: boolean; text?: string; photoIds?: string[] };
    const who = e.actorName ?? CLAIM_ROLE_TH[e.actorRole] ?? e.actorRole;
    const role = CLAIM_ROLE_TH[e.actorRole] ?? e.actorRole;
    if (e.action === "status") {
      const what = `เปลี่ยนสถานะ ${CLAIM_STATUS_TH[d.from as ClaimStatus] ?? ""} → ${CLAIM_STATUS_TH[d.to as ClaimStatus] ?? ""}`;
      add({ key: e.id, at: e.at, source: "เวลาจากระบบ", title: `${role} ${what}`, lines: d.note ? [`หมายเหตุ: ${d.note}${d.visible ? " (ผู้แจ้งเห็น)" : ""}`] : [], photos: [] });
      history.push({ id: e.id, at: e.at, who, role, what: `${what}${d.note ? ` · ${d.note}` : ""}` });
    } else if (e.action === "message") {
      add({ key: e.id, at: e.at, source: "เวลาจากระบบ", title: `ข้อความจาก${afterThai(e.actorRole)}`, lines: [d.text ?? "", d.visible ? "ผู้แจ้งเห็นข้อความนี้" : "เฉพาะผู้เกี่ยวข้อง ผู้แจ้งไม่เห็น"], photos: [] });
      history.push({ id: e.id, at: e.at, who, role, what: `ส่งข้อความ${d.visible ? " (ผู้แจ้งเห็น)" : ""} · ${d.text ?? ""}` });
    } else if (e.action === "reply") {
      add({ key: e.id, at: e.at, source: "ผู้แจ้งเคลม", title: "ผู้แจ้งส่งข้อมูลเพิ่ม", lines: [d.text ?? ""], photos: cps.filter((c) => d.photoIds?.includes(c.id)).map(cpPhoto) });
      history.push({ id: e.id, at: e.at, who, role, what: `ส่งข้อมูลเพิ่ม (${d.photoIds?.length ?? 0} รูป) · สถานะกลับเป็น ${CLAIM_STATUS_TH.reviewing}` });
    } else if (e.action === "outcome") {
      const dd = (e.detail ?? {}) as { before?: Record<string, unknown>; after?: Record<string, unknown> };
      const show = (k: string, v: unknown) => (v == null || v === "" ? "-" : k === "outcome" ? outcomeLabel(String(v)) : k === "outcomeAmount" ? `${Number(v).toLocaleString("th-TH")} บาท` : String(v));
      const labels: [string, string][] = [["sentTo", "ส่งเรื่องให้"], ["sentAt", "วันที่ส่ง"], ["outcome", "ผล"], ["outcomeAmount", "จำนวนเงิน"], ["outcomeNote", "หมายเหตุ"]];
      const diffs = labels.filter(([k]) => (dd.before?.[k] ?? null) !== (dd.after?.[k] ?? null)).map(([k, l]) => `${l}: ${show(k, dd.before?.[k])} → ${show(k, dd.after?.[k])}`);
      add({ key: e.id, at: e.at, source: "เวลาจากระบบ", title: `${role} บันทึกผลการเคลม`, lines: diffs, photos: [] });
      history.push({ id: e.id, at: e.at, who, role, what: `บันทึกผลการเคลม · ${diffs.join(" · ")}` });
    } else if (e.action === "created") {
      history.push({ id: e.id, at: e.at, who, role, what: `แจ้งเคลม (${cps.length - replyPhotoIds.size} รูป)` });
    } else {
      history.push({ id: e.id, at: e.at, who, role, what: e.action });
    }
  }
  // staff-only similar-photo flag: other lots with a near-identical picture
  const sims = await similarLotsOf(items.flatMap((i) => i.photos.map((p) => p.id)));
  for (const i of items) for (const p of i.photos) { const l = sims.get(p.id); if (l) p.similarLots = l; }
  items.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));

  const facts: CaseView["facts"] = { claimAt: claim.createdAt };
  if (lot.receivedAt) {
    facts.receivedAt = lot.receivedAt;
    facts.condition = lot.receivedCondition === "damaged" ? "เสียหาย" : "ปกติ";
    facts.note = lot.receivedNote;
    const diff = Date.parse(claim.createdAt) - Date.parse(lot.receivedAt);
    facts.gap = `แจ้งเคลม${diff >= 0 ? "หลัง" : "ก่อน"}ผู้ขนส่งรับของ ${gapText(diff)}`;
  }
  return { claim, lot, farmName: farm?.farmName ?? lot.supplierId, carrierName: (await carrierOfLot(lot, print))?.name ?? "-", product, items, history, facts };
}
