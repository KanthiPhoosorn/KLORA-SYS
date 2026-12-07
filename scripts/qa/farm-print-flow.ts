// Chunk B (Ploy doc 5 Dec 2026, row 6): a farm may print its own QR when its carrier switches it on.
// Switch on / off (and who may switch), farm print allowed / refused, printed_role + org_code on the print, the transport
// rating still finds the carrier, a farm print does not clear the overdue reminder, cancel stays with the carrier.
// Throwaway *@klora-qa.test accounts + two QA carriers; everything it creates is removed in finally.
//   npx tsx --env-file=.env.local --tsconfig tsconfig.json scripts/qa/farm-print-flow.ts   (dev server on :3123)
import { neon } from "@neondatabase/serverless";
import { qaCarrier, cleanupQaCarriers } from "./qa-carrier";
import { todayBangkok } from "../../src/lib/evidence";
import { getSupplier, remindOverdueLots, getBatch, activePrintOf, carrierOfLot } from "../../src/lib/store";

const BASE = "http://localhost:3123"; const TS = Date.now().toString(36);
let fails = 0; const log = (n: string, ok: boolean, note = "") => { if (!ok) fails++; console.log(`${ok ? "PASS" : "FAIL"}  ${n}${note ? "  - " + note : ""}`); };
const api = async (path: string, method: string, body?: unknown, cookie?: string) => {
  const r = await fetch(BASE + path, { method, redirect: "manual", headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: `klora_session=${cookie}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json: any = {}; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, json, text, location: r.headers.get("location") };
};

(async () => {
  const sql = neon(process.env.DATABASE_URL!);
  const emails = [`qa-fp-a-${TS}@klora-qa.test`, `qa-fp-b-${TS}@klora-qa.test`]; const farmIds: string[] = []; const userIds: string[] = [];
  try {
    const today = todayBangkok();
    const ago = (d: number) => todayBangkok(new Date(Date.now() - d * 86400_000));
    const C = await qaCarrier(sql, "fp", TS, { providerType: "sorting_center" }); userIds.push(C.userId);
    const C2 = await qaCarrier(sql, "fq", TS, { providerType: "sorting_center" }); userIds.push(C2.userId);
    const link = await api("/api/carrier-links", "POST", { carrierKey: "sorting_center" }, C.cookie);
    const farm = async (tag: string, email: string) => {
      const rr = await fetch(BASE + "/api/auth/register", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ farmName: `QA FarmPrint ${tag} ${TS}`, address: "อ.แม่ริม จ.เชียงใหม่", gps: "18.91, 98.94", contactName: "QA", flowerType: "มะม่วง", email, username: `qa_fp_${tag}_${TS}`, password: "QaPassw0rd!", confirmPassword: "QaPassw0rd!", carrierLink: link.json.token }) });
      const rj = await rr.json().catch(() => ({}));
      const f = { id: rj.supplier?.id as string, cookie: /klora_session=([^;]+)/.exec(rr.headers.get("set-cookie") ?? "")?.[1] ?? "" };
      if (!f.id || !f.cookie) throw new Error(`farm sign-up failed: ${rr.status}`);
      farmIds.push(f.id);
      return f;
    };
    const A = await farm("a", emails[0]); const B = await farm("b", emails[1]);
    const ROUND = { productCategory: "fruit", productType: "มะม่วง", unit: "kg", quantity: 40, distanceKm: 300, destination: "กรุงเทพฯ", shippedWeightKg: 45, packagingItems: [] as unknown[], cutDate: today };
    const mk = async (f: { cookie: string }, over: Record<string, unknown> = {}) => (await api("/api/batches", "POST", { ...ROUND, ...over }, f.cookie)).json.id as string;
    const LA1 = await mk(A); const LA2 = await mk(A); const LA3 = await mk(A); const LA4 = await mk(A, { cutDate: ago(10) }); const LB1 = await mk(B);
    log("lots created", [LA1, LA2, LA3, LA4, LB1].every(Boolean));
    const dbFarm = async (id: string) => (await sql`SELECT can_print, carrier_org FROM suppliers WHERE id = ${id}`)[0];

    // ---- before the switch ----------------------------------------------------------------------------------------------
    log("farms start bound to the carrier with can_print empty", (await dbFarm(A.id)).carrier_org === C.orgCode && (await dbFarm(A.id)).can_print === null);
    const no = await api("/api/prints", "POST", { batchId: LA1 }, A.cookie);
    log("farm print without the right -> 403", no.status === 403, `${no.status} ${no.json.error}`);
    const labelsNo = await api(`/print/labels?ids=${LA1}`, "GET", undefined, A.cookie);
    log("/print/labels for a farm without the right redirects", labelsNo.status >= 300 && labelsNo.status < 400, String(labelsNo.status));
    log("a farm cannot switch its own right", (await api("/api/logistic/farm-print", "PATCH", { supplierId: A.id, canPrint: true }, A.cookie)).status === 403);
    await api(`/api/suppliers/${A.id}`, "PATCH", { canPrint: true, farmName: `QA FarmPrint a ${TS}` }, A.cookie);
    log("the farm profile API ignores can_print", (await dbFarm(A.id)).can_print === null);
    log("another carrier cannot switch this farm -> 404", (await api("/api/logistic/farm-print", "PATCH", { supplierId: A.id, canPrint: true }, C2.cookie)).status === 404);
    log("bad body -> 400", (await api("/api/logistic/farm-print", "PATCH", { supplierId: A.id, canPrint: "yes" }, C.cookie)).status === 400);
    log("the settings page lists the farm with its switch", ((await api("/logistic/settings", "GET", undefined, C.cookie)).text.replace(/<!-- -->/g, "")).includes(`สิทธิ์พิมพ์ QR ของ QA FarmPrint a ${TS}`));

    // ---- switch on ------------------------------------------------------------------------------------------------------------
    const on = await api("/api/logistic/farm-print", "PATCH", { supplierId: A.id, canPrint: true }, C.cookie);
    log("carrier switches the farm on", on.status === 200 && (await dbFarm(A.id)).can_print === true && (await dbFarm(B.id)).can_print === null, String(on.status));
    log("the farm got the bell notification", (await sql`SELECT 1 FROM notifications WHERE supplier_id = ${A.id} AND title = 'ผู้ขนส่งเปิดสิทธิ์พิมพ์ QR ให้แล้ว'`).length === 1);
    await api("/api/logistic/farm-print", "PATCH", { supplierId: A.id, canPrint: true }, C.cookie);
    log("switching on again sends no second notification", (await sql`SELECT 1 FROM notifications WHERE supplier_id = ${A.id} AND title = 'ผู้ขนส่งเปิดสิทธิ์พิมพ์ QR ให้แล้ว'`).length === 1);
    log("the other farm still cannot print", (await api("/api/prints", "POST", { batchId: LB1 }, B.cookie)).status === 403);

    // ---- the farm prints ------------------------------------------------------------------------------------------------------------
    const p1 = await api("/api/prints", "POST", { batchId: LA1 }, A.cookie);
    log("farm prints its own lot -> 201 with printedRole supplier and the carrier's org", p1.status === 201 && p1.json.printedRole === "supplier" && p1.json.orgCode === C.orgCode && p1.json.supplierId === A.id, `${p1.status} ${p1.json.error ?? ""}`);
    const row = (await sql`SELECT printed_role, org_code, printed_by FROM prints WHERE id = ${p1.json.id}`)[0];
    log("stored in the database", row?.printed_role === "supplier" && row?.org_code === C.orgCode);
    log("a print event was logged", (await sql`SELECT 1 FROM batch_events WHERE batch_id = ${LA1} AND action = 'print'`).length === 1);
    log("printing the same lot again -> 409", (await api("/api/prints", "POST", { batchId: LA1 }, A.cookie)).status === 409);
    log("a farm cannot print another farm's lot -> 403", (await api("/api/prints", "POST", { batchId: LB1 }, A.cookie)).status === 403);
    log("unknown lot -> 404", (await api("/api/prints", "POST", { batchId: "LOT-9911-0001" }, A.cookie)).status === 404);
    log("a lot id is required -> 404", (await api("/api/prints", "POST", { supplierId: B.id }, A.cookie)).status === 404);
    await api(`/api/batches/${LA3}`, "PATCH", { action: "cancel", reason: "บันทึกซ้ำ" }, A.cookie);
    log("a cancelled lot cannot be printed -> 409", (await api("/api/prints", "POST", { batchId: LA3 }, A.cookie)).status === 409);
    const lb = await api(`/print/labels?ids=${LA1},${LB1},${LA3}`, "GET", undefined, A.cookie);
    const qrOf = (id: string) => lb.text.includes(`t%2F${id}`); // the sheet's QR link of a label; the ids in the URL are not enough
    log("/print/labels: the farm gets its own lot only", lb.status === 200 && qrOf(LA1) && !qrOf(LB1) && !qrOf(LA3), `${lb.status} own=${qrOf(LA1)} other=${qrOf(LB1)} cancelled=${qrOf(LA3)}`);
    log("/print/labels still redirects the farm without the right", (await api(`/print/labels?ids=${LB1}`, "GET", undefined, B.cookie)).status >= 300);
    const lot = await getBatch(LA1); const pr = await activePrintOf(LA1);
    const who = await carrierOfLot(lot!, pr);
    log("the transport rating still finds the bound carrier", who?.key === C.orgCode, JSON.stringify(who));
    log("the edit of a printed lot is locked as for a carrier print", (await api(`/api/batches/${LA1}`, "PUT", { ...ROUND }, A.cookie)).status === 409);

    // ---- cancel stays with the carrier ------------------------------------------------------------------------------------------
    log("the farm cannot cancel the print -> 403", (await api(`/api/prints/${p1.json.id}`, "PATCH", { cancelled: true }, A.cookie)).status === 403);
    log("another carrier cannot cancel it -> 403", (await api(`/api/prints/${p1.json.id}`, "PATCH", { cancelled: true }, C2.cookie)).status === 403);
    const can = await api(`/api/prints/${p1.json.id}`, "PATCH", { cancelled: true }, C.cookie);
    log("the carrier cancels the farm print", can.status === 200 && !(await activePrintOf(LA1)));
    const p1b = await api("/api/prints", "POST", { batchId: LA1 }, A.cookie);
    log("the farm may print again after the carrier cancelled", p1b.status === 201);

    // ---- overdue: a farm print is not a handover ------------------------------------------------------------------------------
    const p4 = await api("/api/prints", "POST", { batchId: LA4 }, A.cookie);
    log("farm prints the overdue lot", p4.status === 201);
    await remindOverdueLots((await getSupplier(A.id))!);
    const title = `ล็อต ${LA4} เก็บเกี่ยวแล้วยังไม่ได้ส่ง`;
    log("the overdue reminder still fires after a farm print", (await sql`SELECT 1 FROM notifications WHERE supplier_id = ${A.id} AND title = ${title}`).length === 1);
    const incPage = async () => (await api("/logistic/incoming", "GET", undefined, C.cookie)).text.replace(/<!-- -->/g, "");
    let inc = await incPage();
    log("carrier incoming: ค้าง 10 วัน and พิมพ์โดยสวน shown for the lot", inc.includes("ค้าง 10 วัน") && inc.includes("พิมพ์โดยสวน"));
    const cp4 = await api("/api/prints", "POST", { supplierId: A.id, batchId: LA4 }, C.cookie);
    log("the carrier prints it too", cp4.status === 201 && !cp4.json.printedRole);
    inc = await incPage();
    log("a carrier print clears the overdue", !inc.includes("ค้าง 10 วัน"));

    // ---- public surfaces ---------------------------------------------------------------------------------------------------------
    const pub = await api(`/api/trace/${LA1}`, "GET");
    const page = (await (await fetch(`${BASE}/t/${LA1}`)).text()).replace(/<!-- -->/g, "");
    log("public trace JSON and page do not reveal who printed", !/printedRole|printed_role|supplier"/.test(pub.text) && !page.includes("พิมพ์โดยสวน"));

    // ---- switch off ----------------------------------------------------------------------------------------------------------------
    const off = await api("/api/logistic/farm-print", "PATCH", { supplierId: A.id, canPrint: false }, C.cookie);
    log("carrier switches the farm off", off.status === 200 && (await dbFarm(A.id)).can_print === false);
    log("the farm got the closed notification", (await sql`SELECT 1 FROM notifications WHERE supplier_id = ${A.id} AND title = 'ผู้ขนส่งปิดสิทธิ์พิมพ์ QR แล้ว'`).length === 1);
    const LA5 = await mk(A);
    log("farm print after switching off -> 403", (await api("/api/prints", "POST", { batchId: LA5 }, A.cookie)).status === 403);
    log("/print/labels redirects the farm again", (await api(`/print/labels?ids=${LA1}`, "GET", undefined, A.cookie)).status >= 300);
    const menuPage = (await api("/app/history", "GET", undefined, A.cookie)).text.replace(/<!-- -->/g, "");
    log("farm history page renders", menuPage.includes("ประวัติการส่งออก") && menuPage.includes(LA1));
  } catch (e) {
    log("run", false, String((e as Error).stack ?? e).slice(0, 400));
  } finally {
    // only what this run created: the QA farms' rows (by id), their users, and the two QA carriers (by their marker)
    if (farmIds.length) {
      await sql`DELETE FROM batch_events WHERE batch_id IN (SELECT id FROM batches WHERE supplier_id = ANY(${farmIds}))`;
      await sql`DELETE FROM pack_photos WHERE supplier_id = ANY(${farmIds})`;
      await sql`DELETE FROM notifications WHERE supplier_id = ANY(${farmIds})`;
      await sql`DELETE FROM prints WHERE supplier_id = ANY(${farmIds})`;
      await sql`DELETE FROM custom_entries WHERE supplier_id = ANY(${farmIds})`;
      await sql`DELETE FROM batches WHERE supplier_id = ANY(${farmIds})`;
      await sql`DELETE FROM suppliers WHERE id = ANY(${farmIds})`;
    }
    const fu = await sql`SELECT id FROM users WHERE email = ANY(${emails})`;
    const keys = [...userIds, ...fu.map((u) => String(u.id))].flatMap((id) => [`lot-photos:user:${id}`, `pack-photos:user:${id}`]);
    if (keys.length) await sql`DELETE FROM rate_limits WHERE key = ANY(${keys})`;
    await sql`DELETE FROM users WHERE email = ANY(${emails})`;
    await cleanupQaCarriers(sql);
  }
  console.log(fails ? `${fails} failed` : "all passed");
})();
