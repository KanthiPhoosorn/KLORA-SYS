// Chunk C part 2 (Ploy doc 5 Dec 2026): case lists and case pages for the farm, the carrier and KYN, scope, status flow with
// notes, bells to the other parties, the claimant's need_info round trip, edit history and photo access.
// Throwaway *@klora-qa.test accounts, "QA ขนส่ง " carriers; QA codes are read from the otp table, never mailed. Self-cleaning.
//   npx tsx --env-file=.env.local --tsconfig tsconfig.json scripts/qa/claims-case-flow.ts   (dev server on :3123)
import { neon } from "@neondatabase/serverless";
import { qaCarrier, cleanupQaCarriers, mint, QA_PASSWORD } from "./qa-carrier";
import { todayBangkok } from "../../src/lib/evidence";
import { CONSENT_VERSION } from "../../src/lib/claims-meta";

const BASE = process.env.QA_BASE ?? "http://localhost:3123"; const TS = Date.now().toString(36);
let fails = 0; const log = (n: string, ok: boolean, note = "") => { if (!ok) fails++; console.log(`${ok ? "PASS" : "FAIL"}  ${n}${note ? "  - " + note : ""}`); };
const api = async (path: string, method: string, body?: unknown, cookie?: string) => {
  const r = await fetch(BASE + path, { method, redirect: "manual", headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: `klora_session=${cookie}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text(); let json: any = {}; try { json = JSON.parse(text); } catch { /* html */ }
  return { status: r.status, json, text, headers: r.headers };
};
const strip = (s: string) => s.replace(/<!-- -->/g, "");
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(80, 9)]);
const cookieOf = (r: { headers: Headers }) => /klora_session=([^;]+)/.exec(r.headers.get("set-cookie") ?? "")?.[1] ?? "";

(async () => {
  const sql = neon(process.env.DATABASE_URL!);
  const farmIds: string[] = []; const lots: string[] = []; const emails: string[] = []; const claimIds: string[] = [];
  const mails = [1, 2, 3].map((i) => `qa-cc-b${i}-${TS}@klora-qa.test`); const MARK = `QA-${TS}`;
  const clearIp = () => sql`DELETE FROM rate_limits WHERE key LIKE 'claim-%:ip:%' AND (key LIKE '%:::1' OR key LIKE '%127.0.0.1' OR key LIKE '%unknown')`;
  const freshIp = () => sql`DELETE FROM rate_limits WHERE key LIKE 'register:ip:%' AND (key LIKE '%:::1' OR key LIKE '%127.0.0.1' OR key LIKE '%unknown')`;
  const up = async (key: string, kind: string, batchId: string) => {
    const fd = new FormData(); fd.append("file", new Blob([JPG], { type: "image/jpeg" }), "p.jpg"); fd.append("kind", kind); fd.append("batchId", batchId); fd.append("upload_key", key);
    const r = await fetch(BASE + "/api/claims/photos", { method: "POST", body: fd });
    return { status: r.status, json: (await r.json().catch(() => ({}))) as any };
  };
  const otpOf = async (email: string) => String((await sql`SELECT code FROM otp WHERE email = ${"mail:" + email}`)[0]?.code ?? "");
  const mkClaim = async (lot: string, mail: string, n: number) => {
    await clearIp();
    await api("/api/claims/otp", "POST", { batchId: lot, phone: "0812345678", email: mail });
    const code = await otpOf(mail); const key = `qacc${TS}${n}`.padEnd(20, "x");
    const ph = await up(key, "box", lot); await up(key, "product", lot);
    const r = await api("/api/claims", "POST", { batchId: lot, uploadKey: key, cause: "spoiled", damagedQty: "3", damagedUnit: "กก.", description: `ช้ำ ${MARK}`, name: "QA Claimant", phone: "0812345678", email: mail, code, consent: true, consentVersion: CONSENT_VERSION });
    const id = String(r.json.id ?? ""); if (id) claimIds.push(id);
    return { id, token: /\?k=([A-Za-z0-9_-]+)$/.exec(String(r.json.link ?? ""))?.[1] ?? "", photoId: String(ph.json.id ?? ""), status: r.status };
  };
  const mkFarm = async (tag: string, linkToken?: string) => {
    await freshIp();
    const email = `qa-cc-${tag}-${TS}@klora-qa.test`; emails.push(email);
    const rr = await fetch(BASE + "/api/auth/register", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ farmName: `QA Case ${tag} ${TS}`, address: "อ.แม่ริม จ.เชียงใหม่", gps: "18.91, 98.94", contactName: "QA", flowerType: "มะม่วง", email, username: `qa_cc_${tag}_${TS}`, password: "QaPassw0rd!", confirmPassword: "QaPassw0rd!", ...(linkToken ? { carrierLink: linkToken } : {}) }) });
    const j = await rr.json().catch(() => ({}));
    if (!j.supplier?.id) throw new Error(`farm ${tag} sign-up failed ${rr.status}`);
    farmIds.push(j.supplier.id);
    return { id: j.supplier.id as string, cookie: cookieOf(rr), name: `QA Case ${tag} ${TS}` };
  };
  const ROUND = { productCategory: "fruit", productType: "มะม่วง", unit: "kg", quantity: 40, distanceKm: 300, destination: "กรุงเทพฯ", shippedWeightKg: 45, packagingItems: [] as unknown[], cutDate: todayBangkok() };
  const unread = async (title: string, where: "farm" | "org" | "kyn", id?: string) => {
    const rows = await sql`SELECT supplier_id, org_code, audience FROM notifications WHERE title = ${title}`;
    return rows.filter((n) => (where === "farm" ? n.supplier_id === id : where === "org" ? n.audience === "org" && n.org_code === id : n.audience === "kyn")).length;
  };
  try {
    await clearIp();
    const C = await qaCarrier(sql, "ca", TS, { providerType: "sorting_center" });
    const C2 = await qaCarrier(sql, "cb", TS, { providerType: "sorting_center" });
    const KYN = mint("USR-0003");
    // a branch of C (approved by C's head office)
    const bl = await api("/api/logistic/branch-link", "POST", { action: "new" }, C.cookie);
    await freshIp();
    const br = await fetch(BASE + "/api/auth/register-branch", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: bl.json.token, branchName: `สาขา QA ${TS}`, phone: "053000001", address: "1 หมู่ 2", province: "เชียงราย", district: "เมืองเชียงราย", subdistrict: "รอบเวียง", gps: "19.9105, 99.8406", username: `qa_cc_br_${TS}`, email: `qa-cc-br-${TS}@klora-qa.test`, password: QA_PASSWORD, confirmPassword: QA_PASSWORD, accept: true }) });
    const B2cookie = cookieOf(br);
    const [bu] = await sql`SELECT id, branch_id FROM users WHERE email = ${`qa-cc-br-${TS}@klora-qa.test`}`;
    await api(`/api/logistic/branches/${bu.branch_id}`, "PATCH", { action: "approve" }, C.cookie);

    const link = await api("/api/carrier-links", "POST", { carrierKey: "sorting_center" }, C.cookie);
    const F = await mkFarm("f", link.json.token); const F2 = await mkFarm("g");
    const mkLot = async (f: { cookie: string }) => { const id = (await api("/api/batches", "POST", ROUND, f.cookie)).json.id as string; lots.push(id); return id; };
    const L1 = await mkLot(F), L2 = await mkLot(F), L3 = await mkLot(F2);
    await sql`UPDATE batches SET branch_id = ${bu.branch_id} WHERE id = ${L2}`; // L2 is the branch's lot; L1 stays with the head office
    // L1: label printed by C, then C receives it (ok, with a note and a tracking number) BEFORE the claim
    await api("/api/prints", "POST", { supplierId: F.id, batchId: L1 }, C.cookie);
    const rec = await api(`/api/batches/${L1}`, "PATCH", { action: "receive", condition: "ok", note: `ถึงสภาพดี ${MARK}`, trackingNo: `TH${TS.toUpperCase()}QA9` }, C.cookie);
    log("setup: carrier received lot 1", rec.status === 200, String(rec.status));
    await new Promise((r) => setTimeout(r, 1200));
    const c1 = await mkClaim(L1, mails[0], 1), c2 = await mkClaim(L2, mails[1], 2), c3 = await mkClaim(L3, mails[2], 3);
    log("setup: three claims made (head office lot, branch lot, other farm's lot)", [c1, c2, c3].every((c) => c.status === 201 && /^CLM-/.test(c.id)));
    const [r1] = await sql`SELECT carrier_org FROM claims WHERE id = ${c1.id}`;
    log("setup: claim 1 belongs to carrier C", r1.carrier_org === C.orgCode);

    // ================= scope: lists, pages, APIs ===========================================================
    const list = async (path: string, cookie: string) => strip((await api(path, "GET", undefined, cookie)).text);
    // the list links to /claims/<id>; the bell also names the case, so look at the link, not the text
    const has = (t: string, id: string) => t.includes(`/claims/${id}"`);
    const lF = await list("/app/claims", F.cookie), lF2 = await list("/app/claims", F2.cookie), lC = await list("/logistic/claims", C.cookie), lB = await list("/logistic/claims", B2cookie), lC2 = await list("/logistic/claims", C2.cookie), lK = await list("/kyn/claims", KYN);
    log("farm list: its own lots' cases only", has(lF, c1.id) && has(lF, c2.id) && !has(lF, c3.id));
    log("other farm sees only its own case", has(lF2, c3.id) && !has(lF2, c1.id) && !has(lF2, c2.id));
    log("head office carrier sees every branch of its company, not another farm's unbound lot", has(lC, c1.id) && has(lC, c2.id) && !has(lC, c3.id));
    log("branch carrier sees only its own branch", has(lB, c2.id) && !has(lB, c1.id) && !has(lB, c3.id), `${has(lB, c2.id)} ${has(lB, c1.id)} ${has(lB, c3.id)} ${lB.length}`);
    log("another carrier sees none of them", ![c1, c2, c3].some((c) => has(lC2, c.id)));
    log("KYN sees all", [c1, c2, c3].every((c) => has(lK, c.id)));
    // the portals stream (loading.tsx), so a not-found page arrives as HTTP 200 carrying the Next 404 marker and none of the case
    const pg = async (base: string, id: string, cookie: string) => { const r = await api(`${base}/${id}`, "GET", undefined, cookie); return r.status === 404 || (r.text.includes("NEXT_HTTP_ERROR_FALLBACK;404") && !r.text.includes("ลำดับเหตุการณ์") && !r.text.includes(id + "<")) ? 404 : r.status; };
    log("case page 200 in scope", (await pg("/app/claims", c1.id, F.cookie)) === 200 && (await pg("/logistic/claims", c1.id, C.cookie)) === 200 && (await pg("/logistic/claims", c2.id, B2cookie)) === 200 && (await pg("/kyn/claims", c3.id, KYN)) === 200);
    log("case page 404 out of scope", (await pg("/app/claims", c3.id, F.cookie)) === 404 && (await pg("/app/claims", c1.id, F2.cookie)) === 404 && (await pg("/logistic/claims", c3.id, C.cookie)) === 404 && (await pg("/logistic/claims", c1.id, B2cookie)) === 404 && (await pg("/logistic/claims", c1.id, C2.cookie)) === 404, [await pg("/app/claims", c3.id, F.cookie), await pg("/app/claims", c1.id, F2.cookie), await pg("/logistic/claims", c3.id, C.cookie), await pg("/logistic/claims", c1.id, B2cookie), await pg("/logistic/claims", c1.id, C2.cookie)].join(","));
    log("case page: unknown case 404", (await pg("/app/claims", "CLM-9911-0001", F.cookie)) === 404, String(await pg("/app/claims", "CLM-9911-0001", F.cookie)));
    const st = (id: string, cookie: string | undefined, body: unknown) => api(`/api/claims/${id}/status`, "POST", body, cookie);
    const ms = (id: string, cookie: string | undefined, body: unknown) => api(`/api/claims/${id}/messages`, "POST", body, cookie);
    log("APIs 403 out of scope (status + messages)", (await st(c3.id, F.cookie, { to: "reviewing" })).status === 403 && (await st(c1.id, F2.cookie, { to: "reviewing" })).status === 403 && (await st(c3.id, C.cookie, { to: "reviewing" })).status === 403 && (await st(c1.id, B2cookie, { to: "reviewing" })).status === 403 && (await st(c1.id, C2.cookie, { to: "reviewing" })).status === 403 && (await ms(c1.id, C2.cookie, { text: "x" })).status === 403 && (await ms(c3.id, F.cookie, { text: "x" })).status === 403);
    log("APIs: anonymous 401, unknown case 404", (await st(c1.id, undefined, { to: "reviewing" })).status === 401 && (await ms(c1.id, undefined, { text: "x" })).status === 401 && (await st("CLM-9911-0001", KYN, { to: "reviewing" })).status === 404);
    const [stillReceived] = await sql`SELECT status FROM claims WHERE id = ${c1.id}`;
    log("refused calls changed nothing", stillReceived.status === "received" && (await sql`SELECT 1 FROM claim_events WHERE claim_id = ${c1.id}`).length === 1);
    log("anonymous cannot open the lists or a case", [(await api("/app/claims", "GET")).status, (await api(`/app/claims/${c1.id}`, "GET")).status, (await api("/logistic/claims", "GET")).status, (await api("/kyn/claims", "GET")).status].every((s) => s !== 200));
    log("farm cannot open the carrier or KYN lists", (await api("/logistic/claims", "GET", undefined, F.cookie)).status !== 200 && (await api("/kyn/claims", "GET", undefined, F.cookie)).status !== 200);

    // ================= menu badge and filters ===========================================================
    const home = async (path: string, cookie: string) => strip((await api(path, "GET", undefined, cookie)).text);
    log("farm menu: รายการเคลม with a badge of its open cases (2)", /aria-label="2 เคสที่ยังไม่ปิด"/.test(await home("/app/history", F.cookie)));
    log("branch carrier badge 1, head office badge 2, other carrier none", /aria-label="1 เคสที่ยังไม่ปิด"/.test(await home("/logistic", B2cookie)) && /aria-label="2 เคสที่ยังไม่ปิด"/.test(await home("/logistic", C.cookie)) && !/เคสที่ยังไม่ปิด/.test(await home("/logistic", C2.cookie)));
    log("KYN badge counts all open cases", /aria-label="[3-9]\d* เคสที่ยังไม่ปิด"/.test(await home("/kyn", KYN)));
    const today = todayBangkok();
    log("filter by status", has(await list("/app/claims?status=received", F.cookie), c1.id) && true && !has(await list("/app/claims?status=closed", F.cookie), c1.id) && has(await list("/app/claims?status=open", F.cookie), c1.id));
    log("filter by date", has(await list(`/app/claims?from=${today}&to=${today}`, F.cookie), c1.id) && !has(await list("/app/claims?from=2999-01-01", F.cookie), c1.id) && !has(await list("/app/claims?to=2000-01-01", F.cookie), c1.id));

    // ================= the case page =====================================================================
    const casePage = await home(`/logistic/claims/${c1.id}`, C.cookie);
    log("case page: facts box, timeline with a source on each item, history", ["ก่อนหรือหลังขนส่งรับของ", "ลำดับเหตุการณ์", "ประวัติการแก้ไข", "ผู้ผลิตแจ้ง", "บันทึกโดยผู้ขนส่ง", "เวลาจากระบบ", "ผู้แจ้งเคลม"].every((t) => casePage.includes(t)));
    log("case page: receipt time, condition, note, tracking number, overdue days", casePage.includes("ผู้ขนส่งรับของ") && casePage.includes("สภาพสินค้า: ปกติ") && casePage.includes(`ถึงสภาพดี ${MARK}`) && casePage.includes(`TH${TS.toUpperCase()}QA9`) && /จากวันเก็บเกี่ยวถึงรับของ \d+ วัน/.test(casePage));
    log("case page: QR print time and who printed", casePage.includes("พิมพ์ฉลาก QR") && casePage.includes("ผู้ขนส่งพิมพ์"));
    log("case page: facts box says after the carrier received it, no verdict words", /แจ้งเคลมหลังผู้ขนส่งรับของ/.test(casePage) && !/ผิดพลาด|ความผิด|ตัดสิน|ปฏิเสธ/.test(casePage));
    log("case page: the claim text, photos (own endpoint) and claimant", casePage.includes(`ช้ำ ${MARK}`) && casePage.includes(`/api/claims/photos/${c1.photoId}`) && casePage.includes("QA Claimant"));
    const noReceipt = await home(`/logistic/claims/${c2.id}`, B2cookie);
    log("lot without a receipt: the facts box says no receipt record", noReceipt.includes("ยังไม่มีบันทึกรับของ"));

    // ================= status flow, notes, bells ========================================================
    log("status: need_info without a note -> 400", (await st(c1.id, F.cookie, { to: "need_info" })).status === 400 && (await st(c1.id, F.cookie, { to: "need_info", note: "  " })).status === 400);
    log("status: bad value, back to received, same status -> refused", (await st(c1.id, F.cookie, { to: "bogus" })).status === 400 && (await st(c1.id, F.cookie, { to: "received" })).status === 409 && (await st(c1.id, F.cookie, { to: "reviewing", note: "x" })).status === 200);
    const T_REV = `${c1.id} เปลี่ยนสถานะเป็น กำลังตรวจ`;
    log("bells for a change by the farm: carrier + KYN, not the farm", (await unread(T_REV, "org", C.orgCode)) === 1 && (await unread(T_REV, "kyn")) === 1 && (await unread(T_REV, "farm", F.id)) === 0);
    const ASK = `กรุณาส่งรูปด้านในกล่อง ${MARK}`;
    const ask = await st(c1.id, C.cookie, { to: "need_info", note: ASK });
    const T_ASK = `${c1.id} เปลี่ยนสถานะเป็น ขอข้อมูลเพิ่ม`;
    log("carrier asks for more info with a note -> 200, bells to farm + KYN, not the carrier", ask.status === 200 && (await unread(T_ASK, "farm", F.id)) === 1 && (await unread(T_ASK, "kyn")) === 1 && (await unread(T_ASK, "org", C.orgCode)) === 0);
    log("bell text carries no phone, email or note", !(await sql`SELECT body FROM notifications WHERE title LIKE ${c1.id + "%"}`).some((n) => /0812345678|@klora-qa|กรุณาส่งรูป/.test(String(n.body))));
    const INTERNAL = `INTERNAL-${MARK}`, VISIBLE = `VISIBLE-${MARK}`;
    log("messages: empty -> 400; staff-only and visible ones saved", (await ms(c1.id, KYN, { text: " " })).status === 400 && (await ms(c1.id, KYN, { text: INTERNAL })).status === 200 && (await ms(c1.id, KYN, { text: VISIBLE, visible: true })).status === 200);
    const evs = await sql`SELECT action, actor_role, detail FROM claim_events WHERE claim_id = ${c1.id} ORDER BY at`;
    log("claim_events rows: created, reviewing, ask, 2 messages with role + visible flag", evs.length === 5 && evs.filter((e) => e.action === "status").length === 2 && evs.filter((e) => e.action === "message").length === 2 && evs.some((e) => e.action === "message" && e.actor_role === "kyn" && (e.detail as any).visible === true) && evs.some((e) => e.action === "message" && (e.detail as any).visible === false) && evs.some((e) => e.action === "status" && e.actor_role === "logistic" && (e.detail as any).to === "need_info" && (e.detail as any).visible === true), String(evs.length));

    // ---- the claimant sees the request and the visible message, never the staff-only one ------------------------------------
    const claimantPage = async (c: { id: string; token: string }) => strip((await api(`/claim/${c.id}?k=${c.token}`, "GET")).text);
    const cp = await claimantPage(c1);
    log("claimant page (need_info): the request, the visible message, the reply form", cp.includes(ASK) && cp.includes(VISIBLE) && cp.includes("ส่งข้อมูลเพิ่ม") && cp.includes("ขอข้อมูลเพิ่ม"));
    log("claimant page never shows staff-only text, notes of other kinds or who acted", !cp.includes(INTERNAL) && !cp.includes(`qa_ca_${TS}`) && !cp.includes("ผู้ขนส่ง ") && !cp.includes("ถึงสภาพดี") && !cp.includes(`TH${TS.toUpperCase()}QA9`));
    const cpOther = await claimantPage(c2);
    log("a case that is not in need_info has no reply form", !cpOther.includes("ส่งข้อมูลเพิ่ม") && (await api(`/api/claims/${c2.id}/reply-otp`, "POST", { k: c2.token })).status === 409);

    // ---- need_info round trip -----------------------------------------------------------------------------------------------------
    log("reply-otp: wrong token 404, no token 404", (await api(`/api/claims/${c1.id}/reply-otp`, "POST", { k: c1.token.slice(0, -1) + "x" })).status === 404 && (await api(`/api/claims/${c1.id}/reply-otp`, "POST", {})).status === 404);
    await clearIp();
    const ro = await api(`/api/claims/${c1.id}/reply-otp`, "POST", { k: c1.token });
    const code = await otpOf(mails[0]);
    log("reply-otp: a fresh 6-digit code to the saved email (read from otp, not mailed)", ro.status === 200 && /^\d{6}$/.test(code) && !JSON.stringify(ro.json).includes(code));
    const RK = `qarp${TS}1`.padEnd(20, "x");
    await up(RK, "product", L1); await up(RK, "product", L1); await up(RK, "product", L1); const p4 = await up(RK, "box", L1);
    const reply = (over: Record<string, unknown> = {}) => api(`/api/claims/${c1.id}/reply`, "POST", { k: c1.token, uploadKey: RK, text: `ด้านในกล่อง ${MARK}`, code, ...over });
    log("reply: no text -> 400 (code kept), wrong token -> 404", (await reply({ text: " " })).status === 400 && (await reply({ k: "nope" })).status === 404 && (await otpOf(mails[0])) === code);
    const wrongCode = code === "000000" ? "111111" : "000000";
    log("reply: wrong code -> 400, status unchanged", (await reply({ code: wrongCode })).status === 400 && (await sql`SELECT status FROM claims WHERE id = ${c1.id}`)[0].status === "need_info");
    const four = await reply();
    log("reply: 4 photos -> 400, nothing changed", four.status === 400 && (await sql`SELECT status FROM claims WHERE id = ${c1.id}`)[0].status === "need_info", String(four.status));
    await api(`/api/claims/photos/${p4.json.id}?key=${RK}`, "DELETE");
    await clearIp(); await sql`DELETE FROM rate_limits WHERE key LIKE ${"claim-%" + mails[0]}`;
    await api(`/api/claims/${c1.id}/reply-otp`, "POST", { k: c1.token });
    const code2 = await otpOf(mails[0]);
    const ok = await reply({ code: code2 });
    log("reply: text + 3 photos + fresh code -> 200", ok.status === 200 && ok.json.photos === 3, `${ok.status} ${ok.json.error ?? ""}`);
    const [after] = await sql`SELECT status FROM claims WHERE id = ${c1.id}`;
    const ev2 = await sql`SELECT detail, actor_role FROM claim_events WHERE claim_id = ${c1.id} AND action = 'reply'`;
    log("reply: status back to reviewing, a reply event with the 3 photo ids", after.status === "reviewing" && ev2.length === 1 && ev2[0].actor_role === "claimant" && (ev2[0].detail as any).photoIds.length === 3);
    log("reply: the photos are attached to the case", (await sql`SELECT 1 FROM claim_photos WHERE claim_id = ${c1.id}`).length === 5);
    const T_REPLY = `${c1.id} ผู้แจ้งส่งข้อมูลเพิ่มแล้ว`;
    log("reply: bells to the farm, the carrier company and KYN", (await unread(T_REPLY, "farm", F.id)) === 1 && (await unread(T_REPLY, "org", C.orgCode)) === 1 && (await unread(T_REPLY, "kyn")) === 1);
    log("reply: the code is single use and a second reply is refused (not need_info)", (await reply({ code: code2 })).status === 409 && (await api(`/api/claims/${c1.id}/reply-otp`, "POST", { k: c1.token })).status === 409);
    const cp2 = await claimantPage(c1);
    log("claimant page now: reviewing, their reply and 5 photos, no reply form", cp2.includes("คุณส่งข้อมูลเพิ่ม") && cp2.includes(`ด้านในกล่อง ${MARK}`) && !cp2.includes("ส่งรหัสยืนยัน") && (cp2.match(/\/api\/claims\/photos\/CP-/g) ?? []).length >= 5);
    const cs = await home(`/app/claims/${c1.id}`, F.cookie);
    log("case page: the reply (with photos) is on the timeline from ผู้แจ้งเคลม", cs.includes("ผู้แจ้งส่งข้อมูลเพิ่ม") && cs.includes(`ด้านในกล่อง ${MARK}`));

    // ---- closing and reopening ----------------------------------------------------------------------------------------------------------
    log("close: note required -> 400", (await st(c1.id, C.cookie, { to: "closed" })).status === 400);
    const CLOSE = `INTERNAL-CLOSE-${MARK}`;
    const closed = await st(c1.id, C.cookie, { to: "closed", note: CLOSE });
    log("close with a note -> 200, bells to farm + KYN", closed.status === 200 && (await unread(`${c1.id} เปลี่ยนสถานะเป็น ปิดเคส`, "farm", F.id)) === 1 && (await unread(`${c1.id} เปลี่ยนสถานะเป็น ปิดเคส`, "kyn")) === 1);
    log("closed note is staff-only by default (not on the claimant page)", !(await claimantPage(c1)).includes(CLOSE) && (await claimantPage(c1)).includes("ปิดเคส"));
    log("closed case: farm and carrier cannot reopen (403), KYN can", (await st(c1.id, F.cookie, { to: "reviewing" })).status === 403 && (await st(c1.id, C.cookie, { to: "reviewing" })).status === 403 && (await st(c1.id, KYN, { to: "need_info", note: "x" })).status === 403 && (await st(c1.id, KYN, { to: "reviewing" })).status === 200);
    await st(c2.id, B2cookie, { to: "closed", note: "ปิด", visible: true });
    log("a visible closing note reaches the claimant", (await claimantPage(c2)).includes("ปิด") && /aria-label="1 เคสที่ยังไม่ปิด"/.test(await home("/app/history", F.cookie)) && !/aria-label="[2-9] เคสที่ยังไม่ปิด"/.test(await home("/app/history", F.cookie)));

    // ---- edit history -----------------------------------------------------------------------------------------------------------------------
    const h = await home(`/kyn/claims/${c1.id}`, KYN);
    const histPart = h.slice(h.indexOf("ประวัติการแก้ไข"));
    log("edit history at the bottom: who, role, time, what (status, messages, reply, creation)", histPart.includes("ผู้แจ้งเคลม") && histPart.includes("KYN") && histPart.includes("ผู้ขนส่ง") && histPart.includes("ผู้ผลิต") && histPart.includes("เปลี่ยนสถานะ") && histPart.includes("ส่งข้อความ") && histPart.includes("ส่งข้อมูลเพิ่ม") && histPart.includes("แจ้งเคลม") && histPart.includes(CLOSE));
    log("staff see the internal message on the case page", h.includes(INTERNAL) && h.includes("เฉพาะผู้เกี่ยวข้อง ผู้แจ้งไม่เห็น") && h.includes("ผู้แจ้งเห็นข้อความนี้"));

    // ---- photo access ---------------------------------------------------------------------------------------------------------------------------
    const photo = async (id: string, cookie?: string, q = "") => (await fetch(`${BASE}/api/claims/photos/${id}${q}`, { headers: cookie ? { Cookie: `klora_session=${cookie}` } : {} })).status;
    log("photo of claim 1: farm, carrier in scope, KYN, claimant with token -> 200", (await photo(c1.photoId, F.cookie)) === 200 && (await photo(c1.photoId, C.cookie)) === 200 && (await photo(c1.photoId, KYN)) === 200 && (await photo(c1.photoId, undefined, `?claim=${c1.id}&k=${c1.token}`)) === 200);
    log("photo of claim 1: branch carrier, other farm, other carrier, anonymous, wrong token -> 404", (await photo(c1.photoId, B2cookie)) === 404 && (await photo(c1.photoId, F2.cookie)) === 404 && (await photo(c1.photoId, C2.cookie)) === 404 && (await photo(c1.photoId)) === 404 && (await photo(c1.photoId, undefined, `?claim=${c1.id}&k=${c2.token}`)) === 404);
    log("photo of claim 2: branch carrier and head office see it, the claimant of claim 1 does not", (await photo(c2.photoId, B2cookie)) === 200 && (await photo(c2.photoId, C.cookie)) === 200 && (await photo(c2.photoId, undefined, `?claim=${c2.id}&k=${c1.token}`)) === 404);

    // ---- the public QR pages ------------------------------------------------------------------------------------------------------------------
    const pubs = [strip((await api(`/t/${L1}`, "GET")).text), strip((await api(`/trace/${L1}`, "GET")).text), (await api(`/api/trace/${L1}`, "GET")).text];
    const leaks = [c1.id, c1.token, ASK, INTERNAL, VISIBLE, CLOSE, "QA Claimant", mails[0], `ด้านในกล่อง ${MARK}`];
    log("/t, /trace and /api/trace still carry nothing from the case", pubs.every((t) => !leaks.some((l) => t.includes(l))), leaks.filter((l) => pubs.some((t) => t.includes(l))).join(","));
  } catch (e) {
    log("run", false, String((e as Error).stack ?? e).slice(0, 500));
  } finally {
    const all = lots.length ? await sql`SELECT id FROM claims WHERE batch_id = ANY(${lots})` : [];
    const ids = [...new Set([...claimIds, ...all.map((c) => String(c.id))])];
    if (lots.length) {
      await sql`DELETE FROM claim_photos WHERE batch_id = ANY(${lots})`;
      await sql`DELETE FROM claim_events WHERE claim_id = ANY(${ids})`;
      await sql`DELETE FROM claims WHERE batch_id = ANY(${lots})`;
    }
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
    await sql`DELETE FROM otp WHERE email = ANY(${mails.map((m) => "mail:" + m)})`;
    await sql`DELETE FROM rate_limits WHERE key LIKE ${"claim-%klora-qa.test%"}`;
    await sql`DELETE FROM rate_limits WHERE key LIKE 'claim-%:ip:%' AND (key LIKE '%:::1' OR key LIKE '%127.0.0.1' OR key LIKE '%unknown')`;
    if (emails.length) await sql`DELETE FROM users WHERE email = ANY(${emails})`;
    await cleanupQaCarriers(sql);
  }
  console.log(fails ? `${fails} failed` : "all passed");
})();
