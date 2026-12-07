// Lot-number stamp (Ploy doc 5 Dec 2026, row 7): after a lot is saved its pack and harvest photos get a band with the lot
// code and server time; a label photo is stamped when it is added, a receipt photo when it is attached on receive.
// Once only, src_hash untouched, a broken font or image never fails the save. Throwaway @klora-qa.test accounts; self-cleaning.
//   npx tsx --env-file=.env.local --tsconfig tsconfig.json scripts/qa/lot-stamp-flow.ts   (dev server on :3123)
import { neon } from "@neondatabase/serverless";
import sharp from "sharp";
import { createHash } from "crypto";
import { qaCarrier, cleanupQaCarriers } from "./qa-carrier";
import { todayBangkok } from "../../src/lib/evidence";
import { stampLotPhotos } from "../../src/lib/stamp";
import { getPackPhotos } from "../../src/lib/store";

const BASE = process.env.QA_BASE ?? "http://localhost:3123"; const TS = Date.now().toString(36);
let fails = 0; const log = (n: string, ok: boolean, note = "") => { if (!ok) fails++; console.log(`${ok ? "PASS" : "FAIL"}  ${n}${note ? "  - " + note : ""}`); };
const api = async (path: string, method: string, body?: unknown, cookie?: string) => {
  const r = await fetch(BASE + path, { method, redirect: "manual", headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: `klora_session=${cookie}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text(); let json: any = {}; try { json = JSON.parse(text); } catch { /* html */ }
  return { status: r.status, json, text };
};
const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const W = 1280, H = 960;
const band = Math.max(28, Math.round(W * 0.045));
const wait = async (f: () => Promise<boolean>, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await f()) return true; await new Promise((r) => setTimeout(r, 250)); } return false; };

(async () => {
  const sql = neon(process.env.DATABASE_URL!);
  const farmIds: string[] = []; const lots: string[] = []; const EMAIL = `qa-st-f-${TS}@klora-qa.test`;
  const pic = (seed: number) => sharp({ create: { width: W, height: H, channels: 3, background: { r: 60 + seed * 30, g: 120, b: 70 } } }).composite([{ input: Buffer.from(`<svg width="${W}" height="${H}"><rect x="${100 + seed * 40}" y="100" width="500" height="400" fill="#e0a030"/></svg>`) }]).jpeg({ quality: 82 }).toBuffer();
  const up = async (cookie: string, path: string, fields: Record<string, string>, buf: Buffer) => {
    const fd = new FormData(); fd.append("file", new Blob([buf], { type: "image/jpeg" }), "p.jpg");
    for (const [k, v] of Object.entries(fields)) fd.append(k, v);
    const r = await fetch(BASE + path, { method: "POST", headers: { Cookie: `klora_session=${cookie}` }, body: fd });
    return { status: r.status, json: (await r.json().catch(() => ({}))) as any };
  };
  const row = async (id: string) => (await sql`SELECT id, batch_id, stage, data, size, mime, stamped_lot, src_hash, taken_at FROM pack_photos WHERE id = ${id}`)[0];
  const heightOf = async (id: string) => (await sharp(Buffer.from((await row(id)).data, "base64")).metadata()).height ?? 0;
  const taken = () => new Date(Date.now() - 60_000).toISOString();
  try {
    await sql`DELETE FROM rate_limits WHERE key LIKE 'register:ip:%' AND (key LIKE '%:::1' OR key LIKE '%127.0.0.1' OR key LIKE '%unknown')`;
    const C = await qaCarrier(sql, "st", TS, { providerType: "sorting_center" });
    const link = await api("/api/carrier-links", "POST", { carrierKey: "sorting_center" }, C.cookie);
    const rr = await fetch(BASE + "/api/auth/register", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ farmName: `QA Stamp ${TS}`, address: "อ.แม่ริม จ.เชียงใหม่", gps: "18.91, 98.94", contactName: "QA", flowerType: "มะม่วง", email: EMAIL, username: `qa_st_f_${TS}`, password: "QaPassw0rd!", confirmPassword: "QaPassw0rd!", carrierLink: link.json.token }) });
    const rj = await rr.json().catch(() => ({}));
    const F = { id: rj.supplier?.id as string, cookie: /klora_session=([^;]+)/.exec(rr.headers.get("set-cookie") ?? "")?.[1] ?? "" };
    if (!F.id) throw new Error("farm sign-up failed");
    farmIds.push(F.id);
    const ROUND = { productCategory: "fruit", productType: "มะม่วง", unit: "kg", quantity: 40, distanceKm: 300, destination: "กรุงเทพฯ", shippedWeightKg: 45, packagingItems: [] as unknown[], cutDate: todayBangkok() };
    const HASH = sha(`orig-${TS}`);

    // ---- create: pack + harvest photos get stamped after the save --------------------------------------------------------------
    const b1 = await pic(1), b2 = await pic(2), b3 = await pic(3);
    const pk = await up(F.cookie, "/api/pack-photos", { stage: "pack", takenAt: taken(), takenSrc: "exif", srcHash: HASH }, b1);
    const hv = await up(F.cookie, "/api/pack-photos", { stage: "harvest", takenAt: taken(), takenSrc: "exif", srcHash: sha(`h-${TS}`) }, b2);
    const before = await row(pk.json.id);
    log("before the save the photo is unstamped (no lot yet)", before.stamped_lot === null && (await heightOf(pk.json.id)) === H);
    const t0 = Date.now();
    const mk = await api("/api/batches", "POST", { ...ROUND, packPhotoIds: [pk.json.id], harvestPhotoIds: [hv.json.id] }, F.cookie);
    const saveMs = Date.now() - t0; const L1 = mk.json.id as string; lots.push(L1);
    log("lot saved (200/201)", mk.status === 201 || mk.status === 200, `${mk.status} in ${saveMs} ms`);
    const t1 = Date.now();
    const done = await wait(async () => (await row(pk.json.id)).stamped_lot === L1 && (await row(hv.json.id)).stamped_lot === L1);
    log("pack and harvest photos stamped with the lot code", done, `stamped ${Date.now() - t1} ms after the save returned`);
    const a1 = await row(pk.json.id), a2 = await row(hv.json.id);
    log("image bytes changed, height grew by exactly the band, width kept", a1.data !== before.data && (await heightOf(pk.json.id)) === H + band && (await sharp(Buffer.from(a1.data, "base64")).metadata()).width === W, `${await heightOf(pk.json.id)} vs ${H + band}`);
    log("size column follows the new bytes, still image/jpeg", a1.size === Buffer.from(a1.data, "base64").length && a1.mime === "image/jpeg");
    log("src_hash (the original's hash) and taken_at are untouched", a1.src_hash === HASH && a1.taken_at === before.taken_at && a2.src_hash === sha(`h-${TS}`));
    // the band: bottom rows are dark, with white text pixels; the picture above is still there
    const raw = await sharp(Buffer.from(a1.data, "base64")).raw().toBuffer({ resolveWithObject: true });
    const bandPx = (x: number, y: number) => raw.data[(y * raw.info.width + x) * raw.info.channels];
    let white = 0; for (let y = H + 4; y < H + band - 4; y++) for (let x = 0; x < 400; x++) if (bandPx(x, y) > 200) white++;
    log("the band holds white text on black; the photo above is intact", white > 150 && bandPx(5, H + 1) < 30 && bandPx(20, 20) > 40, `white px ${white}`);

    // ---- once only: a second save does not stamp again ------------------------------------------------------------------------
    const sums = async () => `${sha((await row(pk.json.id)).data)}|${sha((await row(hv.json.id)).data)}`;
    const s0 = await sums();
    const ed = await api(`/api/batches/${L1}`, "PUT", { ...ROUND, packPhotoIds: [pk.json.id], harvestPhotoIds: [hv.json.id] }, F.cookie);
    await new Promise((r) => setTimeout(r, 2500));
    log("an edit with the same photos leaves the bytes alone (never stamped twice)", ed.status === 200 && (await sums()) === s0 && (await heightOf(pk.json.id)) === H + band, String(ed.status));
    // a photo added in an edit is stamped, the old one is not touched
    const add = await up(F.cookie, "/api/pack-photos", { stage: "pack", takenAt: taken(), takenSrc: "exif", srcHash: sha(`n-${TS}`) }, b3);
    const ed2 = await api(`/api/batches/${L1}`, "PUT", { ...ROUND, packPhotoIds: [pk.json.id, add.json.id], harvestPhotoIds: [hv.json.id] }, F.cookie);
    log("a photo added in an edit is stamped, the earlier ones stay as they were", ed2.status === 200 && (await wait(async () => (await row(add.json.id)).stamped_lot === L1)) && (await sums()) === s0 && (await heightOf(add.json.id)) === H + band);
    // a manual second call also does nothing
    log("running the stamp again changes nothing", (await stampLotPhotos(L1)) === 0 && (await sums()) === s0);

    // ---- badges and the photo still open ------------------------------------------------------------------------------------------
    const fileRes = await fetch(`${BASE}/api/pack-photos/${pk.json.id}`);
    log("the stamped photo still opens from its URL (image/jpeg, bigger than before)", fileRes.status === 200 && fileRes.headers.get("content-type") === "image/jpeg" && (await sharp(Buffer.from(await fileRes.arrayBuffer())).metadata()).height === H + band, String(fileRes.status));
    const trace = (await api(`/trace/${L1}`, "GET")).text.replace(/<!-- -->/g, "");
    log("QR page: stamped pack photo shown with ยืนยันเวลา, no label or receipt photos", trace.includes(`/api/pack-photos/${pk.json.id}`) && trace.includes("ยืนยันเวลา"));
    // reuse badge survives: the same original file on another lot
    const pk2 = await up(F.cookie, "/api/pack-photos", { stage: "pack", takenAt: taken(), takenSrc: "exif", srcHash: HASH }, b1);
    const mk2 = await api("/api/batches", "POST", { ...ROUND, packPhotoIds: [pk2.json.id] }, F.cookie); const L2 = mk2.json.id as string; lots.push(L2);
    await wait(async () => (await row(pk2.json.id)).stamped_lot === L2);
    const meta = (await getPackPhotos(L2)).find((p) => p.id === pk2.json.id);
    log("รูปซ้ำ still works after stamping (src_hash is the original's)", !!meta?.reused && meta.verified === false && (await row(pk2.json.id)).src_hash === HASH && (await getPackPhotos(L1)).find((p) => p.id === pk.json.id)?.verified === true && (await getPackPhotos(L1)).find((p) => p.id === pk.json.id)?.reused === false);

    // ---- label photo after printing; receipt photo when attached ----------------------------------------------------------------
    await api("/api/prints", "POST", { supplierId: F.id, batchId: L1 }, C.cookie);
    const lb = await up(F.cookie, "/api/lot-photos", { stage: "label", batchId: L1, takenAt: taken(), takenSrc: "exif" }, b2);
    const lbB = await row(lb.json.id);
    log("label photo: added -> 201, then stamped with the lot code", lb.status === 201 && (await wait(async () => (await row(lb.json.id)).stamped_lot === L1)) && (await heightOf(lb.json.id)) === H + band , `${lb.status}, read right after upload: ${lbB.stamped_lot ? "already stamped (server beat the read)" : "unstamped"}`);
    const rc = await up(C.cookie, "/api/lot-photos", { stage: "receipt", batchId: L1, takenAt: taken(), takenSrc: "exif" }, b1);
    await new Promise((r) => setTimeout(r, 1500));
    const rcPre = await row(rc.json.id);
    log("receipt photo: not stamped while unattached (it has no lot yet)", rc.status === 201 && rcPre.batch_id === null && rcPre.stamped_lot === null);
    const recv = await api(`/api/batches/${L1}`, "PATCH", { action: "receive", condition: "damaged", note: "กล่องบุบ", trackingNo: `TH${TS.toUpperCase()}ST1`, photoIds: [rc.json.id] }, C.cookie);
    log("receipt photo: attached on receive, then stamped", recv.status === 200 && (await wait(async () => (await row(rc.json.id)).stamped_lot === L1)) && (await heightOf(rc.json.id)) === H + band, String(recv.status));
    log("label and receipt photos stay off the QR page", !(await api(`/trace/${L1}`, "GET")).text.includes(`/api/pack-photos/${lb.json.id}`) && !(await api(`/trace/${L1}`, "GET")).text.includes(`/api/pack-photos/${rc.json.id}`));

    // ---- failures never break a save ---------------------------------------------------------------------------------------------------
    const bad = await up(F.cookie, "/api/pack-photos", { stage: "pack", takenAt: taken(), takenSrc: "exif" }, Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(80, 9)]));
    const mk3 = await api("/api/batches", "POST", { ...ROUND, packPhotoIds: [bad.json.id] }, F.cookie); const L3 = mk3.json.id as string; lots.push(L3);
    await new Promise((r) => setTimeout(r, 2500));
    const badRow = await row(bad.json.id);
    log("a photo sharp cannot read: the save still works, the photo is kept unstamped", (mk3.status === 201 || mk3.status === 200) && badRow?.batch_id === L3 && badRow.stamped_lot === null, String(mk3.status));
    // broken font path (called in-process, since the server's font is fixed): nothing thrown, nothing changed; then the real font works
    const good = await pic(4);
    const ins = `PP-QA${TS.toUpperCase()}`.slice(0, 16);
    await sql`INSERT INTO pack_photos (id, supplier_id, batch_id, mime, size, data, taken_at, taken_src, uploaded_at, created_by, stage) VALUES (${ins}, ${F.id}, ${L3}, 'image/jpeg', ${good.length}, ${good.toString("base64")}, ${taken()}, 'exif', ${new Date().toISOString()}, ${F.id}, 'harvest')`;
    let threw = false; let n = -1;
    try { n = await stampLotPhotos(L3, { fontfile: "D:/nowhere/missing-font.ttf" }); } catch { threw = true; }
    const r1 = await row(ins);
    log("a missing font file: nothing thrown, 0 stamped, the photo is untouched", !threw && n === 0 && r1.stamped_lot === null && r1.data === good.toString("base64"));
    const n2 = await stampLotPhotos(L3);
    log("with the real font the same photo then stamps", n2 === 1 && (await heightOf(ins)) === H + band && (await row(bad.json.id)).stamped_lot === null);
    // the server's own stamp time is Bangkok time (+07)
    const tline = await import("../../src/lib/stamp").then((m) => m.stampLine("LOT-2612-0015", new Date("2026-12-07T15:19:00Z")));
    log("stamp line is ASCII: LOT | YYYY-MM-DD HH:mm +07 in Bangkok time", tline === "LOT-2612-0015 | 2026-12-07 22:19 +07" && /^[\x20-\x7e]+$/.test(tline), tline);
  } catch (e) {
    log("run", false, String((e as Error).stack ?? e).slice(0, 500));
  } finally {
    if (farmIds.length) {
      await sql`DELETE FROM batch_events WHERE batch_id IN (SELECT id FROM batches WHERE supplier_id = ANY(${farmIds}))`;
      await sql`DELETE FROM pack_photos WHERE supplier_id = ANY(${farmIds})`;
      await sql`DELETE FROM notifications WHERE supplier_id = ANY(${farmIds})`;
      await sql`DELETE FROM prints WHERE supplier_id = ANY(${farmIds})`;
      await sql`DELETE FROM custom_entries WHERE supplier_id = ANY(${farmIds})`;
      await sql`DELETE FROM batches WHERE supplier_id = ANY(${farmIds})`;
      await sql`DELETE FROM suppliers WHERE id = ANY(${farmIds})`;
    }
    await sql`DELETE FROM users WHERE email = ${EMAIL}`;
    await cleanupQaCarriers(sql);
  }
  console.log(fails ? `${fails} failed` : "all passed");
  process.exit(fails ? 1 : 0);
})();
