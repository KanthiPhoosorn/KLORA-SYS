// Chunk A (Ploy doc 5 Dec 2026): the carrier's receipt photo and the box-with-label photo.
// Receipt photo required when damaged, attached on receive, scope checks (other carrier 403, farm cannot upload a
// receipt), label photo by the farm and by the carrier, neither stage on the public pages.
// Throwaway *@klora-qa.test accounts + two QA carriers; everything it creates is removed in finally.
//   npx tsx --env-file=.env.local --tsconfig tsconfig.json scripts/qa/lot-photos-flow.ts   (dev server on :3123)
import { neon } from "@neondatabase/serverless";
import { qaCarrier, cleanupQaCarriers } from "./qa-carrier";
import { todayBangkok } from "../../src/lib/evidence";

const BASE = "http://localhost:3123"; const TS = Date.now().toString(36);
let fails = 0; const log = (n: string, ok: boolean, note = "") => { if (!ok) fails++; console.log(`${ok ? "PASS" : "FAIL"}  ${n}${note ? "  - " + note : ""}`); };
const api = async (path: string, method: string, body?: unknown, cookie?: string) => {
  const r = await fetch(BASE + path, { method, redirect: "manual", headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: `klora_session=${cookie}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json: any = {}; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, json, text };
};
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(80, 9)]);
const fileGet = async (id: string, cookie?: string) => (await fetch(`${BASE}/api/pack-photos/${id}`, { headers: cookie ? { Cookie: `klora_session=${cookie}` } : {} })).status;

(async () => {
  const sql = neon(process.env.DATABASE_URL!);
  const EMAIL = `qa-lp-f-${TS}@klora-qa.test`; const farmIds: string[] = []; const lots: string[] = []; const userIds: string[] = [];
  const up = async (cookie: string | undefined, stage: string, batchId: string, endpoint = "/api/lot-photos") => {
    const fd = new FormData(); fd.append("file", new Blob([JPG], { type: "image/jpeg" }), "p.jpg");
    fd.append("takenAt", new Date(Date.now() - 5 * 60_000).toISOString()); fd.append("takenSrc", "exif"); fd.append("stage", stage); fd.append("batchId", batchId);
    const r = await fetch(BASE + endpoint, { method: "POST", headers: cookie ? { Cookie: `klora_session=${cookie}` } : {}, body: fd });
    return { status: r.status, json: await r.json().catch(() => ({})) as any };
  };
  try {
    const today = todayBangkok();
    // ---- accounts: carrier C (with a sign-up link), a farm bound to it, and a second carrier C2 --------------------------
    const C = await qaCarrier(sql, "lp", TS, { providerType: "sorting_center" }); userIds.push(C.userId);
    const C2 = await qaCarrier(sql, "lq", TS, { providerType: "sorting_center" }); userIds.push(C2.userId);
    const link = await api("/api/carrier-links", "POST", { carrierKey: "sorting_center" }, C.cookie);
    const rr = await fetch(BASE + "/api/auth/register", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ farmName: `QA LotPhotos ${TS}`, address: "อ.แม่ริม จ.เชียงใหม่", gps: "18.91, 98.94", contactName: "QA", flowerType: "มะม่วง", email: EMAIL, username: `qa_lp_f_${TS}`, password: "QaPassw0rd!", confirmPassword: "QaPassw0rd!", carrierLink: link.json.token }) });
    const rj = await rr.json().catch(() => ({}));
    const F = { id: rj.supplier?.id as string, cookie: /klora_session=([^;]+)/.exec(rr.headers.get("set-cookie") ?? "")?.[1] ?? "" };
    if (!F.id || !F.cookie) throw new Error(`farm sign-up failed: ${rr.status} ${JSON.stringify(rj).slice(0, 120)}`);
    farmIds.push(F.id);

    const ROUND = { productCategory: "fruit", productType: "มะม่วง", unit: "kg", quantity: 40, distanceKm: 300, destination: "กรุงเทพฯ", shippedWeightKg: 45, packagingItems: [] as unknown[], cutDate: today };
    // a pack photo on the first lot, to show the public page still shows pack photos
    const packUp = await up(F.cookie, "pack", "", "/api/pack-photos");
    const mk = (over: Record<string, unknown> = {}) => api("/api/batches", "POST", { ...ROUND, ...over }, F.cookie);
    const L1 = (await mk({ packPhotoIds: [packUp.json.id] })).json.id as string; lots.push(L1);
    const L2 = (await mk()).json.id as string; lots.push(L2);
    log("two lots created, pack photo attached to the first", !!L1 && !!L2 && (await sql`SELECT 1 FROM pack_photos WHERE id = ${packUp.json.id} AND batch_id = ${L1} AND stage = 'pack'`).length === 1);

    // ---- before the QR is printed ----------------------------------------------------------------------------------------
    const e1 = await up(C.cookie, "receipt", L1);
    log("receipt photo before printing -> 409", e1.status === 409 && e1.json.error === "ต้องพิมพ์ฉลาก QR ก่อนรับของ", `${e1.status} ${e1.json.error}`);
    const e2 = await up(F.cookie, "label", L1);
    log("label photo before printing -> 409", e2.status === 409, `${e2.status} ${e2.json.error}`);
    const pr = await api("/api/prints", "POST", { supplierId: F.id, batchId: L1 }, C.cookie);
    const pr2 = await api("/api/prints", "POST", { supplierId: F.id, batchId: L2 }, C.cookie);
    log("carrier prints both labels", pr.status === 201 && pr2.status === 201, `${pr.status} ${pr2.status}`);

    // ---- who may upload what -------------------------------------------------------------------------------------------
    log("farm cannot upload a receipt photo -> 403", (await up(F.cookie, "receipt", L1)).status === 403);
    log("anonymous cannot upload -> 401", (await up(undefined, "label", L1)).status === 401);
    log("another carrier cannot upload a receipt photo -> 403", (await up(C2.cookie, "receipt", L1)).status === 403);
    log("another carrier cannot upload a label photo -> 403", (await up(C2.cookie, "label", L1)).status === 403);
    log("bad stage -> 400", (await up(F.cookie, "pack", L1)).status === 400);
    log("unknown lot -> 404", (await up(F.cookie, "label", "LOT-9911-0001")).status === 404);

    // ---- label photos: by the farm, by the carrier, max 3 -------------------------------------------------------------------
    const lb1 = await up(F.cookie, "label", L1); const lb2 = await up(F.cookie, "label", L1); const lb3 = await up(C.cookie, "label", L1);
    log("label photos by the farm and by the carrier -> 201", lb1.status === 201 && lb2.status === 201 && lb3.status === 201 && lb1.json.stage === "label" && lb3.json.stage === "label", `${lb1.status} ${lb2.status} ${lb3.status}`);
    const lbRows = await sql`SELECT supplier_id, batch_id, stage, created_by FROM pack_photos WHERE stage = 'label' AND batch_id = ${L1}`;
    log("they sit on the lot, under the lot's farm, with the uploader recorded", lbRows.length === 3 && lbRows.every((r) => r.supplier_id === F.id) && lbRows.filter((r) => r.created_by === C.userId).length === 1);
    const lb4 = await up(F.cookie, "label", L1);
    log("a fourth label photo -> 400", lb4.status === 400, `${lb4.status} ${lb4.json.error}`);
    log("the third-party label photo is not marked reused / verified-only-by-hash (own stage)", lb1.json.reused === false);
    log("label photo file: farm 200, carrier 200, anonymous 404, other carrier 404",
      (await fileGet(lb1.json.id, F.cookie)) === 200 && (await fileGet(lb1.json.id, C.cookie)) === 200 && (await fileGet(lb1.json.id)) === 404 && (await fileGet(lb1.json.id, C2.cookie)) === 404);
    log("label photo file is not cached publicly", (await fetch(`${BASE}/api/pack-photos/${lb1.json.id}`, { headers: { Cookie: `klora_session=${F.cookie}` } })).headers.get("cache-control")?.includes("public") === false);

    // ---- receipt photos + receive --------------------------------------------------------------------------------------------
    const NOTE = `กล่องบุบ ${TS}`; const TRACK = `TH${Date.now().toString().slice(-9)}`;
    const rcv = (lot: string, cookie: string, over: Record<string, unknown> = {}) => api(`/api/batches/${lot}`, "PATCH", { action: "receive", condition: "damaged", note: NOTE, trackingNo: TRACK, ...over }, cookie);
    const noPhoto = await rcv(L1, C.cookie);
    log("damaged without a photo -> 400 กรุณาถ่ายรูปกล่องที่เสียหาย", noPhoto.status === 400 && noPhoto.json.error === "กรุณาถ่ายรูปกล่องที่เสียหาย", `${noPhoto.status} ${noPhoto.json.error}`);
    log("damaged with someone else's photo id (a label photo) -> 400", (await rcv(L1, C.cookie, { photoIds: [lb1.json.id] })).status === 400);
    log("damaged with an invented id -> 400", (await rcv(L1, C.cookie, { photoIds: ["PP-AAAAAAAAAAAA"] })).status === 400);
    log("nothing was received by those refusals", (await sql`SELECT received_at FROM batches WHERE id = ${L1}`)[0].received_at === null);
    const r1 = await up(C.cookie, "receipt", L1);
    log("receipt photo -> 201, stage receipt, not attached yet", r1.status === 201 && r1.json.stage === "receipt" && (await sql`SELECT batch_id, supplier_id FROM pack_photos WHERE id = ${r1.json.id}`).every((r) => r.batch_id === null && r.supplier_id === F.id));
    log("unattached receipt photo: the carrier sees it, the farm and anonymous do not", (await fileGet(r1.json.id, C.cookie)) === 200 && (await fileGet(r1.json.id, F.cookie)) === 404 && (await fileGet(r1.json.id)) === 404 && (await fileGet(r1.json.id, C2.cookie)) === 404);
    const rExtra = await up(C.cookie, "receipt", L1);
    const delOther = await api(`/api/lot-photos/${rExtra.json.id}`, "DELETE", undefined, C2.cookie);
    const delOwn = await api(`/api/lot-photos/${rExtra.json.id}`, "DELETE", undefined, C.cookie);
    log("only who took an unattached receipt photo can remove it", delOther.status === 404 && delOwn.status === 200 && (await sql`SELECT 1 FROM pack_photos WHERE id = ${rExtra.json.id}`).length === 0, `${delOther.status} ${delOwn.status}`);
    const other = await rcv(L1, C2.cookie, { photoIds: [r1.json.id] });
    log("another carrier cannot receive the lot -> 403", other.status === 403, String(other.status));
    const ok1 = await rcv(L1, C.cookie, { photoIds: [r1.json.id] });
    log("damaged + photo -> 200 received", ok1.status === 200 && ok1.json.receivedCondition === "damaged", `${ok1.status} ${ok1.json.error ?? ""}`);
    const att = await sql`SELECT batch_id, stage FROM pack_photos WHERE id = ${r1.json.id}`;
    log("the receipt photo is now on the lot", att[0]?.batch_id === L1 && att[0]?.stage === "receipt");
    const ev = await sql`SELECT detail FROM batch_events WHERE batch_id = ${L1} AND action = 'receive'`;
    log("the receive event lists the photo id", ev.length === 1 && ((ev[0].detail as { photoIds?: string[] }).photoIds ?? []).includes(r1.json.id));
    log("receipt photo file: carrier 200, farm 200 (its own lot), anonymous 404, other carrier 404", (await fileGet(r1.json.id, C.cookie)) === 200 && (await fileGet(r1.json.id, F.cookie)) === 200 && (await fileGet(r1.json.id)) === 404 && (await fileGet(r1.json.id, C2.cookie)) === 404);
    log("a receipt photo after the lot was received -> 409", (await up(C.cookie, "receipt", L1)).status === 409);
    const okLot = await rcv(L2, C.cookie, { condition: "ok", note: "", trackingNo: undefined });
    log("normal condition needs no photo -> 200", okLot.status === 200 && okLot.json.receivedCondition === "ok", `${okLot.status} ${okLot.json.error ?? ""}`);
    log("label photo removal: other carrier 404, farm 200", (await api(`/api/lot-photos/${lb2.json.id}`, "DELETE", undefined, C2.cookie)).status === 404 && (await api(`/api/lot-photos/${lb2.json.id}`, "DELETE", undefined, F.cookie)).status === 200);
    log("an attached receipt photo cannot be removed", (await api(`/api/lot-photos/${r1.json.id}`, "DELETE", undefined, C.cookie)).status === 404);

    // ---- the public surfaces carry none of it -------------------------------------------------------------------------------
    const ids = [lb1.json.id, lb3.json.id, r1.json.id];
    const pub = await api(`/api/trace/${L1}`, "GET");
    const page = (await (await fetch(`${BASE}/t/${L1}`)).text()).replace(/<!-- -->/g, "");
    const trace = (await (await fetch(`${BASE}/trace/${L1}`, { redirect: "follow" })).text()).replace(/<!-- -->/g, "");
    const bad = [...ids, TRACK, NOTE, C.userId];
    log("GET /api/trace: no label or receipt photo, tracking, note", !bad.some((b) => pub.text.includes(b)), bad.filter((b) => pub.text.includes(b)).join(","));
    log("/t page: same", !bad.some((b) => page.includes(b)), bad.filter((b) => page.includes(b)).join(","));
    log("/trace page: same", !bad.some((b) => trace.includes(b)), bad.filter((b) => trace.includes(b)).join(","));
    log("the QR page still shows the pack photo", page.includes(packUp.json.id) && page.includes("ภาพตอนแพ็กสินค้า"));

    // ---- carrier incoming + farm pages render with the photos -------------------------------------------------------------------
    const inc = (await (await fetch(`${BASE}/logistic/incoming`, { headers: { Cookie: `klora_session=${C.cookie}` } })).text()).replace(/<!-- -->/g, "");
    log("carrier incoming page renders the camera action", inc.includes(`ถ่ายรูปกล่องพร้อมฉลาก ${L1}`));
    const hist = (await (await fetch(`${BASE}/app/history`, { headers: { Cookie: `klora_session=${F.cookie}` } })).text()).replace(/<!-- -->/g, "");
    log("farm history renders", hist.includes(L1) && hist.includes("ประวัติการส่งออก"));
  } catch (e) {
    log("run", false, String((e as Error).stack ?? e).slice(0, 400));
  } finally {
    // only what this run created: the QA farm's rows (by id), its users, and the two QA carriers (by their marker)
    if (farmIds.length) {
      await sql`DELETE FROM batch_events WHERE batch_id IN (SELECT id FROM batches WHERE supplier_id = ANY(${farmIds}))`;
      await sql`DELETE FROM pack_photos WHERE supplier_id = ANY(${farmIds})`;
      await sql`DELETE FROM notifications WHERE supplier_id = ANY(${farmIds})`;
      await sql`DELETE FROM prints WHERE supplier_id = ANY(${farmIds})`;
      await sql`DELETE FROM custom_entries WHERE supplier_id = ANY(${farmIds})`;
      await sql`DELETE FROM batches WHERE supplier_id = ANY(${farmIds})`;
      await sql`DELETE FROM suppliers WHERE id = ANY(${farmIds})`;
    }
    const fu = await sql`SELECT id FROM users WHERE email = ${EMAIL}`;
    const keys = [...userIds, ...fu.map((u) => String(u.id))].flatMap((id) => [`lot-photos:user:${id}`, `pack-photos:user:${id}`]);
    if (keys.length) await sql`DELETE FROM rate_limits WHERE key = ANY(${keys})`;
    await sql`DELETE FROM users WHERE email = ${EMAIL}`;
    await cleanupQaCarriers(sql);
  }
  console.log(fails ? `${fails} failed` : "all passed");
})();
