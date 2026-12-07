// Similar-photo flag (Chunk D row, "pHash style, flag only") + robustness of the public claim intake (global photo cap,
// cancelled lot, parallel bells). Throwaway *@klora-qa.test accounts and "QA ขนส่ง " carriers; QA codes come from the otp
// table (never mailed). Self-cleaning.
//   npx tsx --env-file=.env.local --tsconfig tsconfig.json scripts/qa/similar-photo-flow.ts   (dev server on :3123)
import { neon } from "@neondatabase/serverless";
import sharp from "sharp";
import { qaCarrier, cleanupQaCarriers, mint } from "./qa-carrier";
import { todayBangkok } from "../../src/lib/evidence";
import { CONSENT_VERSION } from "../../src/lib/claims-meta";

const BASE = "http://localhost:3123"; const TS = Date.now().toString(36);
let fails = 0; const log = (n: string, ok: boolean, note = "") => { if (!ok) fails++; console.log(`${ok ? "PASS" : "FAIL"}  ${n}${note ? "  - " + note : ""}`); };
const api = async (path: string, method: string, body?: unknown, cookie?: string) => {
  const r = await fetch(BASE + path, { method, redirect: "manual", headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: `klora_session=${cookie}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text(); let json: any = {}; try { json = JSON.parse(text); } catch { /* html */ }
  return { status: r.status, json, text };
};
const strip = (s: string) => s.replace(/<!-- -->/g, "");
const up = async (path: string, fields: Record<string, string>, buf: Buffer, cookie?: string) => {
  const fd = new FormData(); fd.append("file", new Blob([buf], { type: "image/jpeg" }), "p.jpg"); for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  const r = await fetch(BASE + path, { method: "POST", headers: cookie ? { Cookie: `klora_session=${cookie}` } : {}, body: fd });
  return { status: r.status, json: (await r.json().catch(() => ({}))) as any };
};
// pseudo-photos: seeded blobs and bars, so two seeds look nothing alike
const picture = async (seed: number) => {
  let s = seed * 9301 + 49297; const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><rect width="800" height="600" fill="hsl(${Math.floor(rnd() * 360)},40%,50%)"/>`;
  for (let i = 0; i < 14; i++) svg += `<ellipse cx="${rnd() * 800}" cy="${rnd() * 600}" rx="${40 + rnd() * 160}" ry="${30 + rnd() * 120}" fill="hsl(${Math.floor(rnd() * 360)},${30 + rnd() * 60}%,${15 + rnd() * 70}%)" opacity="0.85"/>`;
  return sharp(Buffer.from(svg + "</svg>")).blur(6).jpeg({ quality: 88 }).toBuffer();
};
const crop = async (b: Buffer) => sharp(b).extract({ left: 22, top: 16, width: 756, height: 568 }).resize(640).jpeg({ quality: 55 }).toBuffer();
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(80, 9)]);

(async () => {
  const sql = neon(process.env.DATABASE_URL!);
  const farmIds: string[] = []; const lots: string[] = []; const emails: string[] = []; const claimIds: string[] = []; const mails: string[] = [];
  const clearIp = () => sql`DELETE FROM rate_limits WHERE key LIKE 'claim-%:ip:%' AND (key LIKE '%:::1' OR key LIKE '%127.0.0.1' OR key LIKE '%unknown')`;
  const mkClaim = async (lot: string, n: number, photos: [string, Buffer][]) => {
    const mail = `qa-sp-b${n}-${TS}@klora-qa.test`; mails.push(mail);
    await clearIp();
    await api("/api/claims/otp", "POST", { batchId: lot, phone: "0812345678", email: mail });
    const code = String((await sql`SELECT code FROM otp WHERE email = ${"mail:" + mail}`)[0]?.code ?? ""); const key = `qasp${TS}${n}`.padEnd(20, "x");
    const ids: string[] = [];
    for (const [kind, buf] of photos) { const r = await up("/api/claims/photos", { kind, batchId: lot, upload_key: key }, buf); ids.push(r.json.id); }
    const r = await api("/api/claims", "POST", { batchId: lot, uploadKey: key, cause: "spoiled", damagedQty: "2", damagedUnit: "กก.", description: `ช้ำ QA-${TS}`, name: "สมชาย ทดสอบ", phone: "0812345678", email: mail, code, consent: true, consentVersion: CONSENT_VERSION });
    const id = String(r.json.id ?? ""); if (id) claimIds.push(id);
    return { id, status: r.status, token: /\?k=([A-Za-z0-9_-]+)$/.exec(String(r.json.link ?? ""))?.[1] ?? "", photoIds: ids };
  };
  const mkFarm = async (tag: string, linkToken?: string) => {
    await sql`DELETE FROM rate_limits WHERE key LIKE 'register:ip:%' AND (key LIKE '%:::1' OR key LIKE '%127.0.0.1' OR key LIKE '%unknown')`;
    const email = `qa-sp-${tag}-${TS}@klora-qa.test`; emails.push(email);
    const rr = await fetch(BASE + "/api/auth/register", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ farmName: `QA Similar ${tag} ${TS}`, address: "อ.แม่ริม จ.เชียงใหม่", gps: "18.91, 98.94", contactName: "QA", flowerType: "มะม่วง", email, username: `qa_sp_${tag}_${TS}`, password: "QaPassw0rd!", confirmPassword: "QaPassw0rd!", ...(linkToken ? { carrierLink: linkToken } : {}) }) });
    const j = await rr.json().catch(() => ({}));
    if (!j.supplier?.id) throw new Error(`farm ${tag} sign-up failed ${rr.status}`);
    farmIds.push(j.supplier.id);
    return { id: j.supplier.id as string, cookie: /klora_session=([^;]+)/.exec(rr.headers.get("set-cookie") ?? "")?.[1] ?? "" };
  };
  const row = async (id: string) => (await sql`SELECT dhash, similar_to, batch_id, stamped_lot FROM pack_photos WHERE id = ${id} UNION ALL SELECT dhash, similar_to, batch_id, NULL FROM claim_photos WHERE id = ${id}`)[0];
  const T = { takenAt: new Date(Date.now() - 60_000).toISOString(), takenSrc: "exif" };
  try {
    await clearIp();
    const C = await qaCarrier(sql, "sa", TS, { providerType: "sorting_center" });
    const KYN = mint("USR-0003");
    const link = await api("/api/carrier-links", "POST", { carrierKey: "sorting_center" }, C.cookie);
    const F = await mkFarm("f", link.json.token);
    const ROUND = { productCategory: "fruit", productType: "มะม่วง", unit: "kg", quantity: 40, distanceKm: 300, destination: "กรุงเทพฯ", shippedWeightKg: 45, packagingItems: [] as unknown[], cutDate: todayBangkok() };
    const mkLot = async (extra: Record<string, unknown> = {}) => { const r = await api("/api/batches", "POST", { ...ROUND, ...extra }, F.cookie); const id = r.json.id as string; lots.push(id); return id; };

    const A = await picture(1), B = await picture(2), Cc = await picture(3), D = await picture(4);
    const packUp = async (buf: Buffer, stage = "pack") => (await up("/api/pack-photos", { stage, ...T }, buf, F.cookie)).json.id as string;
    // ---- similar check on farm uploads -----------------------------------------------------------------------------
    const a1 = await packUp(A);
    const r1 = await row(a1);
    log("first upload of a picture: hash stored, nothing similar", !!r1.dhash && /^[0-9a-f]{16}$/.test(r1.dhash) && r1.similar_to === null, `${r1.dhash} ${r1.similar_to}`);
    const L1 = await mkLot({ packPhotoIds: [a1] });
    const a2 = await packUp(A); const rA2 = await row(a2);
    log("same picture uploaded again for another lot -> flagged, pointing at the first", !!rA2.similar_to && rA2.similar_to.split(",").includes(a1), String(rA2.similar_to));
    const L2 = await mkLot({ packPhotoIds: [a2] });
    const ac = await packUp(await crop(A), "harvest"); const rAc = await row(ac);
    log("cropped and recompressed copy -> flagged", !!rAc.similar_to && rAc.similar_to.includes(a1), String(rAc.similar_to));
    const b1 = await packUp(B); const rB = await row(b1);
    log("unrelated picture -> not flagged", !!rB.dhash && rB.similar_to === null, String(rB.similar_to));
    const c1 = await packUp(Cc); const L3 = await mkLot({ packPhotoIds: [c1] });
    await api("/api/prints", "POST", { supplierId: F.id, batchId: L3 }, C.cookie);
    const lab = await up("/api/lot-photos", { stage: "label", batchId: L3, ...T }, Cc, F.cookie);
    const rLab0 = await row(lab.json.id);
    log("same picture on the SAME lot (label photo) -> not flagged", lab.status === 201 && rLab0.similar_to === null, `${lab.status} ${rLab0.similar_to}`);
    await new Promise((r) => setTimeout(r, 2500));
    const rLab1 = await row(lab.json.id);
    log("the lot stamp ran but never recomputed the hash", !!rLab1.stamped_lot && rLab1.dhash === rLab0.dhash, `${rLab0.dhash} -> ${rLab1.dhash}`);
    log("a farm upload answer carries no similar flag", !JSON.stringify((await up("/api/pack-photos", { stage: "pack", ...T }, A, F.cookie)).json).match(/similar|dhash/i));

    // ---- claim photos ------------------------------------------------------------------------------------------------
    const cl = await mkClaim(L2, 1, [["box", await crop(A)], ["product", D]]);
    const [pBox, pProd] = [await row(cl.photoIds[0]), await row(cl.photoIds[1])];
    log("claim: cropped copy of another lot's picture -> flagged; unrelated -> not", /^CLM-/.test(cl.id) && !!pBox.similar_to && pBox.similar_to.includes(a1) && pProd.similar_to === null, `${pBox.similar_to} | ${pProd.similar_to}`);
    const sameLot = await mkClaim(L1, 2, [["box", await crop(A)]]);
    const pSame = await row(sameLot.photoIds[0]);
    log("claim: copy of a picture that is on its OWN lot's pack photo is not matched to it, only to other lots", !!pSame.similar_to && !pSame.similar_to.split(",").includes(a1) && pSame.similar_to.includes(a2), String(pSame.similar_to));

    // ---- staff see it, nobody else -------------------------------------------------------------------------------------
    const lotName = L1;
    const kynPage = strip((await api(`/kyn/claims/${cl.id}`, "GET", undefined, KYN)).text);
    log("KYN case page: badge 'รูปคล้ายกับล็อต LOT-…' on the claim photo and the pack photo", kynPage.includes(`รูปคล้ายกับล็อต ${lotName}`) && (kynPage.match(/รูปคล้ายกับล็อต/g) ?? []).length >= 2, String((kynPage.match(/รูปคล้ายกับล็อต/g) ?? []).length));
    const carrierPage = strip((await api(`/logistic/claims/${cl.id}`, "GET", undefined, C.cookie)).text);
    log("carrier case page shows it too", carrierPage.includes(`รูปคล้ายกับล็อต ${lotName}`));
    const rep = strip((await api(`/print/claim/${cl.id}`, "GET", undefined, KYN)).text);
    log("printed report shows the badge", rep.includes(`รูปคล้ายกับล็อต ${lotName}`));
    const cp = strip((await api(`/claim/${cl.id}?k=${cl.token}`, "GET")).text);
    log("claimant page: no similar flag", !cp.includes("คล้าย") && !/dhash|similar/i.test(cp));
    const pubs = [strip((await api(`/t/${L2}`, "GET")).text), strip((await api(`/trace/${L2}`, "GET")).text), (await api(`/api/trace/${L2}`, "GET")).text];
    log("QR pages (/t, /trace, /api/trace): no similar flag", pubs.every((x) => !x.includes("คล้าย") && !/dhash|similar_to|similarTo/i.test(x)));
    const photoRes = await fetch(`${BASE}/api/pack-photos/${a2}`, { headers: { Cookie: `klora_session=${F.cookie}` } });
    log("photo file endpoints leak no hash headers", ![...photoRes.headers.keys()].some((k) => /similar|dhash/i.test(k)));

    // ---- robustness: cancelled lot, global cap, parallel submissions ----------------------------------------------------
    const LX = await mkLot();
    await api(`/api/batches/${LX}`, "PATCH", { action: "cancel", reason: "QA" }, F.cookie);
    const up1 = await up("/api/claims/photos", { kind: "box", batchId: LX, upload_key: `qacx${TS}`.padEnd(20, "x") }, JPG);
    const post1 = await api("/api/claims", "POST", { batchId: LX, uploadKey: `qacx${TS}`.padEnd(20, "x"), cause: "spoiled", name: "x", phone: "0812345678", email: "x@klora-qa.test", code: "000000", consent: true, consentVersion: CONSENT_VERSION });
    log("cancelled lot: claim photo -> 409 and POST /api/claims -> 409", up1.status === 409 && post1.status === 409, `${up1.status} ${post1.status}`);

    const otpX = await api("/api/claims/otp", "POST", { batchId: LX, phone: "0812345678", email: `qa-sp-x-${TS}@klora-qa.test` });
    log("cancelled lot: claim code refused (409)", otpX.status === 409, String(otpX.status));
    const gRow = async () => (await sql`SELECT count FROM rate_limits WHERE key = 'claim-otp:global'`)[0]?.count ?? 0;
    const g0 = Number(await gRow()); await clearIp();
    mails.push(`qa-sp-y-${TS}@klora-qa.test`);
    const otpOk = await api("/api/claims/otp", "POST", { batchId: L1, phone: "0812345678", email: `qa-sp-y-${TS}@klora-qa.test` });
    log("a .test address (never mailed) is answered and does not use the daily claim-code cap", otpOk.status === 200 && Number(await gRow()) === g0, `${otpOk.status} ${g0} -> ${await gRow()}`);
    const { claimCodeCapReached } = await import("../../src/lib/verify");
    const capKey2 = `claim-otp:global:qa-${TS}`;
    const caps = [await claimCodeCapReached({ key: capKey2, max: 2 }), await claimCodeCapReached({ key: capKey2, max: 2 }), await claimCodeCapReached({ key: capKey2, max: 2 })];
    await sql`DELETE FROM rate_limits WHERE key = ${capKey2}`;
    log("daily claim-code cap: first 2 pass, the 3rd is refused", caps.join() === "false,false,true", caps.join());
    const { claimPhotoIntakeFull } = await import("../../src/lib/claims");
    const capKey = `qacap${TS}`;
    for (let i = 0; i < 3; i++) await sql`INSERT INTO claim_photos (id, claim_id, batch_id, upload_key, kind, mime, size, data, taken_src, uploaded_at) VALUES (${`CP-QA${TS}${i}`.toUpperCase()}, NULL, ${L1}, ${capKey}, 'box', 'image/jpeg', 1000, 'AA', 'none', ${new Date().toISOString()})`;
    const base = await sql`SELECT count(*)::int AS n, coalesce(sum(size),0)::int AS b FROM claim_photos WHERE claim_id IS NULL`;
    const n0 = Number(base[0].n), b0 = Number(base[0].b);
    log("global cap: over the row limit -> full; under it -> open", (await claimPhotoIntakeFull({ rows: n0 - 1 })) === true && (await claimPhotoIntakeFull({ rows: n0 + 1000 })) === false, `${n0} unattached rows`);
    log("global cap: over the byte limit -> full; under it -> open", (await claimPhotoIntakeFull({ bytes: b0 - 1 })) === true && (await claimPhotoIntakeFull({ bytes: b0 + 1_000_000 })) === false, `${b0} bytes`);
    const nowOk = await up("/api/claims/photos", { kind: "box", batchId: L1, upload_key: `qacap2${TS}`.padEnd(20, "x") }, await picture(9));
    log("under the real caps an upload is still accepted (201)", nowOk.status === 201, String(nowOk.status));
    await sql`DELETE FROM claim_photos WHERE upload_key = ${capKey}`;

    await clearIp();
    const beforeN = Number((await sql`SELECT count(*)::int AS n FROM notifications`)[0].n);
    const par = await Promise.all([10, 11, 12, 13, 14].map(async (n) => { /* OTPs and uploads one by one per claim, claims in parallel */ return mkClaim(L1, n, [["box", await picture(20 + n)]]); }));
    log("5 claim submissions in parallel all succeed (201, distinct case numbers)", par.every((p) => p.status === 201 && /^CLM-/.test(p.id)) && new Set(par.map((p) => p.id)).size === 5, par.map((p) => p.status).join(","));
    const afterN = Number((await sql`SELECT count(*)::int AS n FROM notifications`)[0].n);
    const bellRows = await sql`SELECT id FROM notifications WHERE title = ANY(${par.map((p) => `มีผู้แจ้งปัญหาสินค้า ${p.id}`)})`;
    log("their bells were all written (3 each: farm, carrier company, KYN), ids unique", bellRows.length === 15 && new Set(bellRows.map((r) => r.id)).size === 15 && afterN - beforeN >= 15, `${bellRows.length} rows`);
    // many bells at the same instant, straight at the store
    const { addNotification } = await import("../../src/lib/store");
    const res = await Promise.allSettled(Array.from({ length: 10 }, (_, i) => addNotification({ supplierId: F.id, kind: "info", title: `QA parallel ${TS} ${i}`, body: "x" })));
    const ok = res.filter((r) => r.status === "fulfilled").length;
    log("10 bells written at the same moment: none throws, ids unique", ok === 10 && new Set((res as PromiseFulfilledResult<{ id: string }>[]).map((r) => r.value.id)).size === 10, `${ok}/10`);
    const { getNotifications } = await import("../../src/lib/store");
    log("getNotifications(undefined) returns nothing", (await getNotifications(undefined)).length === 0 && (await getNotifications(F.id)).some((n) => n.title.startsWith(`QA parallel ${TS}`)));
  } catch (e) {
    log("run", false, String((e as Error).stack ?? e).slice(0, 600));
  } finally {
    const all = lots.length ? await sql`SELECT id FROM claims WHERE batch_id = ANY(${lots})` : [];
    const ids = [...new Set([...claimIds, ...all.map((c) => String(c.id))])];
    if (lots.length) {
      await sql`DELETE FROM claim_photos WHERE batch_id = ANY(${lots})`;
      if (ids.length) await sql`DELETE FROM claim_events WHERE claim_id = ANY(${ids})`;
      await sql`DELETE FROM claims WHERE batch_id = ANY(${lots})`;
    }
    await sql`DELETE FROM claim_photos WHERE upload_key LIKE ${"qa%" + TS + "%"}`;
    for (const id of ids) await sql`DELETE FROM notifications WHERE title LIKE ${"%" + id + "%"}`;
    if (farmIds.length) {
      await sql`DELETE FROM batch_events WHERE batch_id IN (SELECT id FROM batches WHERE supplier_id = ANY(${farmIds}))`;
      await sql`DELETE FROM pack_photos WHERE supplier_id = ANY(${farmIds})`;
      await sql`DELETE FROM notifications WHERE supplier_id = ANY(${farmIds})`;
      await sql`DELETE FROM prints WHERE supplier_id = ANY(${farmIds})`;
      await sql`DELETE FROM custom_entries WHERE supplier_id = ANY(${farmIds})`;
      await sql`DELETE FROM batches WHERE supplier_id = ANY(${farmIds})`;
      await sql`DELETE FROM suppliers WHERE id = ANY(${farmIds})`;
    }
    await sql`DELETE FROM notifications WHERE audience IS NOT NULL AND org_code IN (SELECT org_code FROM logistic_orgs WHERE company LIKE 'QA ขนส่ง %')`;
    if (mails.length) await sql`DELETE FROM otp WHERE email = ANY(${mails.map((m) => "mail:" + m)})`;
    await sql`DELETE FROM rate_limits WHERE key LIKE ${"claim-%klora-qa.test%"}`;
    await clearIp();
    if (emails.length) await sql`DELETE FROM users WHERE email = ANY(${emails})`;
    await cleanupQaCarriers(sql);
  }
  console.log(fails ? `${fails} failed` : "all passed");
  process.exit(fails ? 1 : 0);
})();
