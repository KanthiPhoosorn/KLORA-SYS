// Chunk E (Ploy doc 5 Dec 2026): the printable case report /print/claim/[id] and the outcome block (sent to, date, result,
// amount, note). Access per role and out of scope, validation, history rows, bells, what the claimant may see.
// Throwaway *@klora-qa.test accounts, "QA ขนส่ง " carriers; QA codes read from the otp table (never mailed). Self-cleaning.
//   npx tsx --env-file=.env.local --tsconfig tsconfig.json scripts/qa/claims-report-flow.ts   (dev server on :3123)
import { neon } from "@neondatabase/serverless";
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
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(80, 9)]);

(async () => {
  const sql = neon(process.env.DATABASE_URL!);
  const farmIds: string[] = []; const lots: string[] = []; const emails: string[] = []; const claimIds: string[] = [];
  const mails = [1, 2].map((i) => `qa-rp-b${i}-${TS}@klora-qa.test`); const MARK = `QA-${TS}`;
  const clearIp = () => sql`DELETE FROM rate_limits WHERE key LIKE 'claim-%:ip:%' AND (key LIKE '%:::1' OR key LIKE '%127.0.0.1' OR key LIKE '%unknown')`;
  const mkClaim = async (lot: string, mail: string, n: number) => {
    await clearIp();
    await api("/api/claims/otp", "POST", { batchId: lot, phone: "0812345678", email: mail });
    const code = String((await sql`SELECT code FROM otp WHERE email = ${"mail:" + mail}`)[0]?.code ?? ""); const key = `qarp${TS}${n}`.padEnd(20, "x");
    let photoId = "";
    for (const kind of ["box", "product"]) {
      const fd = new FormData(); fd.append("file", new Blob([JPG], { type: "image/jpeg" }), "p.jpg"); fd.append("kind", kind); fd.append("batchId", lot); fd.append("upload_key", key);
      const r = await fetch(BASE + "/api/claims/photos", { method: "POST", body: fd }); const j = await r.json(); photoId ||= j.id;
    }
    const r = await api("/api/claims", "POST", { batchId: lot, uploadKey: key, cause: "spoiled", damagedQty: "3", damagedUnit: "กก.", description: `ช้ำเกือบครึ่งกล่อง ${MARK}`, name: "สมชาย ทดสอบ", phone: "0812345678", email: mail, code, consent: true, consentVersion: CONSENT_VERSION });
    const id = String(r.json.id ?? ""); if (id) claimIds.push(id);
    return { id, token: /\?k=([A-Za-z0-9_-]+)$/.exec(String(r.json.link ?? ""))?.[1] ?? "", photoId };
  };
  const mkFarm = async (tag: string, linkToken?: string) => {
    await sql`DELETE FROM rate_limits WHERE key LIKE 'register:ip:%' AND (key LIKE '%:::1' OR key LIKE '%127.0.0.1' OR key LIKE '%unknown')`;
    const email = `qa-rp-${tag}-${TS}@klora-qa.test`; emails.push(email);
    const rr = await fetch(BASE + "/api/auth/register", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ farmName: `QA Report ${tag} ${TS}`, address: "อ.แม่ริม จ.เชียงใหม่", gps: "18.91, 98.94", contactName: "QA", flowerType: "มะม่วง", email, username: `qa_rp_${tag}_${TS}`, password: "QaPassw0rd!", confirmPassword: "QaPassw0rd!", ...(linkToken ? { carrierLink: linkToken } : {}) }) });
    const j = await rr.json().catch(() => ({}));
    if (!j.supplier?.id) throw new Error(`farm ${tag} sign-up failed ${rr.status}`);
    farmIds.push(j.supplier.id);
    return { id: j.supplier.id as string, cookie: /klora_session=([^;]+)/.exec(rr.headers.get("set-cookie") ?? "")?.[1] ?? "", name: `QA Report ${tag} ${TS}` };
  };
  const ROUND = { productCategory: "fruit", productType: "มะม่วง", unit: "kg", quantity: 40, distanceKm: 300, destination: "กรุงเทพฯ", shippedWeightKg: 45, packagingItems: [] as unknown[], cutDate: todayBangkok() };
  const unread = async (title: string, where: "farm" | "org" | "kyn", id?: string) => (await sql`SELECT supplier_id, org_code, audience FROM notifications WHERE title = ${title}`).filter((n) => (where === "farm" ? n.supplier_id === id : where === "org" ? n.audience === "org" && n.org_code === id : n.audience === "kyn")).length;
  try {
    await clearIp();
    const C = await qaCarrier(sql, "ra", TS, { providerType: "sorting_center" });
    const C2 = await qaCarrier(sql, "rb", TS, { providerType: "sorting_center" });
    const KYN = mint("USR-0003");
    const link = await api("/api/carrier-links", "POST", { carrierKey: "sorting_center" }, C.cookie);
    const F = await mkFarm("f", link.json.token); const F2 = await mkFarm("g");
    const mkLot = async (f: { cookie: string }) => { const id = (await api("/api/batches", "POST", ROUND, f.cookie)).json.id as string; lots.push(id); return id; };
    const L1 = await mkLot(F), L3 = await mkLot(F2);
    await api("/api/prints", "POST", { supplierId: F.id, batchId: L1 }, C.cookie);
    await api(`/api/batches/${L1}`, "PATCH", { action: "receive", condition: "ok", note: `ถึงสภาพดี ${MARK}`, trackingNo: `TH${TS.toUpperCase()}RP1` }, C.cookie);
    await new Promise((r) => setTimeout(r, 1000));
    const c1 = await mkClaim(L1, mails[0], 1), c3 = await mkClaim(L3, mails[1], 3);
    log("setup: two claims (carrier lot, other farm's lot)", /^CLM-/.test(c1.id) && /^CLM-/.test(c3.id));
    const INTERNAL = `INTERNAL-${MARK}`;
    await api(`/api/claims/${c1.id}/messages`, "POST", { text: INTERNAL }, KYN);
    await api(`/api/claims/${c1.id}/status`, "POST", { to: "reviewing" }, F.cookie);
    const page = async (path: string, cookie?: string) => api(path, "GET", undefined, cookie);

    // ================= the printable report ====================================================================
    const rp = async (id: string, cookie?: string) => page(`/print/claim/${id}`, cookie);
    const rF = await rp(c1.id, F.cookie), rC = await rp(c1.id, C.cookie), rK = await rp(c1.id, KYN);
    log("report opens for the farm, the lot's carrier and KYN", rF.status === 200 && rC.status === 200 && rK.status === 200 && [rF, rC, rK].every((r) => r.text.includes("รายงานเคลมสินค้า")), `${rF.status} ${rC.status} ${rK.status}`);
    const nf = [await rp(c1.id, F2.cookie), await rp(c1.id, C2.cookie), await rp(c1.id), await rp(c3.id, F.cookie), await rp(c3.id, C.cookie), await rp("CLM-9911-0001", KYN)];
    log("out of scope, anonymous and unknown case -> not found (404)", nf.every((r) => r.status === 404 && !r.text.includes("รายงานเคลมสินค้า")), nf.map((r) => r.status).join(","));
    const t = strip(rC.text);
    log("report: case number, lot, product, farm, carrier, status", [c1.id, L1, "มะม่วง", F.name, C.company, "กำลังตรวจ"].every((x) => t.includes(x)));
    log("report: the facts box, source labels, receipt details", ["ก่อนหรือหลังขนส่งรับของ", "ผู้ผลิตแจ้ง", "บันทึกโดยผู้ขนส่ง", "เวลาจากระบบ", "ผู้แจ้งเคลม", `ถึงสภาพดี ${MARK}`, `TH${TS.toUpperCase()}RP1`, "พิมพ์ฉลาก QR"].every((x) => t.includes(x)));
    log("report: claimant name and phone, email masked", t.includes("สมชาย ทดสอบ") && t.includes("0812345678") && t.includes("q***@klora-qa.test") && !t.includes(mails[0]));
    log("report: the claimant's statement and the claim photos", t.includes(`ช้ำเกือบครึ่งกล่อง ${MARK}`) && t.includes(`/api/claims/photos/${c1.photoId}`) && t.includes("คำชี้แจงของผู้แจ้ง"));
    log("report: staff-only messages are included and labelled as internal", t.includes(INTERNAL) && t.includes("เฉพาะผู้เกี่ยวข้อง ผู้แจ้งไม่เห็น") && t.includes("ข้อความภายในของผู้เกี่ยวข้อง"));
    log("report: outcome block, footer with print time and สร้างจาก Corta, A4 page rule", t.includes("ผลการเคลม") && t.includes("พิมพ์เมื่อ") && t.includes("สร้างจาก Corta") && t.includes("size: A4"));
    const cases = [await page(`/app/claims/${c1.id}`, F.cookie), await page(`/logistic/claims/${c1.id}`, C.cookie), await page(`/kyn/claims/${c1.id}`, KYN)];
    log("case page: ดาวน์โหลด PDF button (farm, carrier, KYN) opening the report", cases.every((r) => { const x = strip(r.text); return x.includes("ดาวน์โหลด PDF") && x.includes(`/print/claim/${c1.id}`); }));

    // ================= outcome: who, validation ==========================================================================
    const oc = (id: string, cookie: string | undefined, body: unknown) => api(`/api/claims/${id}/outcome`, "POST", body, cookie);
    const today = todayBangkok();
    const good = { sentTo: "insurer", sentAt: today, outcome: "pending", outcomeAmount: "0", outcomeNote: `รอบริษัทประกันตอบกลับ ${MARK}` };
    log("outcome: the farm -> 403, other farm / other carrier -> 403, anonymous 401, unknown case 404", (await oc(c1.id, F.cookie, good)).status === 403 && (await oc(c1.id, F2.cookie, good)).status === 403 && (await oc(c1.id, C2.cookie, good)).status === 403 && (await oc(c3.id, C.cookie, good)).status === 403 && (await oc(c1.id, undefined, good)).status === 401 && (await oc("CLM-9911-0001", KYN, good)).status === 404);
    const bad = async (over: Record<string, unknown>) => (await oc(c1.id, C.cookie, { ...good, ...over })).status;
    const results = [await bad({ outcomeAmount: "-5" }), await bad({ outcomeAmount: -1 }), await bad({ outcomeAmount: "abc" }), await bad({ outcomeAmount: "12.345" }), await bad({ outcomeAmount: "1e3" }), await bad({ outcomeAmount: "100000001" })];
    log("outcome: bad amounts (negative, text, 3 decimals, exponent, too big) -> 400", results.every((s) => s === 400), results.join(","));
    const dates = [await bad({ sentAt: "2026-13-40" }), await bad({ sentAt: "07/12/2026" }), await bad({ sentAt: "2999-01-01" }), await bad({ sentAt: "2020-01-01" })];
    log("outcome: bad dates (not a date, wrong format, future, before the claim) -> 400", dates.every((s) => s === 400), dates.join(","));
    const others = [await bad({ outcome: "won" }), await bad({ sentTo: "bank" }), await bad({ sentTo: "other", sentToText: " " }), await bad({ sentTo: "other", sentToText: "ก".repeat(61) }), await bad({ outcomeNote: "ก".repeat(501) })];
    log("outcome: bad result, bad recipient, other without text, long text, long note -> 400", others.every((s) => s === 400), others.join(","));
    const [still] = await sql`SELECT sent_to, outcome, outcome_amount FROM claims WHERE id = ${c1.id}`;
    log("refused calls changed nothing and wrote no history", still.sent_to === null && still.outcome === null && (await sql`SELECT 1 FROM claim_events WHERE claim_id = ${c1.id} AND action = 'outcome'`).length === 0);

    // ================= outcome: save, history, bells ================================================================================
    const s1 = await oc(c1.id, C.cookie, good);
    const [row1] = await sql`SELECT sent_to, sent_at, outcome, outcome_amount, outcome_note FROM claims WHERE id = ${c1.id}`;
    log("carrier saves (insurer, today, pending, 0 baht, note) -> 200", s1.status === 200 && s1.json.changed === true && row1.sent_to === "บริษัทประกัน" && row1.sent_at === today && row1.outcome === "pending" && row1.outcome_amount === 0 && row1.outcome_note === `รอบริษัทประกันตอบกลับ ${MARK}`, `${s1.status} ${s1.json.error ?? ""}`);
    const ev1 = await sql`SELECT actor_role, detail FROM claim_events WHERE claim_id = ${c1.id} AND action = 'outcome' ORDER BY at`;
    log("one outcome event with before and after, by the carrier", ev1.length === 1 && ev1[0].actor_role === "logistic" && (ev1[0].detail as any).before.outcome === null && (ev1[0].detail as any).after.outcome === "pending" && (ev1[0].detail as any).after.sentTo === "บริษัทประกัน");
    const T = `${c1.id} บันทึกผลการเคลม`;
    log("bells: farm + KYN, not the carrier (the actor)", (await unread(T, "farm", F.id)) === 1 && (await unread(T, "kyn")) === 1 && (await unread(T, "org", C.orgCode)) === 0);
    log("bell text carries no amount or note", !(await sql`SELECT body FROM notifications WHERE title = ${T}`).some((n) => /บาท|รอบริษัท/.test(String(n.body))));
    log("saving the same values again changes nothing (no event, no bell)", (await oc(c1.id, C.cookie, good)).json.changed === false && (await sql`SELECT 1 FROM claim_events WHERE claim_id = ${c1.id} AND action = 'outcome'`).length === 1 && (await unread(T, "kyn")) === 1);
    const s2 = await oc(c1.id, KYN, { sentTo: "other", sentToText: "บริษัท QA ประกัน", sentAt: today, outcome: "partial", outcomeAmount: 1250.5, outcomeNote: `จ่ายบางส่วน ${MARK}` });
    const [row2] = await sql`SELECT sent_to, outcome, outcome_amount FROM claims WHERE id = ${c1.id}`;
    log("KYN saves another result (other + free text, partial, 1,250.50) -> 200", s2.status === 200 && row2.sent_to === "อื่นๆ: บริษัท QA ประกัน" && row2.outcome === "partial" && row2.outcome_amount === 1250.5);
    log("bells for KYN's save: farm + the carrier company, not KYN", (await unread(T, "farm", F.id)) === 2 && (await unread(T, "org", C.orgCode)) === 1 && (await unread(T, "kyn")) === 1);
    const hist = strip((await page(`/kyn/claims/${c1.id}`, KYN)).text);
    const hp = hist.slice(hist.indexOf("ประวัติการแก้ไข"));
    log("edit history: both saves with role, before → after", (hp.match(/บันทึกผลการเคลม/g) ?? []).length >= 2 && hp.includes("ผล: รอผล → อนุมัติบางส่วน") && hp.includes("ผล: - → รอผล") && hp.includes("KYN") && hp.includes("ผู้ขนส่ง"));
    const farmView = strip((await page(`/app/claims/${c1.id}`, F.cookie)).text), carrierView = strip((await page(`/logistic/claims/${c1.id}`, C.cookie)).text), kynView = strip((await page(`/kyn/claims/${c1.id}`, KYN)).text);
    log("case page: farm reads the outcome only; carrier and KYN get the form", farmView.includes("อนุมัติบางส่วน") && farmView.includes("1,250.5 บาท") && !farmView.includes('aria-label="ส่งเรื่องให้"') && carrierView.includes('aria-label="ส่งเรื่องให้"') && kynView.includes('aria-label="ส่งเรื่องให้"'));
    const rep2 = strip((await rp(c1.id, F.cookie)).text);
    log("report: outcome block filled in", rep2.includes("อื่นๆ: บริษัท QA ประกัน") && rep2.includes("อนุมัติบางส่วน") && rep2.includes("1,250.5 บาท") && rep2.includes(`จ่ายบางส่วน ${MARK}`));

    // ================= claimant sees only the result ==========================================================================
    const cp = strip((await page(`/claim/${c1.id}?k=${c1.token}`)).text);
    log("claimant page: shows ผล (อนุมัติบางส่วน) only", cp.includes("ผลการเคลม") && cp.includes("อนุมัติบางส่วน"));
    log("claimant page: no amount, note, recipient, date, internal text", !/1,250|1250/.test(cp) && !cp.includes(`จ่ายบางส่วน ${MARK}`) && !cp.includes("บริษัท QA ประกัน") && !cp.includes("บริษัทประกัน") && !cp.includes(INTERNAL) && !cp.includes("บาท"));
    const cp3 = strip((await page(`/claim/${c3.id}?k=${c3.token}`)).text);
    log("a case with no outcome yet shows no ผลการเคลม on the claimant page", !cp3.includes("ผลการเคลม"));
    const pubs = [strip((await page(`/t/${L1}`)).text), strip((await page(`/trace/${L1}`)).text), (await page(`/api/trace/${L1}`)).text];
    log("/t, /trace and /api/trace carry nothing from the case or the outcome", pubs.every((x) => ![c1.id, "อนุมัติบางส่วน", "1,250", INTERNAL, "บริษัท QA ประกัน"].some((l) => x.includes(l))));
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
    await clearIp();
    if (emails.length) await sql`DELETE FROM users WHERE email = ANY(${emails})`;
    await cleanupQaCarriers(sql);
  }
  console.log(fails ? `${fails} failed` : "all passed");
  process.exit(fails ? 1 : 0);
})();
