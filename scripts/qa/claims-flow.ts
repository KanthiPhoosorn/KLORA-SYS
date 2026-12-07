// Chunk C part 1 (Ploy doc 5 Dec 2026): bells for carriers and KYN (C3) and the public claim flow (C1).
//   C3: a farm never sees an "org" or "kyn" bell row, a carrier never sees another company's, mark-read only touches the caller's own bell.
//   C1: QR page button, claim photos, 6-digit code by email (QA reads it from the otp table; *.test addresses are never mailed),
//       consent, limits, the case, the private follow-up link, bells, and nothing about claims on the public QR pages.
// Throwaway *@klora-qa.test accounts + two QA carriers; everything it creates is removed in finally.
//   npx tsx --env-file=.env.local --tsconfig tsconfig.json scripts/qa/claims-flow.ts   (dev server on :3123)
import { neon } from "@neondatabase/serverless";
import { createHash } from "crypto";
import { readFileSync } from "fs";
import { qaCarrier, cleanupQaCarriers, mint } from "./qa-carrier";
import { todayBangkok } from "../../src/lib/evidence";
import { addNotification, addOrgNotification, addKynNotification, getNotifications, getOrgNotifications, getKynNotifications } from "../../src/lib/store";
import { CONSENT_VERSION } from "../../src/lib/claims-meta";

const BASE = process.env.QA_BASE ?? "http://localhost:3123"; const TS = Date.now().toString(36);
let fails = 0; const log = (n: string, ok: boolean, note = "") => { if (!ok) fails++; console.log(`${ok ? "PASS" : "FAIL"}  ${n}${note ? "  - " + note : ""}`); };
const api = async (path: string, method: string, body?: unknown, cookie?: string) => {
  const r = await fetch(BASE + path, { method, redirect: "manual", headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: `klora_session=${cookie}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json: any = {}; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, json, text, headers: r.headers };
};
const page = async (path: string, cookie?: string) => (await api(path, "GET", undefined, cookie));
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(80, 9)]);
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const strip = (s: string) => s.replace(/<!-- -->/g, "");

(async () => {
  const sql = neon(process.env.DATABASE_URL!);
  const EMAIL = `qa-cl-f-${TS}@klora-qa.test`; const farmIds: string[] = []; const userIds: string[] = [];
  const mails = [1, 2, 3, 4, 5, 6].map((i) => `qa-cl-b${i}-${TS}@klora-qa.test`);
  const lots: string[] = []; const claimIds: string[] = []; const MARK = `QA-${TS}`;
  const up = async (key: string, kind: string, batchId: string, buf: Buffer = JPG, type = "image/jpeg") => {
    const fd = new FormData(); fd.append("file", new Blob([buf], { type }), "p.jpg"); fd.append("kind", kind); fd.append("batchId", batchId); fd.append("upload_key", key);
    fd.append("takenAt", new Date(Date.now() - 60_000).toISOString()); fd.append("takenSrc", "exif");
    const r = await fetch(BASE + "/api/claims/photos", { method: "POST", body: fd });
    return { status: r.status, json: (await r.json().catch(() => ({}))) as any };
  };
  const keyOf = (n: number) => `qakey${TS}${n}`.padEnd(20, "x");
  const otpOf = async (email: string) => String((await sql`SELECT code FROM otp WHERE email = ${"mail:" + email}`)[0]?.code ?? "");
  const sendOtp = (batchId: string, email: string, phone = "0812345678") => api("/api/claims/otp", "POST", { batchId, phone, email });
  const clearIpKeys = () => sql`DELETE FROM rate_limits WHERE key IN ('claim-otp:ip:::1','claim-otp:ip:unknown','claim-otp:ip:127.0.0.1','claim-photo:ip:::1','claim-photo:ip:unknown','claim-photo:ip:127.0.0.1','claim-submit:ip:::1','claim-submit:ip:unknown','claim-submit:ip:127.0.0.1')`;
  try {
    await clearIpKeys();
    const C = await qaCarrier(sql, "cl", TS, { providerType: "sorting_center" }); userIds.push(C.userId);
    const C2 = await qaCarrier(sql, "cm", TS, { providerType: "sorting_center" }); userIds.push(C2.userId);
    const KYN = mint("USR-0003");
    const link = await api("/api/carrier-links", "POST", { carrierKey: "sorting_center" }, C.cookie);
    const rr = await fetch(BASE + "/api/auth/register", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ farmName: `QA Claims ${TS}`, address: "อ.แม่ริม จ.เชียงใหม่", gps: "18.91, 98.94", contactName: "QA", flowerType: "มะม่วง", email: EMAIL, username: `qa_cl_f_${TS}`, password: "QaPassw0rd!", confirmPassword: "QaPassw0rd!", carrierLink: link.json.token }) });
    const rj = await rr.json().catch(() => ({}));
    const F = { id: rj.supplier?.id as string, cookie: /klora_session=([^;]+)/.exec(rr.headers.get("set-cookie") ?? "")?.[1] ?? "" };
    if (!F.id || !F.cookie) throw new Error(`farm sign-up failed: ${rr.status}`);
    farmIds.push(F.id);
    const ROUND = { productCategory: "fruit", productType: "มะม่วง", unit: "kg", quantity: 40, distanceKm: 300, destination: "กรุงเทพฯ", shippedWeightKg: 45, packagingItems: [] as unknown[], cutDate: todayBangkok() };
    const L = (await api("/api/batches", "POST", ROUND, F.cookie)).json.id as string; lots.push(L);
    await api("/api/prints", "POST", { supplierId: F.id, batchId: L }, C.cookie);

    // ================================= C3: bells ==========================================================================
    const tLegacy = `legacy ${MARK}`, tOrgC = `org C ${MARK}`, tOrgC2 = `org C2 ${MARK}`, tKyn = `kyn ${MARK}`, tFarm = `farm ${MARK}`;
    await sql`INSERT INTO notifications (id, supplier_id, title, body, kind, created_at, read) VALUES (${"QA-NTF-" + TS + "x"}, NULL, ${tLegacy}, 'x', 'info', ${new Date().toISOString()}, false)`; // an old row meant for every farm
    await addOrgNotification(C.orgCode, { title: tOrgC, body: "x", kind: "info" });
    await addOrgNotification(C2.orgCode, { title: tOrgC2, body: "x", kind: "info" });
    await addKynNotification({ title: tKyn, body: "x", kind: "info" });
    await addNotification({ supplierId: F.id, title: tFarm, body: "x", kind: "info" });
    const titles = (l: { title: string }[]) => l.map((n) => n.title).filter((t) => t.includes(MARK));
    const farmList = titles(await getNotifications(F.id));
    log("farm bell: its own row + the legacy row for every farm", farmList.includes(tFarm) && farmList.includes(tLegacy), farmList.join("|"));
    log("farm bell: never an org or kyn row", !farmList.includes(tOrgC) && !farmList.includes(tOrgC2) && !farmList.includes(tKyn));
    const orgC = titles(await getOrgNotifications(C.orgCode));
    log("carrier C bell: only its own company's rows", orgC.length === 1 && orgC[0] === tOrgC, orgC.join("|"));
    log("carrier C2 bell: only its own", JSON.stringify(titles(await getOrgNotifications(C2.orgCode))) === JSON.stringify([tOrgC2]));
    const kynL = titles(await getKynNotifications());
    log("kyn bell: only kyn rows", kynL.length === 1 && kynL[0] === tKyn);
    const hF = strip((await page("/app", F.cookie)).text);
    log("farm page carries no org / kyn row", hF.includes(tFarm) && !hF.includes(tOrgC) && !hF.includes(tKyn) && !hF.includes(tOrgC2));
    const hC = strip((await page("/logistic", C.cookie)).text);
    log("carrier page shows its company's row, not another company's, not kyn, not a farm's", hC.includes(tOrgC) && !hC.includes(tOrgC2) && !hC.includes(tKyn) && !hC.includes(tFarm) && !hC.includes(tLegacy));
    const hK = strip((await page("/kyn", KYN)).text);
    log("kyn page shows kyn rows only", hK.includes(tKyn) && !hK.includes(tOrgC) && !hK.includes(tFarm));
    const readOf = async (t: string) => (await sql`SELECT read FROM notifications WHERE title = ${t}`)[0]?.read;
    log("anonymous cannot mark read", (await api("/api/notifications/read", "POST")).status === 401);
    await api("/api/notifications/read", "POST", undefined, C.cookie);
    log("carrier mark-read touches its own company only", (await readOf(tOrgC)) === true && (await readOf(tOrgC2)) === false && (await readOf(tKyn)) === false && (await readOf(tFarm)) === false);
    await api("/api/notifications/read", "POST", undefined, F.cookie);
    log("farm mark-read touches its own row only (not org / kyn / legacy)", (await readOf(tFarm)) === true && (await readOf(tKyn)) === false && (await readOf(tOrgC2)) === false && (await readOf(tLegacy)) === false);
    await api("/api/notifications/read", "POST", undefined, KYN);
    log("kyn mark-read touches kyn rows", (await readOf(tKyn)) === true && (await readOf(tOrgC2)) === false);

    // ================================= C1: the QR page ================================================================
    await clearIpKeys();
    const qr = strip((await page(`/t/${L}`)).text); const qr2 = strip((await page(`/trace/${L}`)).text);
    log("QR page has the แจ้งปัญหาสินค้า link to /t/LOT/claim, on /t and /trace", qr.includes("แจ้งปัญหาสินค้า") && qr.includes(`/t/${L}/claim`) && qr2.includes(`/t/${L}/claim`));
    const src = ["src/app/trace/[batchId]/page.tsx", "src/app/t/[batchId]/page.tsx", "src/app/api/trace/[batchId]/route.ts", "src/lib/trace-summary.ts"].map((f) => readFileSync(f, "utf8")).join("\n");
    log("the QR page code never imports claims", !/lib\/claims|schema|claim_photos|claimEvents|getClaim/.test(src));
    const cp = await page(`/t/${L}/claim`);
    log("claim page opens (public) with the form", cp.status === 200 && strip(cp.text).includes("แจ้งปัญหาสินค้า") && strip(cp.text).includes("ส่งรหัสยืนยัน"));
    log("claim page: unknown lot -> 404", (await page(`/t/LOT-9911-0001/claim`)).status === 404);

    // ---- code by email -----------------------------------------------------------------------------------------------
    log("code: phone is required and checked", (await sendOtp(L, mails[0], "12")).status === 400);
    log("code: email is required in email mode", (await api("/api/claims/otp", "POST", { batchId: L, phone: "0812345678" })).status === 400);
    log("code: unknown lot -> 404", (await sendOtp("LOT-9911-0001", mails[0])).status === 404);
    const s1 = await sendOtp(L, mails[0]);
    const code1 = await otpOf(mails[0]);
    log("code: sent, stored as mail:<email>, 6 digits, 10 minutes", s1.status === 200 && s1.json.mode === "email" && /^\d{6}$/.test(code1) && ((await sql`SELECT expires_at FROM otp WHERE email = ${"mail:" + mails[0]}`)[0].expires_at - Date.now()) > 9 * 60_000);
    log("code: the response never carries the code", !JSON.stringify(s1.json).includes(code1));
    await sendOtp(L, mails[0]); await sendOtp(L, mails[0]);
    const s4 = await sendOtp(L, mails[0]);
    log("code: the 4th request in 10 minutes -> 429", s4.status === 429, String(s4.status));
    await clearIpKeys();

    // ---- photos ------------------------------------------------------------------------------------------------------------
    const K1 = keyOf(1);
    log("photo: bad kind -> 400", (await up(K1, "face", L)).status === 400);
    log("photo: short upload_key -> 400", (await up("short", "box", L)).status === 400);
    log("photo: unknown lot -> 404", (await up(K1, "box", "LOT-9911-0001")).status === 404);
    log("photo: over 1.5 MB -> 400", (await up(K1, "box", L, Buffer.concat([JPG, Buffer.alloc(1.6 * 1024 * 1024)]))).status === 400);
    log("photo: not an image -> 400", (await up(K1, "box", L, Buffer.from("hello world, not a picture"), "text/plain")).status === 400);
    const p1 = await up(K1, "box", L); const p2 = await up(K1, "product", L);
    log("photo: box + product -> 201, unattached", p1.status === 201 && p2.status === 201 && (await sql`SELECT 1 FROM claim_photos WHERE upload_key = ${K1} AND claim_id IS NULL AND batch_id = ${L}`).length === 2, `${p1.status} ${p2.status}`);
    await up(K1, "box", L); await up(K1, "box", L);
    const p4 = await up(K1, "box", L);
    log("photo: a 4th photo of the same kind -> 400", p4.status === 400, `${p4.status} ${p4.json.error}`);
    log("photo: an unattached photo is not public", (await page(`/api/claims/photos/${p1.json.id}`)).status === 404);
    const wrongDel = await api(`/api/claims/photos/${p2.json.id}?key=${keyOf(9)}`, "DELETE");
    log("photo: another upload_key cannot delete it", wrongDel.status === 404 && (await sql`SELECT 1 FROM claim_photos WHERE id = ${p2.json.id}`).length === 1);
    const delOk = await api(`/api/claims/photos/${p2.json.id}?key=${K1}`, "DELETE");
    log("photo: its own upload_key can delete it before submit", delOk.status === 200);
    const p2b = await up(K1, "product", L);
    await clearIpKeys();

    // ---- submit: refusals -----------------------------------------------------------------------------------------------
    const good = (over: Record<string, unknown> = {}) => ({ batchId: L, uploadKey: K1, cause: "spoiled", damagedQty: "5", damagedUnit: "กก.", description: "มะม่วงช้ำเกือบครึ่งกล่อง", name: "QA Claimant", phone: "0812345678", email: mails[0], code: code1, consent: true, consentVersion: CONSENT_VERSION, ...over });
    const noPhoto = await api("/api/claims", "POST", good({ uploadKey: keyOf(2) }));
    log("submit without a photo -> 400", noPhoto.status === 400 && noPhoto.json.error === "กรุณาแนบรูปอย่างน้อย 1 รูป", `${noPhoto.status} ${noPhoto.json.error}`);
    log("submit without consent -> 400", (await api("/api/claims", "POST", good({ consent: false }))).status === 400 && (await api("/api/claims", "POST", good({ consent: undefined }))).status === 400);
    log("submit with another consent version -> 400", (await api("/api/claims", "POST", good({ consentVersion: "old" }))).status === 400);
    log("submit with a bad cause / no name / bad phone / long text -> 400", (await api("/api/claims", "POST", good({ cause: "x" }))).status === 400 && (await api("/api/claims", "POST", good({ name: " " }))).status === 400 && (await api("/api/claims", "POST", good({ phone: "1" }))).status === 400 && (await api("/api/claims", "POST", good({ description: "ก".repeat(501) }))).status === 400);
    const wrong = await api("/api/claims", "POST", good({ code: code1 === "000000" ? "111111" : "000000" }));
    log("submit with a wrong code -> 400, no claim created", wrong.status === 400 && wrong.json.error === "รหัสไม่ถูกต้องหรือหมดอายุ" && (await sql`SELECT 1 FROM claims WHERE batch_id = ${L}`).length === 0, `${wrong.status} ${wrong.json.error}`);
    await sql`UPDATE otp SET expires_at = ${Date.now() - 1000} WHERE email = ${"mail:" + mails[0]}`;
    const expired = await api("/api/claims", "POST", good());
    log("submit with an expired code -> 400", expired.status === 400 && expired.json.error === "รหัสไม่ถูกต้องหรือหมดอายุ", `${expired.status}`);
    // 5 tries: with a fresh key, 5 wrong codes, then even the right one is refused
    await sendOtp(L, mails[1]); const code2 = await otpOf(mails[1]);
    const K2 = keyOf(3); await up(K2, "box", L);
    const wrongCode = code2 === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i++) await api("/api/claims", "POST", good({ uploadKey: K2, email: mails[1], code: wrongCode }));
    const tooManyTries = await api("/api/claims", "POST", good({ uploadKey: K2, email: mails[1], code: code2 }));
    log("5 wrong tries lock the code: the right code is then refused -> 429", tooManyTries.status === 429 && (await sql`SELECT 1 FROM claims WHERE batch_id = ${L}`).length === 0, String(tooManyTries.status));
    // the daily limit per phone-or-email
    await sendOtp(L, mails[2]); const code3 = await otpOf(mails[2]); const K3 = keyOf(4); await up(K3, "box", L);
    await sql`INSERT INTO rate_limits (key, count, window_start) VALUES (${"claim-submit:key:mail:" + mails[2]}, 5, ${Date.now()}) ON CONFLICT (key) DO UPDATE SET count = 5, window_start = ${Date.now()}`;
    const daily = await api("/api/claims", "POST", good({ uploadKey: K3, email: mails[2], code: code3 }));
    log("the 6th claim in a day from one email -> 429", daily.status === 429, String(daily.status));
    // the photo limit per IP
    const ipKey = (await sql`SELECT key FROM rate_limits WHERE key IN ('claim-photo:ip:::1','claim-photo:ip:unknown','claim-photo:ip:127.0.0.1')`)[0]?.key as string | undefined;
    if (ipKey) await sql`UPDATE rate_limits SET count = 15, window_start = ${Date.now()} WHERE key = ${ipKey}`;
    const limited = await up(keyOf(5), "box", L);
    log("the 16th photo upload in an hour from one IP -> 429", !!ipKey && limited.status === 429, `${ipKey ? "key found" : "no ip key found"} ${limited.status}`);
    await clearIpKeys();

    // ---- submit: happy path -------------------------------------------------------------------------------------------
    await sendOtp(L, mails[3]); const code4 = await otpOf(mails[3]);
    const K4 = keyOf(6); const a = await up(K4, "box", L); const b = await up(K4, "waybill", L); await up(K4, "product", L);
    const ok = await api("/api/claims", "POST", good({ uploadKey: K4, email: mails[3], code: code4 }));
    const claimId = String(ok.json.id ?? ""); if (claimId) claimIds.push(claimId);
    const token = /\?k=([A-Za-z0-9_-]+)$/.exec(String(ok.json.link ?? ""))?.[1] ?? "";
    log("submit -> 201 with CLM-YYMM-NNNN and a private link", ok.status === 201 && /^CLM-\d{4}-\d{4}$/.test(claimId) && ok.json.link === `/claim/${claimId}?k=${token}` && token.length >= 30, `${ok.status} ${ok.json.error ?? ""} ${claimId}`);
    const row = (await sql`SELECT * FROM claims WHERE id = ${claimId}`)[0];
    log("claim row: received, the lot's farm and carrier, claimant data, consent version, email-verified", row?.status === "received" && row.batch_id === L && row.supplier_id === F.id && row.carrier_org === C.orgCode && row.claimant_name === "QA Claimant" && row.claimant_phone === "0812345678" && row.claimant_email === mails[3] && row.verified_via === "email" && row.consent_version === CONSENT_VERSION && row.cause === "spoiled" && row.damaged_qty === 5);
    log("only sha256(token) is stored, never the token", row?.access_hash === sha(token) && !JSON.stringify(row).includes(token));
    log("the 3 photos of that upload_key are attached; the others stay unattached", (await sql`SELECT 1 FROM claim_photos WHERE claim_id = ${claimId}`).length === 3 && (await sql`SELECT 1 FROM claim_photos WHERE upload_key = ${K1} AND claim_id IS NULL`).length >= 1);
    const ev = await sql`SELECT action, actor_role FROM claim_events WHERE claim_id = ${claimId}`;
    log("a created event was logged", ev.length === 1 && ev[0].action === "created" && ev[0].actor_role === "claimant");
    log("the code is single use (deleted)", (await otpOf(mails[3])) === "");
    const again = await api("/api/claims", "POST", good({ uploadKey: keyOf(7), email: mails[3], code: code4 }));
    log("the same code cannot be used twice", again.status === 400 || again.status === 429, String(again.status));

    // ---- bells ---------------------------------------------------------------------------------------------------------
    const bell = await sql`SELECT supplier_id, org_code, audience FROM notifications WHERE title LIKE ${"%" + claimId + "%"}`;
    log("3 bells: the farm, the lot's carrier company, KYN", bell.length === 3 && bell.some((n) => n.supplier_id === F.id && n.audience === null) && bell.some((n) => n.audience === "org" && n.org_code === C.orgCode && n.supplier_id === null) && bell.some((n) => n.audience === "kyn" && n.supplier_id === null));
    log("the bell text carries no phone or email", !(await sql`SELECT body FROM notifications WHERE title LIKE ${"%" + claimId + "%"}`).some((n) => /0812345678|@klora-qa/.test(String(n.body))));
    const fb = (await getNotifications(F.id)).filter((n) => n.title.includes(claimId));
    log("the farm sees exactly its own claim bell", fb.length === 1 && !fb[0].audience);
    log("another carrier sees none", (await getOrgNotifications(C2.orgCode)).filter((n) => n.title.includes(claimId)).length === 0 && (await getOrgNotifications(C.orgCode)).filter((n) => n.title.includes(claimId)).length === 1);

    // ---- the private link ---------------------------------------------------------------------------------------------------
    const fu = await page(`/claim/${claimId}?k=${token}`);
    const fuText = strip(fu.text);
    log("follow-up link works: case number, status รับเรื่อง, their photos with the token", fu.status === 200 && fuText.includes(claimId) && fuText.includes("รับเรื่อง") && fuText.includes(`/api/claims/photos/${a.json.id}`) && fuText.includes(token), `${fu.status}`);
    log("follow-up page is noindex", /noindex/.test(fu.text));
    log("wrong token -> 404", (await page(`/claim/${claimId}?k=${token.slice(0, -1)}x`)).status === 404);
    log("missing token -> 404", (await page(`/claim/${claimId}`)).status === 404);
    log("unknown case -> 404", (await page(`/claim/CLM-9911-0001?k=${token}`)).status === 404);
    const ph = await fetch(`${BASE}/api/claims/photos/${a.json.id}?claim=${claimId}&k=${token}`);
    log("their photo opens with the token (private, no cache)", ph.status === 200 && ph.headers.get("content-type") === "image/jpeg" && /no-store/.test(ph.headers.get("cache-control") ?? ""));
    log("the photo does not open without the token or with a wrong one", (await page(`/api/claims/photos/${a.json.id}`)).status === 404 && (await page(`/api/claims/photos/${a.json.id}?claim=${claimId}&k=nope`)).status === 404 && (await page(`/api/claims/photos/${a.json.id}?claim=CLM-9911-0001&k=${token}`)).status === 404);
    log("staff: the farm and the lot's carrier open it, another carrier and anonymous do not", (await page(`/api/claims/photos/${a.json.id}`, F.cookie)).status === 200 && (await page(`/api/claims/photos/${a.json.id}`, C.cookie)).status === 200 && (await page(`/api/claims/photos/${a.json.id}`, C2.cookie)).status === 404 && (await page(`/api/claims/photos/${a.json.id}`)).status === 404);

    // ---- the public QR pages after a claim ---------------------------------------------------------------------------------
    const pubs = [strip((await page(`/t/${L}`)).text), strip((await page(`/trace/${L}`)).text), (await page(`/api/trace/${L}`)).text];
    const leaks = [claimId, token, "QA Claimant", mails[3], "0812345678", a.json.id, "มะม่วงช้ำเกือบครึ่งกล่อง"];
    log("/t, /trace and /api/trace carry nothing from the claim", pubs.every((t) => !leaks.some((l) => t.includes(l))), leaks.filter((l) => pubs.some((t) => t.includes(l))).join(","));
  } catch (e) {
    log("run", false, String((e as Error).stack ?? e).slice(0, 400));
  } finally {
    // only what this run created: its claims / photos / events (by lot), its notifications (by marker, claim id, farm), its otp and limit rows
    const all = await sql`SELECT id FROM claims WHERE batch_id = ANY(${lots})`;
    const ids = [...new Set([...claimIds, ...all.map((c) => String(c.id))])];
    if (lots.length) {
      await sql`DELETE FROM claim_photos WHERE batch_id = ANY(${lots})`;
      await sql`DELETE FROM claim_events WHERE claim_id = ANY(${ids})`;
      await sql`DELETE FROM claims WHERE batch_id = ANY(${lots})`;
    }
    for (const id of ids) await sql`DELETE FROM notifications WHERE title LIKE ${"%" + id + "%"}`;
    await sql`DELETE FROM notifications WHERE title LIKE ${"% " + MARK}`;
    if (farmIds.length) {
      await sql`DELETE FROM batch_events WHERE batch_id IN (SELECT id FROM batches WHERE supplier_id = ANY(${farmIds}))`;
      await sql`DELETE FROM pack_photos WHERE supplier_id = ANY(${farmIds})`;
      await sql`DELETE FROM notifications WHERE supplier_id = ANY(${farmIds})`;
      await sql`DELETE FROM prints WHERE supplier_id = ANY(${farmIds})`;
      await sql`DELETE FROM custom_entries WHERE supplier_id = ANY(${farmIds})`;
      await sql`DELETE FROM batches WHERE supplier_id = ANY(${farmIds})`;
      await sql`DELETE FROM suppliers WHERE id = ANY(${farmIds})`;
    }
    const keys = mails.map((m) => "mail:" + m);
    await sql`DELETE FROM otp WHERE email = ANY(${keys})`;
    await sql`DELETE FROM rate_limits WHERE key LIKE ${"claim-%klora-qa.test%"}`;
    await sql`DELETE FROM rate_limits WHERE key IN ('claim-otp:ip:::1','claim-otp:ip:unknown','claim-otp:ip:127.0.0.1','claim-photo:ip:::1','claim-photo:ip:unknown','claim-photo:ip:127.0.0.1','claim-submit:ip:::1','claim-submit:ip:unknown','claim-submit:ip:127.0.0.1')`;
    await sql`DELETE FROM users WHERE email = ${EMAIL}`;
    await cleanupQaCarriers(sql);
  }
  console.log(fails ? `${fails} failed` : "all passed");
})();
