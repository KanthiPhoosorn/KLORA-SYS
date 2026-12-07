// Postgres (Neon) store via Drizzle. The public function signatures are identical to the
// previous JSON-file store, so API routes and pages need no changes.
//
// Convention: nullable columns come back from Drizzle as `null`; the domain types use
// optional (`?`, i.e. `undefined`). `clean()` converts null -> undefined on every row read.

import { similarFields } from "./similar";
import { eq, ne, and, or, desc, sql, isNull, isNotNull, inArray, notInArray, like } from "drizzle-orm";
import { randomBytes } from "crypto";
import { db } from "./db";
import { suppliers, batches, users, members, invites, notifications, prints, otp, farmMonthlyInputs, appSettings, packagingAssets, customEntries, batchEvents, carrierLinks, ratings, certFiles, media, packPhotos, logisticOrgs } from "./db/schema";
import { mergeFactors, airFreightCarbon, type Factors } from "./factors";
import { mergeCatalog, rowsCarbon, type PackCatalog, type PackRow } from "./packaging-catalog";
import { innerMaterialsTotals } from "./inner-materials";
import type {
  Supplier,
  Batch,
  SupplierInput,
  BatchInput,
  User,
  PrintLog,
  Member,
  Invite,
  MemberRole,
  Notification,
  FarmMonthlyInput,
  CarbonBreakdownRecord,
  PackagingAsset,
  CustomEntry,
  BatchEvent,
  CarrierLink,
  CarrierKey,
  Rating,
  RatingSummary,
} from "./types";
import {
  codeNumber,
  formatCid,
  formatLot,
  formatPkg,
  nextUserId,
  nextPrintId,
  nextMemberId,
  nextInviteId,
  nextNotificationId,
} from "./ids";
import { enrichBatch, flowerAgeDays, basketReuseCounts, FACTORS } from "./carbon";
import { isWeightBased, unitsOf } from "./produce";
import { isOverdue, daysSinceBangkok, todayBangkok } from "./evidence";
import { thaiDateFull } from "./format";
import { fuelEf, fertilizerEf, chemicalEf, weightedEf } from "./resource-types";
import { isVerified, MAX_PACK_PHOTOS, type PackPhoto, type PhotoStage } from "./pack-photo";

// --- KYN-editable reference factors (app_settings "factors") ------------------
export async function getFactors(): Promise<Factors> {
  const [row] = await db.select().from(appSettings).where(eq(appSettings.key, "factors")).limit(1);
  return mergeFactors(row?.value);
}
export async function saveFactors(value: unknown, userId: string): Promise<Factors> {
  const merged = mergeFactors(value);
  const now = new Date().toISOString();
  await db.insert(appSettings).values({ key: "factors", value: merged, updatedAt: now, updatedBy: userId })
    .onConflictDoUpdate({ target: appSettings.key, set: { value: merged, updatedAt: now, updatedBy: userId } });
  return merged;
}
// --- "อื่นๆ (ระบุ)" review queue ---------------------------------------------------
/** Record a typed-in value; the same field+value (any case) only bumps the counter. */
export async function queueCustomEntry(e: { field: string; value: string; detail?: Record<string, unknown>; supplierId?: string; userId?: string; batchId?: string }): Promise<void> {
  const value = e.value.trim().slice(0, 120);
  if (!value) return;
  const [hit] = await db.select({ id: customEntries.id }).from(customEntries)
    .where(and(eq(customEntries.field, e.field), sql`lower(${customEntries.value}) = ${value.toLowerCase()}`)).limit(1);
  if (hit) {
    await db.update(customEntries).set({ uses: sql`${customEntries.uses} + 1` }).where(eq(customEntries.id, hit.id));
    return;
  }
  await db.insert(customEntries).values({
    id: `CUS-${Date.now().toString(36)}${randomBytes(2).toString("hex")}`.toUpperCase(),
    field: e.field, value, detail: e.detail ?? null, supplierId: e.supplierId ?? null, userId: e.userId ?? null, batchId: e.batchId ?? null,
    createdAt: new Date().toISOString(),
  });
}

export async function getCustomEntries(): Promise<CustomEntry[]> {
  const rows = await db.select().from(customEntries).orderBy(desc(customEntries.createdAt));
  return rows.map((r) => clean<CustomEntry>(r as Record<string, unknown>));
}

export async function reviewCustomEntry(id: string, patch: { status: "approved" | "rejected" | "pending"; ef?: number | null; note?: string | null }, userId: string): Promise<CustomEntry | null> {
  const [r] = await db.update(customEntries).set({ status: patch.status, ef: patch.ef ?? null, note: patch.note ?? null, reviewedAt: new Date().toISOString(), reviewedBy: userId })
    .where(eq(customEntries.id, id)).returning();
  return r ? clean<CustomEntry>(r as Record<string, unknown>) : null;
}

/** KYN-confirmed factors for typed-in values: field → lower(value) → ef. */
export async function approvedCustomEfs(fields: string[]): Promise<Map<string, Map<string, number>>> {
  const rows = await db.select({ field: customEntries.field, value: customEntries.value, ef: customEntries.ef }).from(customEntries)
    .where(and(eq(customEntries.status, "approved"), inArray(customEntries.field, fields)));
  const out = new Map<string, Map<string, number>>();
  for (const r of rows) if (r.ef != null) (out.get(r.field) ?? out.set(r.field, new Map()).get(r.field)!).set(r.value.toLowerCase(), r.ef);
  return out;
}

// --- Reusable packaging registry (บรรจุภัณฑ์หมุนเวียน) ---------------------------

/** How many rounds reference each asset code (packaging_items[].assetId). */
async function assetUseCounts(): Promise<Map<string, number>> {
  const res = await db.execute(sql`SELECT e->>'assetId' AS id, count(DISTINCT b.id)::int AS n FROM batches b, jsonb_array_elements(coalesce(b.packaging_items, '[]'::jsonb)) e WHERE e ? 'assetId' AND b.cancelled_at IS NULL GROUP BY 1`);
  const rows = ((res as unknown as { rows?: { id: string; n: number }[] }).rows ?? (res as unknown as { id: string; n: number }[]));
  return new Map(rows.map((r) => [r.id, Number(r.n)]));
}

/** A farm sees its own items plus carrier/KYN-owned ones; logistic and KYN see everything. */
export async function listPackagingAssets(viewer?: { role: string; supplierId?: string }): Promise<PackagingAsset[]> {
  const rows = await db.select().from(packagingAssets).orderBy(desc(packagingAssets.createdAt));
  const uses = await assetUseCounts();
  return rows
    .map((r) => ({ ...clean<PackagingAsset>(r as Record<string, unknown>), uses: uses.get(r.id) ?? 0 }))
    .filter((a) => viewer?.role !== "supplier" || !a.ownerSupplierId || a.ownerSupplierId === viewer.supplierId);
}

export async function getPackagingAssetsByIds(ids: string[]): Promise<PackagingAsset[]> {
  if (!ids.length) return [];
  const rows = await db.select().from(packagingAssets).where(inArray(packagingAssets.id, ids));
  return rows.map((r) => clean<PackagingAsset>(r as Record<string, unknown>));
}

export async function createPackagingAsset(input: {
  kind: PackagingAsset["kind"]; width?: number; length?: number; height?: number; priorUses?: number;
  ownerSupplierId?: string; ownerLabel?: string; createdBy?: string;
}): Promise<PackagingAsset> {
  const factors = await getFactors();
  for (let attempt = 0; attempt < 5; attempt++) {
    const taken = await db.select({ id: packagingAssets.id }).from(packagingAssets).where(like(packagingAssets.id, "PKG-%"));
    const max = taken.reduce((m, r) => Math.max(m, codeNumber(r.id)), 0);
    const row = {
      id: formatPkg(max + 1 + attempt),
      kind: input.kind,
      width: input.width ?? null, length: input.length ?? null, height: input.height ?? null,
      designLife: (await getCatalog()).packs.find((p) => p.id === input.kind)?.lifetime ?? (factors.reuseLife as Record<string, number>)[input.kind] ?? 100,
      priorUses: Math.max(0, Math.round(input.priorUses ?? 0)),
      ownerSupplierId: input.ownerSupplierId ?? null,
      ownerLabel: input.ownerLabel ?? null,
      createdAt: new Date().toISOString(),
      createdBy: input.createdBy ?? null,
    };
    const inserted = await db.insert(packagingAssets).values(row).onConflictDoNothing().returning();
    if (inserted.length) return { ...clean<PackagingAsset>(inserted[0] as Record<string, unknown>), uses: 0 };
  }
  throw new Error("สร้างรหัสบรรจุภัณฑ์ไม่สำเร็จ ลองใหม่อีกครั้ง");
}

// --- KYN central packaging table (app_settings "packaging_catalog") -----------
export async function getCatalog(): Promise<PackCatalog> {
  const [row] = await db.select().from(appSettings).where(eq(appSettings.key, "packaging_catalog")).limit(1);
  return mergeCatalog(row?.value);
}
export async function saveCatalog(value: unknown, userId: string): Promise<PackCatalog> {
  const merged = mergeCatalog(value);
  const now = new Date().toISOString();
  await db.insert(appSettings).values({ key: "packaging_catalog", value: merged, updatedAt: now, updatedBy: userId })
    .onConflictDoUpdate({ target: appSettings.key, set: { value: merged, updatedAt: now, updatedBy: userId } });
  return merged;
}

export async function getFactorsMeta(): Promise<{ updatedAt?: string; updatedBy?: string }> {
  const [row] = await db.select({ updatedAt: appSettings.updatedAt, updatedBy: appSettings.updatedBy }).from(appSettings).where(eq(appSettings.key, "factors")).limit(1);
  return { updatedAt: row?.updatedAt, updatedBy: row?.updatedBy ?? undefined };
}
import { computeOrderCarbon, packagingTotals, BASKET_SPEC, basketCarbonPerUse, FARM_EF } from "./carbon-kyn";
import { deriveTransportEF } from "./transport-ef";

// Fallback average weight of one fresh cut-flower stem (kg). Used only to derive the
// parcel weight when the farm has not entered its monthly count/yield yet — a real
// weighing or the farm's own stem-weight (yield ÷ count) always takes precedence.
const AVG_STEM_KG = 0.05;

// The SUP "ข้อมูลการใช้ทรัพยากร" form stores monthly resource use + a monthly flower COUNT
// on the supplier profile. Map it onto the KYN monthly-inputs shape so the same
// Dynamic_Flower_EF engine can run off it (count → kg via the avg stem weight).
/** Per-farm input factors: amount-weighted over the farm's lines when it declared several types
 *  (อื่นๆ lines priced with KYN's generic factor), else the single declared type. */
type Generic = { DIESEL: number; FERTILIZER: number; AGROCHEMICAL: number };
function farmEfs(s: Supplier, generic: Generic = FARM_EF, approved?: Map<string, Map<string, number>>) {
  const l = s.resourceLines;
  return l
    ? { fuelEf: weightedEf("fuel", l.fuel, generic.DIESEL, approved?.get("fuel")), fertilizerEf: weightedEf("fertilizer", l.fertilizer, generic.FERTILIZER, approved?.get("fertilizer")), agrochemicalEf: weightedEf("chemical", l.chemical, generic.AGROCHEMICAL, approved?.get("chemical")) }
    : { fuelEf: fuelEf(s.fuelKind), fertilizerEf: fertilizerEf(s.fertilizerKind), agrochemicalEf: chemicalEf(s.chemicalKind) };
}

function supplierToMonthly(s: Supplier, generic?: Generic, approved?: Map<string, Map<string, number>>): FarmMonthlyInput | null {
  const any =
    s.fuelLitres || s.electricityKwh || s.fertilizerKg || s.agriChemicalsKg || s.waterM3 || s.wasteKg;
  if (!any && !s.flowersPerMonth) return null;
  return {
    id: `PROFILE-${s.id}`,
    supplierId: s.id,
    reportingMonth: new Date().toISOString().slice(0, 7),
    dieselLitres: s.fuelLitres,
    electricityKwh: s.electricityKwh,
    fertilizerKg: s.fertilizerKg,
    agrochemicalKg: s.agriChemicalsKg,
    waterM3: s.waterM3,
    organicWasteKg: s.wasteKg,
    // Yield: per-product lines when the farm entered them (stems → kg via avg stem weight),
    // else the legacy single number (a stem count for flower farms, kg for produce farms).
    totalFlowerYieldKg: yieldKgOf(s),
    ...farmEfs(s, generic, approved),
    createdAt: s.createdAt,
  };
}
export function yieldKgOf(s: Pick<Supplier, "yieldLines" | "flowersPerMonth" | "productCategories">): number | undefined {
  const lines = (s.yieldLines ?? []).filter((l) => l.amount > 0);
  if (lines.length) return lines.reduce((sum, l) => sum + (l.unit === "kg" ? l.amount : l.amount * AVG_STEM_KG), 0);
  if (!s.flowersPerMonth) return undefined;
  return growsProduce(s) ? s.flowersPerMonth : s.flowersPerMonth * AVG_STEM_KG;
}
export function growsProduce(s: Pick<Supplier, "productCategories">): boolean {
  return (s.productCategories ?? []).some((c) => c !== "flower");
}

// null -> undefined so rows match the domain types' optional fields.
function clean<T>(row: Record<string, unknown>): T {
  const out: Record<string, unknown> = {};
  for (const k in row) out[k] = row[k] === null ? undefined : row[k];
  return out as T;
}

const trailingNum = (id: string): number => {
  const m = /(\d+)$/.exec(id);
  return m ? parseInt(m[1], 10) : 0;
};

// --- Suppliers ------------------------------------------------------------

// --- Packing photos (12 Oct 2026) — confirm when a round was packed -----------------------------------
const stageOf = (s: string): PhotoStage => (s === "harvest" || s === "label" || s === "receipt" ? s : "pack");
type PackRowMeta = { id: string; batchId?: string | null; takenAt: string | null; takenSrc: string; uploadedAt: string; stage: string; srcHash?: string | null };
const packMeta = (r: PackRowMeta, reused = false): PackPhoto => ({
  id: r.id, url: `/api/pack-photos/${r.id}`, takenAt: r.takenAt ?? undefined, takenSrc: r.takenSrc as PackPhoto["takenSrc"],
  uploadedAt: r.uploadedAt, stage: stageOf(r.stage), reused,
  // a photo that already backs another lot proves nothing about this one
  verified: isVerified(r.takenAt, r.uploadedAt) && !reused,
});
const metaCols = { id: packPhotos.id, batchId: packPhotos.batchId, takenAt: packPhotos.takenAt, takenSrc: packPhotos.takenSrc, uploadedAt: packPhotos.uploadedAt, stage: packPhotos.stage, srcHash: packPhotos.srcHash };
/** Any saved photo already carries this file hash (a reused photo). */
export async function isHashUsed(srcHash: string): Promise<boolean> {
  // the reuse check is about the harvest / packing evidence; label and receipt photos never count
  const r = await db.select({ id: packPhotos.id }).from(packPhotos).where(and(eq(packPhotos.srcHash, srcHash), isNotNull(packPhotos.batchId), inArray(packPhotos.stage, ["pack", "harvest"]))).limit(1);
  return r.length > 0;
}
export async function addPackPhoto(p: { supplierId: string; mime: string; size: number; data: string; takenAt?: string; takenSrc: PackPhoto["takenSrc"]; createdBy: string; stage?: PhotoStage; srcHash?: string | null; batchId?: string | null }): Promise<PackPhoto> {
  // photos picked for a round that was never saved are dropped after a day
  await db.delete(packPhotos).where(and(eq(packPhotos.supplierId, p.supplierId), isNull(packPhotos.batchId), sql`${packPhotos.uploadedAt} < ${new Date(Date.now() - 86400_000).toISOString()}`));
  const stage = p.stage ?? "pack";
  const row = { id: `PP-${randomBytes(6).toString("hex").toUpperCase()}`, ...p, stage, batchId: p.batchId ?? null, srcHash: p.srcHash ?? null, takenAt: p.takenAt ?? null, uploadedAt: new Date().toISOString() };
  const reused = row.srcHash && (stage === "pack" || stage === "harvest") ? await isHashUsed(row.srcHash) : false;
  // similar-photo check (flag only, staff-only, best effort): the hash is of the photo as uploaded, before any stamp
  const sim = await similarFields(Buffer.from(p.data, "base64"), row.batchId);
  await db.insert(packPhotos).values({ ...row, ...sim });
  return packMeta(row, reused);
}

// --- Photos taken by someone other than the round's author (box with its label, carrier receipt) ---------------
/** How many photos of this stage a lot has; for a receipt (not attached yet) the unattached ones this user took for this farm. */
export async function countLotPhotos(stage: "label" | "receipt", lot: { id: string; supplierId: string }, userId: string): Promise<number> {
  const where = stage === "label"
    ? and(eq(packPhotos.stage, "label"), eq(packPhotos.batchId, lot.id))
    : and(eq(packPhotos.stage, "receipt"), or(eq(packPhotos.batchId, lot.id), and(isNull(packPhotos.batchId), eq(packPhotos.supplierId, lot.supplierId), eq(packPhotos.createdBy, userId))));
  return (await db.select({ id: packPhotos.id }).from(packPhotos).where(where)).length;
}
/** Receipt photos taken by this user, still unattached, for a lot's farm: only these may be linked on receive. */
export async function pendingReceiptPhotoIds(lot: { supplierId: string }, userId: string, ids: string[]): Promise<string[]> {
  const asked = [...new Set(ids)];
  if (!asked.length) return [];
  const rows = await db.select({ id: packPhotos.id }).from(packPhotos).where(and(inArray(packPhotos.id, asked), eq(packPhotos.stage, "receipt"), isNull(packPhotos.batchId), eq(packPhotos.supplierId, lot.supplierId), eq(packPhotos.createdBy, userId)));
  const ok = new Set(rows.map((r) => r.id));
  return asked.filter((id) => ok.has(id)).slice(0, MAX_PACK_PHOTOS);
}
export async function attachReceiptPhotos(batchId: string, ids: string[]): Promise<void> {
  if (ids.length) await db.update(packPhotos).set({ batchId }).where(and(inArray(packPhotos.id, ids), eq(packPhotos.stage, "receipt"), isNull(packPhotos.batchId)));
}
/** Label photos of many lots (the farm's table, the carrier's list). */
export async function getLabelPhotosFor(batchIds: string[]): Promise<Record<string, PackPhoto[]>> {
  if (!batchIds.length) return {};
  const rows = await db.select(metaCols).from(packPhotos).where(and(inArray(packPhotos.batchId, batchIds), eq(packPhotos.stage, "label"))).orderBy(packPhotos.uploadedAt);
  const out: Record<string, PackPhoto[]> = {};
  for (const r of rows) (out[r.batchId!] ??= []).push(packMeta(r));
  return out;
}
/** Delete a photo the caller may remove: an unattached receipt photo they took, or a label photo (checked by the route). */
export async function deleteLotPhoto(id: string): Promise<void> {
  await db.delete(packPhotos).where(eq(packPhotos.id, id));
}
export async function getPackPhotoFile(id: string) {
  const [row] = await db.select().from(packPhotos).where(eq(packPhotos.id, id)).limit(1);
  return row ?? null;
}
/** Marks photos whose file hash was already attached to another lot before this one was uploaded; only the later
 *  copy is flagged, so the farm that took the photo first keeps its badge. `withLots` (KYN only) adds which lots. */
async function markReused(rows: PackRowMeta[], withLots: boolean): Promise<PackPhoto[]> {
  const hashes = [...new Set(rows.map((r) => r.srcHash).filter((h): h is string => !!h))];
  const others = hashes.length ? await db.select({ id: packPhotos.id, hash: packPhotos.srcHash, batchId: packPhotos.batchId, uploadedAt: packPhotos.uploadedAt }).from(packPhotos).where(and(inArray(packPhotos.srcHash, hashes), isNotNull(packPhotos.batchId), inArray(packPhotos.stage, ["pack", "harvest"]))) : [];
  return rows.map((r) => {
    const lots = r.srcHash && (r.stage === "pack" || r.stage === "harvest") ? [...new Set(others.filter((o) => o.hash === r.srcHash && o.batchId !== r.batchId && (o.uploadedAt < r.uploadedAt || (o.uploadedAt === r.uploadedAt && o.id < r.id))).map((o) => o.batchId!))] : [];
    const p = packMeta(r, lots.length > 0);
    if (withLots && lots.length) p.reusedIn = lots;
    return p;
  });
}
export async function getPackPhotos(batchId: string, opts: { withLots?: boolean } = {}): Promise<PackPhoto[]> {
  const rows = await db.select(metaCols).from(packPhotos).where(eq(packPhotos.batchId, batchId)).orderBy(packPhotos.uploadedAt);
  return markReused(rows, !!opts.withLots);
}
/** Photos of many lots at once (KYN). */
export async function getPackPhotosFor(batchIds: string[], opts: { withLots?: boolean } = {}): Promise<Record<string, PackPhoto[]>> {
  if (!batchIds.length) return {};
  const rows = await db.select(metaCols).from(packPhotos).where(inArray(packPhotos.batchId, batchIds)).orderBy(packPhotos.uploadedAt);
  const photos = await markReused(rows, !!opts.withLots);
  const out: Record<string, PackPhoto[]> = {};
  photos.forEach((p, i) => (out[rows[i].batchId!] ??= []).push(p));
  return out;
}
/** The round's photos of one stage become exactly `ids` (≤ MAX): the farm's own unsaved photos or ones already on this
 *  lot are linked; photos of that stage dropped from the lot are deleted. The other stage is never touched.
 *  Returns how many of that stage are on the lot. */
export async function setPackPhotos(supplierId: string, batchId: string, ids: string[], stage: "pack" | "harvest" = "pack"): Promise<number> {
  // only this farm's unsaved photos or ones already on this lot count — then the first MAX, in the order sent
  const asked = [...new Set(ids)];
  const mine = and(eq(packPhotos.supplierId, supplierId), eq(packPhotos.stage, stage), or(isNull(packPhotos.batchId), eq(packPhotos.batchId, batchId)));
  const ok = asked.length ? new Set((await db.select({ id: packPhotos.id }).from(packPhotos).where(and(inArray(packPhotos.id, asked), mine))).map((r) => r.id)) : new Set<string>();
  const want = asked.filter((id) => ok.has(id)).slice(0, MAX_PACK_PHOTOS);
  await db.delete(packPhotos).where(and(eq(packPhotos.batchId, batchId), eq(packPhotos.stage, stage), want.length ? notInArray(packPhotos.id, want) : undefined));
  if (want.length) {
    await db.update(packPhotos).set({ batchId }).where(and(inArray(packPhotos.id, want), mine));
  }
  return (await db.select({ id: packPhotos.id }).from(packPhotos).where(and(eq(packPhotos.batchId, batchId), eq(packPhotos.stage, stage)))).length;
}
export async function deletePendingPackPhoto(id: string, supplierId: string): Promise<boolean> {
  const r = await db.delete(packPhotos).where(and(eq(packPhotos.id, id), eq(packPhotos.supplierId, supplierId), isNull(packPhotos.batchId), inArray(packPhotos.stage, ["pack", "harvest"]))).returning({ id: packPhotos.id });
  return r.length > 0;
}

// --- Public farm / product photos (QR page) ------------------------------------------------------------
export const mediaUrl = (id: string) => `/api/media/${id}`;
export const mediaIdOf = (url?: string | null) => /^\/api\/media\/(MD-[A-Z0-9]+)$/.exec(url ?? "")?.[1];
export async function addMedia(m: { supplierId: string; kind: "farm" | "product"; mime: string; size: number; data: string }): Promise<string> {
  const id = `MD-${randomBytes(6).toString("hex").toUpperCase()}`;
  await db.insert(media).values({ id, ...m, createdAt: new Date().toISOString() });
  return id;
}
export async function getMedia(id: string) {
  const [row] = await db.select().from(media).where(eq(media.id, id)).limit(1);
  return row ?? null;
}
/** Remove a farm's images that its profile no longer points at. */
export async function pruneMedia(supplierId: string, keepUrls: (string | undefined | null)[]): Promise<void> {
  const keep = new Set(keepUrls.map(mediaIdOf).filter(Boolean) as string[]);
  const owned = await db.select({ id: media.id }).from(media).where(eq(media.supplierId, supplierId));
  const gone = owned.map((r) => r.id).filter((id) => !keep.has(id));
  if (gone.length) await db.delete(media).where(inArray(media.id, gone));
}

// --- Certificate attachments (Thai Post doc §17) -------------------------------------------------------
export async function addCertFile(f: { supplierId: string; name: string; mime: string; size: number; data: string; uploadedBy?: string }): Promise<{ id: string; name: string }> {
  const id = `CF-${randomBytes(6).toString("hex").toUpperCase()}`;
  await db.insert(certFiles).values({ id, ...f, createdAt: new Date().toISOString() });
  return { id, name: f.name };
}
export async function getCertFile(id: string) {
  const [row] = await db.select().from(certFiles).where(eq(certFiles.id, id)).limit(1);
  return row ?? null;
}
/** The farm's own file ids (to accept only those on a save). */
export async function certFileIdsOf(supplierId: string): Promise<Set<string>> {
  return new Set((await db.select({ id: certFiles.id }).from(certFiles).where(eq(certFiles.supplierId, supplierId))).map((r) => r.id));
}
/** Files no certificate points at any more are removed (a replaced or deleted certificate). */
export async function pruneCertFiles(supplierId: string, keep: string[]): Promise<void> {
  const owned = await certFileIdsOf(supplierId);
  const gone = [...owned].filter((id) => !keep.includes(id));
  if (gone.length) await db.delete(certFiles).where(inArray(certFiles.id, gone));
}
/** The 30-day reminder: one bell notification per certificate + expiry date. */
export async function remindExpiringCerts(s: Supplier): Promise<void> {
  const today = new Date().toISOString().slice(0, 10);
  const soon = new Date(Date.now() + 30 * 86400_000).toISOString().slice(0, 10);
  const due = (s.certifications ?? []).filter((c) => c.expiresAt && c.expiresAt >= today && c.expiresAt <= soon);
  if (!due.length) return;
  const have = new Set((await db.select({ t: notifications.title }).from(notifications).where(eq(notifications.supplierId, s.id))).map((r) => r.t));
  for (const c of due) {
    const name = c.kind === "other" ? c.name ?? "ใบรับรอง" : c.kind;
    const title = `ใบรับรอง ${name} จะหมดอายุ ${c.expiresAt}`;
    if (have.has(title)) continue;
    await addNotification({ supplierId: s.id, kind: "warning", title, body: `ใบรับรอง ${name}${c.certNo ? ` เลขที่ ${c.certNo}` : ""} จะหมดอายุในอีกไม่เกิน 30 วัน ต่ออายุแล้วอัปเดตที่หน้า "ข้อมูลฟาร์ม"` });
  }
}

/** Harvested but never handed over: one bell notification per overdue lot. The title has no day count, so
 *  it stays the same as days pass and the lot is reminded once (deduped by title like the certificates). */
export async function remindOverdueLots(s: Supplier): Promise<void> {
  const now = new Date();
  // nothing can be overdue before 2 days (the shortest limit), so older-than-that is all the query needs
  const latest = todayBangkok(new Date(now.getTime() - 2 * 86400_000));
  const lots = await db.select().from(batches).where(and(eq(batches.supplierId, s.id), isNull(batches.cancelledAt), isNull(batches.receivedAt), sql`${batches.status} <> 'draft'`, sql`${batches.cutDate} <= ${latest}`));
  if (!lots.length) return;
  // a print by the farm itself is not a handover (the box is still at the farm), so only carrier prints count as handled
  const printed = new Set((await db.select({ id: prints.batchId }).from(prints).where(and(inArray(prints.batchId, lots.map((l) => l.id)), or(isNull(prints.cancelled), eq(prints.cancelled, false)), or(isNull(prints.printedRole), ne(prints.printedRole, "supplier"))))).map((r) => r.id));
  const due = lots.map((l) => clean<Batch>(l)).filter((b) => isOverdue(b, { printed: printed.has(b.id), now }));
  if (!due.length) return;
  const have = new Set((await db.select({ t: notifications.title }).from(notifications).where(eq(notifications.supplierId, s.id))).map((r) => r.t));
  for (const b of due) {
    const title = `ล็อต ${b.id} เก็บเกี่ยวแล้วยังไม่ได้ส่ง`;
    if (have.has(title)) continue;
    await addNotification({ supplierId: s.id, kind: "warning", title, body: `เก็บเกี่ยวเมื่อ ${thaiDateFull(b.cutDate)} ผ่านมา ${daysSinceBangkok(b.cutDate, now)} วันแล้ว ถ้าส่งแล้วให้ผู้ขนส่งพิมพ์ฉลากหรือสแกนรับของ ถ้าไม่ส่งแล้วยกเลิกรายการได้ที่หน้าประวัติ` });
  }
}

// --- Satisfaction ratings (QR page, Thai Post doc §15) -------------------------------------------------
/** Who handles a lot, for its การขนส่ง rating: the bound carrier org, else the org that printed its QR,
 *  else the carrier's name on the round. */
export async function carrierOfLot(b: Batch, print?: PrintLog | null): Promise<{ key: string; name: string } | null> {
  const org = b.carrierOrg ?? print?.orgCode;
  if (org) {
    const [u] = await db.select({ company: users.company }).from(users).where(eq(users.orgCode, org)).limit(1);
    return { key: org, name: u?.company ?? org };
  }
  const label = b.provider || b.carrier;
  return label ? { key: label, name: label } : null;
}
/** One rating per (lot, device); sending again replaces it. */
export async function upsertRating(r: { batchId: string; supplierId: string; carrierKey?: string; carrierName?: string; farmStars?: number; transportStars?: number; comment?: string; rater: string }): Promise<Rating> {
  const now = new Date().toISOString();
  const [row] = await db.insert(ratings).values({ id: `RAT-${randomBytes(6).toString("hex").toUpperCase()}`, ...r, createdAt: now, updatedAt: now })
    .onConflictDoUpdate({ target: [ratings.batchId, ratings.rater], set: { farmStars: r.farmStars ?? null, transportStars: r.transportStars ?? null, comment: r.comment ?? null, carrierKey: r.carrierKey ?? null, carrierName: r.carrierName ?? null, updatedAt: now } })
    .returning();
  return clean<Rating>(row);
}
export async function getMyRating(batchId: string, rater: string): Promise<Rating | null> {
  const [row] = await db.select().from(ratings).where(and(eq(ratings.batchId, batchId), eq(ratings.rater, rater))).limit(1);
  return row ? clean<Rating>(row) : null;
}
const summaryOf = (xs: (number | null)[]): RatingSummary => { const v = xs.filter((x): x is number => x != null); return { n: v.length, avg: v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0 }; };
/** The averages shown on the QR page: this farm (over all its lots) and this carrier. */
export async function ratingSummary(supplierId: string, carrierKey?: string | null): Promise<{ farm: RatingSummary; transport: RatingSummary }> {
  const farm = await db.select({ s: ratings.farmStars }).from(ratings).where(eq(ratings.supplierId, supplierId));
  const tr = carrierKey ? await db.select({ s: ratings.transportStars }).from(ratings).where(eq(ratings.carrierKey, carrierKey)) : [];
  return { farm: summaryOf(farm.map((x) => x.s)), transport: summaryOf(tr.map((x) => x.s)) };
}
/** Ratings for a back office: a farm's, a carrier's (org code / names), or all (KYN). Newest first. */
export async function getRatings(f: { supplierId?: string; carrierKeys?: string[] } = {}): Promise<Rating[]> {
  const where = f.supplierId ? eq(ratings.supplierId, f.supplierId) : f.carrierKeys ? inArray(ratings.carrierKey, f.carrierKeys.length ? f.carrierKeys : ["–"]) : undefined;
  const rows = await db.select().from(ratings).where(where).orderBy(desc(ratings.updatedAt));
  return rows.map((r) => clean<Rating>(r));
}

// --- Carrier sign-up links ---------------------------------------------------------------------------
type CarrierLinkRow = typeof carrierLinks.$inferSelect;
const linkOf = (r: CarrierLinkRow): CarrierLink => clean<CarrierLink>(r);

export async function createCarrierLink(input: { orgCode: string; company?: string; carrierKey: CarrierKey; branch?: string; branchId?: string; createdBy: string }): Promise<CarrierLink> {
  const [row] = await db.insert(carrierLinks).values({
    token: randomBytes(6).toString("base64url"),
    orgCode: input.orgCode, company: input.company ?? null, carrierKey: input.carrierKey, branch: input.branch ?? null, branchId: input.branchId ?? null,
    createdBy: input.createdBy, createdAt: new Date().toISOString(),
  }).returning();
  return linkOf(row);
}
export async function getCarrierLink(token: string): Promise<CarrierLink | null> {
  const [row] = await db.select().from(carrierLinks).where(eq(carrierLinks.token, token)).limit(1);
  return row ? linkOf(row) : null;
}
/** The org's links (newest first) with the farms that joined through each. */
export async function getCarrierLinks(orgCode: string): Promise<(CarrierLink & { farms: { id: string; code?: string; name: string }[] })[]> {
  const rows = await db.select().from(carrierLinks).where(eq(carrierLinks.orgCode, orgCode)).orderBy(desc(carrierLinks.createdAt));
  const farms = await db.select({ id: suppliers.id, code: suppliers.code, name: suppliers.farmName, link: suppliers.carrierLink }).from(suppliers).where(eq(suppliers.carrierOrg, orgCode));
  return rows.map((r) => ({ ...linkOf(r), farms: farms.filter((f) => f.link === r.token).map((f) => ({ id: f.id, code: f.code ?? undefined, name: f.name })) }));
}
export async function revokeCarrierLink(token: string, orgCode: string): Promise<boolean> {
  const r = await db.update(carrierLinks).set({ revokedAt: new Date().toISOString() }).where(and(eq(carrierLinks.token, token), eq(carrierLinks.orgCode, orgCode), isNull(carrierLinks.revokedAt))).returning();
  return r.length > 0;
}
/** Use a link once: only an open link counts (one statement — checked and counted together). */
export async function useCarrierLink(token: string): Promise<CarrierLink | null> {
  const [row] = await db.update(carrierLinks).set({ uses: sql`${carrierLinks.uses} + 1` }).where(and(eq(carrierLinks.token, token), isNull(carrierLinks.revokedAt))).returning();
  return row ? linkOf(row) : null;
}
/** The farm fields a link sets — always taken from the stored link, never from the request. */
export const bindingOf = (l: CarrierLink) => ({ signupVia: l.carrierKey, carrierOrg: l.orgCode, carrierCompany: l.company ?? undefined, carrierBranch: l.branch ?? undefined, carrierBranchId: l.branchId ?? undefined, carrierLink: l.token });

export async function getSuppliers(): Promise<Supplier[]> {
  const rows = await db.select().from(suppliers);
  return rows.map((r) => clean<Supplier>(r));
}

/** Farm names for a list of ids (one query, not every farm). */
export async function getSuppliersByIds(ids: string[]): Promise<Supplier[]> {
  if (!ids.length) return [];
  const rows = await db.select().from(suppliers).where(inArray(suppliers.id, [...new Set(ids)]));
  return rows.map((r) => clean<Supplier>(r));
}

export async function getSupplier(id: string): Promise<Supplier | null> {
  const r = await db.select().from(suppliers).where(or(eq(suppliers.id, id), eq(suppliers.code, id))).limit(1);
  return r[0] ? clean<Supplier>(r[0]) : null;
}

/** Next CID running number — one sequence for farms and logistic organisations. */
async function nextCidNumber(): Promise<number> {
  const [s] = await db.select({ code: suppliers.code }).from(suppliers).where(sql`${suppliers.code} like 'CID-%'`).orderBy(desc(suppliers.code)).limit(1);
  const [u] = await db.select({ code: users.orgCode }).from(users).where(sql`${users.orgCode} like 'CID-%'`).orderBy(desc(users.orgCode)).limit(1);
  const [o] = await db.select({ code: logisticOrgs.orgCode }).from(logisticOrgs).orderBy(desc(logisticOrgs.orgCode)).limit(1);
  return Math.max(codeNumber(s?.code), codeNumber(u?.code), codeNumber(o?.code)) + 1;
}
/** A fresh CID for a new logistic company (+attempt on a clash). */
export async function newOrgCode(attempt = 0): Promise<string> {
  return formatCid((await nextCidNumber()) + attempt);
}

export async function addSupplier(input: SupplierInput): Promise<Supplier> {
  const now = new Date();
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = formatCid((await nextCidNumber()) + attempt);
    const row = { ...input, id: code, code, status: "active" as const, createdAt: now.toISOString() };
    const inserted = await db.insert(suppliers).values(row).onConflictDoNothing().returning();
    if (inserted.length) return clean<Supplier>(inserted[0]);
  }
  throw new Error("สร้างรหัสองค์กรไม่สำเร็จ ลองใหม่อีกครั้ง");
}

export async function updateSupplier(
  id: string,
  patch: Partial<Omit<Supplier, "id" | "createdAt">>,
): Promise<Supplier | null> {
  const [updated] = await db.update(suppliers).set(patch).where(eq(suppliers.id, id)).returning();
  return updated ? clean<Supplier>(updated) : null;
}

// --- Batches --------------------------------------------------------------

/** Every active lot — cancelled ones (ยกเลิกรายการ) are kept for the farm's history but leave
 *  logistic / KYN lists and every total. Pass { withCancelled: true } to include them. */
export async function getBatches(opts: { withCancelled?: boolean } = {}): Promise<Batch[]> {
  const rows = await db.select().from(batches).where(opts.withCancelled ? undefined : isNull(batches.cancelledAt));
  return rows.map((r) => clean<Batch>(r));
}

// --- lot history (ประวัติการแก้ไข) ---------------------------------------------------
export async function addBatchEvent(e: Omit<BatchEvent, "id" | "at"> & { at?: string }): Promise<void> {
  await db.insert(batchEvents).values({
    id: `EVT-${Date.now().toString(36)}${randomBytes(3).toString("hex")}`.toUpperCase(),
    batchId: e.batchId, at: e.at ?? new Date().toISOString(), actorId: e.actorId ?? null, actorName: e.actorName ?? null,
    action: e.action, detail: e.detail ?? null,
  });
}
export async function getBatchEvents(batchId: string): Promise<BatchEvent[]> {
  const rows = await db.select().from(batchEvents).where(eq(batchEvents.batchId, batchId)).orderBy(batchEvents.at);
  return rows.map((r) => clean<BatchEvent>(r as Record<string, unknown>));
}
/** Active (not cancelled) print of a lot, if any. */
export async function activePrintOf(batchId: string): Promise<PrintLog | null> {
  const r = await db.select().from(prints).where(and(eq(prints.batchId, batchId), or(isNull(prints.cancelled), eq(prints.cancelled, false)))).limit(1);
  return r[0] ? clean<PrintLog>(r[0]) : null;
}

/** Lots by id, cancelled ones included (one query). */
export async function getBatchesByIds(ids: string[]): Promise<Batch[]> {
  if (!ids.length) return [];
  const rows = await db.select().from(batches).where(inArray(batches.id, [...new Set(ids)]));
  return rows.map((r) => clean<Batch>(r));
}

/** By LOT code, or by the pre-rename BAT id (old QR stickers, old links). */
export async function getBatch(id: string): Promise<Batch | null> {
  const r = await db.select().from(batches).where(or(eq(batches.id, id), eq(batches.legacyId, id))).limit(1);
  return r[0] ? clean<Batch>(r[0]) : null;
}

/** An active lot by its tracking number (exact, case-insensitive); cancelled lots are ignored. */
export async function getBatchByTracking(no: string): Promise<Batch | null> {
  const t = no.trim();
  if (!t) return null;
  const r = await db.select().from(batches)
    .where(and(sql`upper(${batches.trackingNo}) = ${t.toUpperCase()}`, isNull(batches.cancelledAt))).limit(1);
  return r[0] ? clean<Batch>(r[0]) : null;
}

export async function getBatchesBySupplier(supplierId: string): Promise<Batch[]> {
  const rows = await db.select().from(batches).where(eq(batches.supplierId, supplierId));
  return rows.map((r) => clean<Batch>(r));
}

export async function addBatch(input: BatchInput): Promise<Batch> {
  const supplier = await getSupplier(input.supplierId);
  if (!supplier) throw new Error(`ไม่พบฟาร์ม: ${input.supplierId}`);
  if (supplier.status === "suspended") throw new Error("ฟาร์มนี้ถูกระงับการใช้งาน");

  const now = new Date();
  const entryDate = now.toISOString().slice(0, 10);
  const [last] = await db.select({ id: batches.id }).from(batches).where(sql`${batches.id} like 'LOT-%'`).orderBy(sql`substring(${batches.id} from 10)::int desc`).limit(1);
  const lotNo = codeNumber(last?.id) + 1;

  const row = {
    id: formatLot(lotNo, now),
    supplierId: input.supplierId,
    flowerCount: input.flowerCount,
    variety: input.variety,
    cutDate: input.cutDate,
    shipDate: input.shipDate,
    carrierOrg: input.carrierOrg,
    distanceKm: input.distanceKm,
    destination: input.destination,
    destinationAddress: input.destinationAddress,
    destLat: input.destLat,
    destLng: input.destLng,
    innerMaterials: input.innerMaterials?.length ? input.innerMaterials : null,
    carrier: input.carrier,
    provider: input.provider,
    postalCode: input.postalCode,
    branch: input.branch,
    branchId: input.branchId,
    boxMaterial: input.boxMaterial,
    weightKg: input.weightKg,
    basketIds: (input.basketIds ?? []).filter(Boolean),
    packagingItems: input.packagingItems ?? null,
    shippedWeightKg: input.shippedWeightKg,
    vehicleKey: input.vehicleKey,
    fuelKey: input.fuelKey,
    isReeferUsed: input.isReeferUsed,
    // Produce extension — a legacy flower entry lands as flower / stem / quantity = flowerCount.
    productCategory: input.productCategory ?? "flower",
    productType: input.productType,
    quantity: input.quantity ?? input.flowerCount,
    unit: input.unit ?? (input.productCategory && input.productCategory !== "flower" ? "kg" : "stem"),
    plantingDate: input.plantingDate,
    ripenessAtHarvest: input.ripenessAtHarvest,
    grade: input.grade,
    ethyleneUsed: input.ethyleneUsed,
    ethyleneNote: input.ethyleneNote,
    pieceCount: input.pieceCount,
    pieceUnit: input.pieceUnit,
    entryDate,
    co2ePerFlower: 0,
    ageDays: flowerAgeDays(input.cutDate, entryDate),
    expectedAgeDays: input.expectedAgeDays,
    status: input.status ?? ("submitted" as const),
    shipmentStatus: "cutting" as const,
    createdAt: now.toISOString(),
  };
  // a lot code freed by deleted test data must not inherit that lot's history
  await db.delete(batchEvents).where(eq(batchEvents.batchId, row.id));
  const [inserted] = await db.insert(batches).values(row).returning();
  return clean<Batch>(inserted);
}

// opts.advanceShipment: a KYN/carrier compute moves a "cutting" round to "in_transit"; the
// automatic compute-on-submit leaves the shipment status alone (the parcel hasn't left the farm).
export async function computeBatch(id: string, opts: { advanceShipment?: boolean } = {}): Promise<Batch | null> {
  const advanceShipment = opts.advanceShipment ?? true;
  const b = await getBatch(id);
  if (!b) return null;
  const supplier = await getSupplier(b.supplierId);
  if (!supplier) return null;

  const siblings = await getBatchesBySupplier(b.supplierId);
  const reuse = basketReuseCounts(siblings);
  const ageDays = flowerAgeDays(b.cutDate, b.entryDate);

  // KYN full-spec engine runs whenever the shipment declares its packaging.
  // The parcel weight the engine needs is either weighed (shippedWeightKg) or, when the
  // SUP form doesn't collect a scale weight, derived from the farm's own stem weight
  // (monthly yield ÷ monthly count) with a sensible fallback. Batches with no packaging
  // at all (older / quick entries) still use the legacy engine.
  // Produce (ผัก/ผลไม้) is weight-based, so it always uses the KYN engine — with or without
  // packaging lines — and its CO₂e is reported per kg; flowers keep per-stem.
  const weightBased = isWeightBased(b);
  const hasKynData = weightBased || (Array.isArray(b.packagingItems) && b.packagingItems.length > 0);
  const units = unitsOf(b);

  let co2ePerFlower: number;
  let breakdown: CarbonBreakdownRecord;

  if (hasKynData) {
    // Prefer a dedicated monthly record; otherwise use the farm's profile resource fields.
    const factors = await getFactors();
    const stored = await getLatestFarmMonthly(b.supplierId);
    // A stored monthly record still uses the farm's declared fuel/fertilizer/chemical types;
    // everything else falls back to the KYN-edited generic factors.
    const approved = await approvedCustomEfs(["fuel", "fertilizer", "chemical"]);
    const base = stored
      ? { ...stored, ...farmEfs(supplier, factors.farm, approved) }
      : supplierToMonthly(supplier, factors.farm, approved);
    const monthly = base ? { ...base, base: factors.farm } : null;
    const derivedRaw = b.vehicleKey && b.fuelKey ? deriveTransportEF(b.vehicleKey, b.fuelKey) : null;
    const tkmOverride = b.vehicleKey && b.fuelKey ? factors.vehicleTkm[`${b.vehicleKey}|${b.fuelKey}`] : undefined;
    const derived = tkmOverride ? { ...(derivedRaw ?? { efVkm: 0, sourced: false, basis: "" }), efTkm: tkmOverride } : derivedRaw;
    const inner = innerMaterialsTotals(b.innerMaterials);
    // ประเภทการใช้งาน: a reusable item carries 1/designLife of its manufacturing carbon per trip,
    // a single-use one all of it. Older rounds (no usage) keep the old rule: baskets reusable
    // (100 trips), boxes/film single-use. Weight always rides along in full.
    const all = b.packagingItems ?? [];
    const assetLife = new Map((await getPackagingAssetsByIds([...new Set(all.map((p) => p.assetId).filter((x): x is string => !!x))])).map((x) => [x.id, x.designLife]));
    // New rounds: KYN catalog rows (standard weight × material EF, ÷ lifetime when reused) — §4.9
    const v2 = all.filter((p) => p.v === 2) as unknown as PackRow[];
    const packEfs = v2.length ? await approvedCustomEfs(["packaging", "inner"]) : null;
    const v2Totals = v2.length
      ? rowsCarbon(v2, await getCatalog(), (id) => (id ? assetLife.get(id) : undefined), (field, name) => packEfs?.get(field)?.get(name.toLowerCase()))
      : { weightKg: 0, carbon: 0, estimate: false };
    const lines = all.filter((p) => p.v !== 2);
    const cyclesOf = (p: (typeof lines)[number]) =>
      p.usage === "single" ? 1
        : p.usage === "reusable" ? (p.assetId && assetLife.get(p.assetId)) || (factors.reuseLife as Record<string, number>)[p.kind] || 1
          : p.kind === "basket" ? BASKET_SPEC.defaultCycles : 1;
    const packItems = lines
      .filter((p): p is typeof p & { kind: "corrugated_box" | "plastic_film" } => p.kind === "corrugated_box" || p.kind === "plastic_film")
      .map((p) => ({ type: p.kind, width: p.width ?? 0, length: p.length ?? 0, height: p.height ?? 0, quantity: p.quantity || 0, reuseCycles: cyclesOf(p) }));
    const basketLines = lines.filter((p) => p.kind === "basket");
    const basketWeight = basketLines.reduce((sum, p) => sum + (p.quantity || 0) * BASKET_SPEC.weightKg, 0);
    const basketCarbon = basketLines.reduce((sum, p) => sum + (p.quantity || 0) * basketCarbonPerUse(cyclesOf(p)), 0);
    const extraPack = { weightKg: inner.weightKg + basketWeight + v2Totals.weightKg, carbon: inner.carbon + basketCarbon + v2Totals.carbon };

    // Derive the gross parcel weight when it wasn't weighed on a scale:
    //   flower weight  = flowerCount × stem weight (farm's own yield÷count, else AVG_STEM_KG)
    //   parcel weight  = flower weight + packaging weight
    // so netFlowerWeight() recovers the flower weight after the engine subtracts packaging.
    let shippedWeightKg = b.shippedWeightKg ?? 0;
    if (shippedWeightKg <= 0 && weightBased) {
      // Produce: the declared quantity IS the product weight; add packaging on top.
      shippedWeightKg = units + packagingTotals(packItems).weightKg + extraPack.weightKg;
    } else if (shippedWeightKg <= 0) {
      const stemKg =
        monthly?.totalFlowerYieldKg && supplier.flowersPerMonth
          ? monthly.totalFlowerYieldKg / supplier.flowersPerMonth
          : AVG_STEM_KG;
      const packWeight = packagingTotals(packItems).weightKg + extraPack.weightKg;
      shippedWeightKg = b.flowerCount * stemKg + packWeight;
    }
    // International: the road leg (farm → origin airport, distanceKm) plus the air-freight leg.
    const air = b.shipType === "international" ? airFreightCarbon(shippedWeightKg, b.flightDistanceKm ?? 0, factors) : 0;

    const r = computeOrderCarbon({
      packagingItems: packItems,
      basketCount: 0, // baskets are in extraPackaging (per-line design life)
      shippedWeightKg,
      flowerCount: units, // denominator: stems for flowers, kg for produce
      farmMonthly: monthly ?? undefined,
      extraPackaging: extraPack,
      extraTransportCarbon: air,
      transport: derived
        ? {
            method: "tkm",
            distanceKm: b.distanceKm,
            grossWeightKg: shippedWeightKg,
            efTkm: derived.efTkm,
            isReeferUsed: b.isReeferUsed,
          }
        : { method: "vkm", distanceKm: b.distanceKm, efVkm: FACTORS.TRANSPORT, isReeferUsed: b.isReeferUsed },
    });
    co2ePerFlower = r.perStem;
    breakdown = { engine: "kyn", farm: r.farm, packaging: r.packaging, transport: r.transport, total: r.total, perStem: r.perStem, flowerEF: r.flowerEF, netFlowerWeightKg: r.netFlowerWeightKg, packagingWeightKg: r.packagingWeightKg, air, innerPackaging: inner.carbon, ...(v2Totals.estimate ? { packagingEstimate: true } : {}) };
  } else {
    const legacy = enrichBatch(b, supplier, (bid) => reuse.get(bid) ?? 0);
    co2ePerFlower = legacy.co2ePerFlower;
    breakdown = {
      engine: "legacy",
      farm: legacy.breakdown.plantingCarbon,
      packaging: legacy.breakdown.basketCarbonPerCycle,
      transport: legacy.breakdown.transportCarbon,
      total: legacy.co2ePerFlower * units,
      perStem: legacy.co2ePerFlower,
      flowerEF: 0,
      netFlowerWeightKg: 0,
      packagingWeightKg: 0,
    };
  }

  const [updated] = await db
    .update(batches)
    .set({
      co2ePerFlower,
      ageDays,
      carbonBreakdown: breakdown,
      status: "computed",
      shipmentStatus: advanceShipment && b.shipmentStatus === "cutting" ? "in_transit" : b.shipmentStatus,
    })
    .where(eq(batches.id, id))
    .returning();
  return updated ? clean<Batch>(updated) : null;
}

export async function updateBatch(
  id: string,
  patch: Partial<Omit<Batch, "id" | "supplierId" | "createdAt">>,
): Promise<Batch | null> {
  const [updated] = await db.update(batches).set(patch).where(eq(batches.id, id)).returning();
  return updated ? clean<Batch>(updated) : null;
}

// --- Users ----------------------------------------------------------------

export async function getUsers(): Promise<User[]> {
  const rows = await db.select().from(users);
  return rows.map((r) => clean<User>(r));
}

/** One user by id (a single-row read; getCurrentUser runs on every request). */
export async function getUserById(id: string): Promise<User | null> {
  const [r] = await db.select().from(users).where(eq(users.id, id)).limit(1);
  return r ? clean<User>(r) : null;
}

// Match by username OR email, case-insensitive. ROOT rows only: a role row linked to an account (account_id set) shares
// its root's email and username, so the login always finds the one row that holds the credentials.
export async function getUserByLogin(login: string): Promise<User | null> {
  const q = login.trim().toLowerCase();
  const r = await db
    .select()
    .from(users)
    .where(sql`(lower(${users.username}) = ${q} or lower(${users.email}) = ${q}) and ${users.accountId} is null`)
    .limit(1);
  return r[0] ? clean<User>(r[0]) : null;
}

/** The id of the account a row belongs to: its root row (account_id null = the row is the root). */
export const rootOf = (u: Pick<User, "id" | "accountId">): string => u.accountId ?? u.id;
/** The root row and every role row linked to it, oldest first. */
export async function accountRows(user: Pick<User, "id" | "accountId">): Promise<User[]> {
  const root = rootOf(user);
  const rows = await db.select().from(users).where(or(eq(users.id, root), eq(users.accountId, root))).orderBy(users.createdAt, users.id);
  return rows.map((r) => clean<User>(r));
}
/** The row that holds the credentials (password, email, username) of this row's account. */
export async function getRootRow(user: User): Promise<User | null> {
  return user.accountId ? getUserById(user.accountId) : user;
}

export async function addUser(input: Omit<User, "id" | "createdAt">): Promise<User> {
  const orgCode = input.role === "logistic" && !input.orgCode ? formatCid(await nextCidNumber()) : input.orgCode;
  for (let attempt = 0; ; attempt++) {
    const ids = await db.select({ id: users.id }).from(users);
    const maxN = ids.reduce((mx, r) => Math.max(mx, trailingNum(r.id)), 0);
    const row = { ...input, orgCode, id: nextUserId(maxN), createdAt: new Date().toISOString() };
    try {
      const [inserted] = await db.insert(users).values(row).returning();
      return clean<User>(inserted);
    } catch (e) {
      if (attempt >= 4 || !isUniqueViolation(e)) throw e; // two sign-ups at the same moment picked the same id
      await new Promise((r) => setTimeout(r, 15 + Math.random() * 60 * (attempt + 1)));
    }
  }
}

/** username / email changed on an account: the root and every linked role row keep the same identity. */
export async function setAccountIdentity(user: Pick<User, "id" | "accountId">, patch: { username: string; email: string }): Promise<void> {
  const root = rootOf(user);
  await db.update(users).set(patch).where(or(eq(users.id, root), eq(users.accountId, root)));
}

export async function updateUser(
  id: string,
  patch: Partial<Omit<User, "id" | "createdAt">>,
): Promise<User | null> {
  const [updated] = await db.update(users).set(patch).where(eq(users.id, id)).returning();
  return updated ? clean<User>(updated) : null;
}

// --- Notifications --------------------------------------------------------

/** A farm's bell: its own rows, plus the old rows meant for every farm (no supplier, no audience). A row with an
 *  audience ("org" for a carrier company, "kyn") is never shown to a farm, even though its supplier_id is empty. */
export async function getNotifications(supplierId?: string): Promise<Notification[]> {
  if (!supplierId) return []; // no farm, no farm bell (org and KYN rows have their own readers)
  const rows = await db
    .select()
    .from(notifications)
    .where(or(eq(notifications.supplierId, supplierId), and(isNull(notifications.supplierId), isNull(notifications.audience))))
    .orderBy(desc(notifications.createdAt));
  return rows.map((r) => clean<Notification>(r));
}
/** A carrier company's bell (every account of the company sees it). */
export type OrgBellScope = { hq: boolean; branchId?: string | null };
/** Which of a company's bell rows an account sees: head office all of them; a branch the rows with no branch and its own. */
const orgScope = (orgCode: string, scope?: OrgBellScope) =>
  and(eq(notifications.audience, "org"), eq(notifications.orgCode, orgCode), scope && !scope.hq ? or(isNull(notifications.branchId), scope.branchId ? eq(notifications.branchId, scope.branchId) : undefined) : undefined);
export async function getOrgNotifications(orgCode: string, scope?: OrgBellScope): Promise<Notification[]> {
  const rows = await db.select().from(notifications).where(orgScope(orgCode, scope)).orderBy(desc(notifications.createdAt));
  return rows.map((r) => clean<Notification>(r));
}
/** KYN's bell. */
export async function getKynNotifications(): Promise<Notification[]> {
  const rows = await db.select().from(notifications).where(eq(notifications.audience, "kyn")).orderBy(desc(notifications.createdAt));
  return rows.map((r) => clean<Notification>(r));
}

/** A Postgres unique violation (drizzle wraps the driver error: the message is "Failed query", the cause has the text). */
export const isUniqueViolation = (e: unknown) => /duplicate key|unique/i.test(String((e as Error)?.message ?? "") + String((e as { cause?: Error })?.cause?.message ?? ""));

// Event-driven notifications (compute done, shipment status, invites, plan/status changes).
export async function addNotification(input: Omit<Notification, "id" | "createdAt" | "read">): Promise<Notification> {
  // ids are max+1, so two bells written at the same moment can pick the same id: on a unique violation, wait a random
  // moment, read the max again and retry (up to 8 times)
  for (let attempt = 0; ; attempt++) {
    const ids = await db.select({ id: notifications.id }).from(notifications);
    const maxN = ids.reduce((mx, r) => Math.max(mx, trailingNum(r.id)), 0);
    const row = { ...input, id: nextNotificationId(maxN), createdAt: new Date().toISOString(), read: false };
    try {
      const [inserted] = await db.insert(notifications).values(row).returning();
      return clean<Notification>(inserted);
    } catch (e) {
      if (attempt >= 7 || !isUniqueViolation(e)) throw e;
      await new Promise((r) => setTimeout(r, 15 + Math.random() * 60 * (attempt + 1)));
    }
  }
}

export async function markNotificationsRead(supplierId: string): Promise<void> {
  await db.update(notifications).set({ read: true }).where(and(eq(notifications.supplierId, supplierId), isNull(notifications.audience)));
}
export async function markOrgNotificationsRead(orgCode: string, scope?: OrgBellScope): Promise<void> {
  await db.update(notifications).set({ read: true }).where(orgScope(orgCode, scope));
}
export async function markKynNotificationsRead(): Promise<void> {
  await db.update(notifications).set({ read: true }).where(eq(notifications.audience, "kyn"));
}
/** A bell row for a carrier company. */
export const addOrgNotification = (orgCode: string, n: { title: string; body: string; kind: Notification["kind"]; branchId?: string | null }) => addNotification({ ...n, branchId: n.branchId ?? undefined, orgCode, audience: "org" });
/** A bell row for KYN. */
export const addKynNotification = (n: { title: string; body: string; kind: Notification["kind"] }) => addNotification({ ...n, audience: "kyn" });

// Account self-deletion (PDPA). Removes the login + its team rows; the farm profile is
// anonymised (contact details wiped, suspended) only when no other login remains, and batches
// are kept as non-personal operational history.
export async function deleteUserAccount(userId: string): Promise<void> {
  const [u] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!u) return;
  // A root with linked role rows hands the account to the oldest linked row first: it takes the credentials, becomes the
  // root, and the other rows point at it, so the remaining roles can still sign in.
  if (!u.accountId) {
    const linked = await db.select().from(users).where(eq(users.accountId, u.id)).orderBy(users.createdAt, users.id);
    if (linked.length) {
      const [heir, ...rest] = linked;
      await db.update(users).set({ passwordHash: u.passwordHash, salt: u.salt, accountId: null }).where(eq(users.id, heir.id));
      if (rest.length) await db.update(users).set({ accountId: heir.id }).where(inArray(users.id, rest.map((r) => r.id)));
    }
  }
  await db.delete(users).where(eq(users.id, userId));
  // members / otp are keyed by email: only when no row of the account is left
  const left = await db.select({ id: users.id }).from(users).where(sql`lower(${users.email}) = ${u.email.toLowerCase()}`).limit(1);
  if (!left.length) {
    await db.delete(members).where(sql`lower(${members.email}) = ${u.email.toLowerCase()}`);
    await db.delete(otp).where(sql`lower(${otp.email}) = ${u.email.toLowerCase()}`);
  }
  if (u.supplierId) {
    const rest = await db.select({ id: users.id }).from(users).where(eq(users.supplierId, u.supplierId));
    if (rest.length === 0) {
      await db.delete(certFiles).where(eq(certFiles.supplierId, u.supplierId)); // personal documents go with the farm
      await db.delete(media).where(eq(media.supplierId, u.supplierId));
      await db.delete(packPhotos).where(eq(packPhotos.supplierId, u.supplierId));
      await db.update(suppliers).set({ photoUrl: null, productPhotos: null }).where(eq(suppliers.id, u.supplierId));
      await db.update(suppliers).set({
        contactName: null, phone: null, lineId: null, contact: "–", gpsLat: 0, gpsLng: 0, status: "suspended",
      }).where(eq(suppliers.id, u.supplierId));
    }
  }
}

// --- Team members + invites (จัดการระบบ) ----------------------------------

export async function getMembers(supplierId?: string): Promise<Member[]> {
  const rows = await db
    .select()
    .from(members)
    .where(supplierId ? eq(members.supplierId, supplierId) : undefined);
  return rows.map((r) => clean<Member>(r));
}

export async function addMember(input: Omit<Member, "id" | "createdAt">): Promise<Member> {
  const ids = await db.select({ id: members.id }).from(members);
  const maxN = ids.reduce((mx, r) => Math.max(mx, trailingNum(r.id)), 0);
  const row = { ...input, id: nextMemberId(maxN), createdAt: new Date().toISOString() };
  const [inserted] = await db.insert(members).values(row).returning();
  return clean<Member>(inserted);
}

export async function updateMember(
  id: string,
  patch: Partial<Pick<Member, "role" | "name" | "email">>,
): Promise<Member | null> {
  const [updated] = await db.update(members).set(patch).where(eq(members.id, id)).returning();
  return updated ? clean<Member>(updated) : null;
}

export async function removeMember(id: string): Promise<boolean> {
  const deleted = await db.delete(members).where(eq(members.id, id)).returning({ id: members.id });
  return deleted.length > 0;
}

export async function getInvites(supplierId?: string): Promise<Invite[]> {
  const rows = await db
    .select()
    .from(invites)
    .where(supplierId ? eq(invites.supplierId, supplierId) : undefined);
  return rows.map((r) => clean<Invite>(r));
}

export async function addInvite(supplierId: string, email: string, role: MemberRole): Promise<Invite> {
  const ids = await db.select({ id: invites.id }).from(invites);
  const maxN = ids.reduce((mx, r) => Math.max(mx, trailingNum(r.id)), 0);
  const row = {
    id: nextInviteId(maxN),
    supplierId,
    email,
    role,
    invitedAt: new Date().toISOString(),
    status: "pending" as const,
    token: randomBytes(24).toString("base64url"),
  };
  const [inserted] = await db.insert(invites).values(row).returning();
  return clean<Invite>(inserted);
}

export async function getInviteByToken(token: string): Promise<Invite | null> {
  if (!token) return null;
  const [row] = await db.select().from(invites).where(eq(invites.token, token)).limit(1);
  return row ? clean<Invite>(row) : null;
}

export async function updateInvite(id: string, status: Invite["status"]): Promise<Invite | null> {
  const [updated] = await db.update(invites).set({ status }).where(eq(invites.id, id)).returning();
  return updated ? clean<Invite>(updated) : null;
}

// --- Farm monthly resource inputs (KYN Dynamic_Flower_EF) -----------------

export async function getFarmMonthlyInputs(supplierId: string): Promise<FarmMonthlyInput[]> {
  const rows = await db
    .select()
    .from(farmMonthlyInputs)
    .where(eq(farmMonthlyInputs.supplierId, supplierId))
    .orderBy(desc(farmMonthlyInputs.reportingMonth));
  return rows.map((r) => clean<FarmMonthlyInput>(r));
}

/** The farm's most recent monthly record — what Dynamic_Flower_EF is derived from. */
export async function getLatestFarmMonthly(supplierId: string): Promise<FarmMonthlyInput | null> {
  const rows = await getFarmMonthlyInputs(supplierId);
  return rows[0] ?? null;
}

/** One record per farm per month — re-submitting a month overwrites it. */
export async function upsertFarmMonthly(
  supplierId: string,
  reportingMonth: string,
  values: Partial<Omit<FarmMonthlyInput, "id" | "supplierId" | "reportingMonth" | "createdAt">>,
): Promise<FarmMonthlyInput> {
  const existing = await db
    .select()
    .from(farmMonthlyInputs)
    .where(and(eq(farmMonthlyInputs.supplierId, supplierId), eq(farmMonthlyInputs.reportingMonth, reportingMonth)))
    .limit(1);

  if (existing[0]) {
    const [updated] = await db
      .update(farmMonthlyInputs)
      .set(values)
      .where(eq(farmMonthlyInputs.id, existing[0].id))
      .returning();
    return clean<FarmMonthlyInput>(updated);
  }

  const ids = await db.select({ id: farmMonthlyInputs.id }).from(farmMonthlyInputs);
  const maxN = ids.reduce((mx, r) => Math.max(mx, trailingNum(r.id)), 0);
  const [inserted] = await db
    .insert(farmMonthlyInputs)
    .values({
      ...values,
      id: `FMI-${String(maxN + 1).padStart(4, "0")}`,
      supplierId,
      reportingMonth,
      createdAt: new Date().toISOString(),
    })
    .returning();
  return clean<FarmMonthlyInput>(inserted);
}

// --- OTP (password reset) — email stubbed; code surfaced in the API for the demo. --------

export async function setOtp(email: string, code: string, ttlMs = 10 * 60 * 1000): Promise<void> {
  await db
    .insert(otp)
    .values({ email, code, expiresAt: Date.now() + ttlMs })
    .onConflictDoUpdate({ target: otp.email, set: { code, expiresAt: Date.now() + ttlMs } });
}

export async function checkOtp(email: string, code: string): Promise<boolean> {
  const r = await db
    .select()
    .from(otp)
    .where(sql`lower(${otp.email}) = ${email.toLowerCase()} and ${otp.code} = ${code} and ${otp.expiresAt} > ${Date.now()}`)
    .limit(1);
  return r.length > 0;
}

export async function clearOtp(email: string): Promise<void> {
  await db.delete(otp).where(sql`lower(${otp.email}) = ${email.toLowerCase()}`);
}

// --- Print logs (Thai Post → KYN Shipment/QR log) -------------------------

export async function getPrints(): Promise<PrintLog[]> {
  const [rows, farms] = await Promise.all([db.select().from(prints), db.select({ id: suppliers.id, code: suppliers.code }).from(suppliers)]);
  const code = new Map(farms.map((f) => [f.id, f.code ?? f.id]));
  return rows.map((r) => ({ ...clean<PrintLog>(r), supplierCode: code.get(r.supplierId) ?? r.supplierId }));
}

export async function addPrint(
  input: Omit<PrintLog, "id" | "printedAt"> & { printedAt?: string },
): Promise<PrintLog> {
  const ids = await db.select({ id: prints.id }).from(prints);
  const maxN = ids.reduce((mx, r) => Math.max(mx, trailingNum(r.id)), 0);
  const row = {
    ...input,
    id: nextPrintId(maxN),
    printedAt: input.printedAt ?? new Date().toISOString(),
  };
  const [inserted] = await db.insert(prints).values(row).returning();
  return clean<PrintLog>(inserted);
}

export async function updatePrint(
  id: string,
  patch: Partial<Omit<PrintLog, "id">>,
): Promise<PrintLog | null> {
  const [updated] = await db.update(prints).set(patch).where(eq(prints.id, id)).returning();
  return updated ? clean<PrintLog>(updated) : null;
}
