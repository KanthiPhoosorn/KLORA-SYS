// Chunk F (Ploy doc 7 Dec 2026): one account, several roles. A farm that also ships signs the same email up as a carrier
// (company or invited branch) and switches between the two views. Link, lock, landing, switch, password, reset,
// suspension per role, deleting the root, KYN never linked, linked rows cannot log in on their own, and the branch-level
// carrier bells (F4b). Throwaway *@klora-qa.test accounts and "QA ขนส่ง " carriers; QA codes are read from the otp table.
//   npx tsx --env-file=.env.local --tsconfig tsconfig.json scripts/qa/accounts-flow.ts   (dev server on :3123 or QA_BASE)
import { neon } from "@neondatabase/serverless";
import { scryptSync } from "crypto";
import { qaCarrier, cleanupQaCarriers, companyForm, mint, QA_PASSWORD } from "./qa-carrier";
import { todayBangkok } from "../../src/lib/evidence";
import { CONSENT_VERSION } from "../../src/lib/claims-meta";

const BASE = process.env.QA_BASE ?? "http://localhost:3123"; const TS = Date.now().toString(36);
let fails = 0; const log = (n: string, ok: boolean, note = "") => { if (!ok) fails++; console.log(`${ok ? "PASS" : "FAIL"}  ${n}${note ? "  - " + note : ""}`); };
type Jar = Record<string, string>;
const hdr = (jar?: Jar) => (jar && Object.keys(jar).length ? { Cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join("; ") } : {});
const eat = (r: Response, jar?: Jar) => { if (!jar) return; for (const c of r.headers.getSetCookie()) { const m = /^([^=]+)=([^;]*)/.exec(c); if (m) { if (m[2] === "" || /max-age=0/i.test(c)) delete jar[m[1]]; else jar[m[1]] = m[2]; } } };
const call = async (path: string, method: string, body?: unknown, jar?: Jar) => {
  const r = await fetch(BASE + path, { method, redirect: "manual", headers: { "Content-Type": "application/json", ...hdr(jar) }, body: body === undefined ? undefined : JSON.stringify(body) });
  eat(r, jar);
  const text = await r.text(); let json: any = {}; try { json = JSON.parse(text); } catch { /* html */ }
  return { status: r.status, json, text, headers: r.headers };
};
const sess = (cookie: string): Jar => ({ klora_session: cookie });
const PW1 = "QaPassw0rd1", PW2 = "QaPassw0rd2", PW3 = "QaPassw0rd3", PW4 = "QaPassw0rd4";
const unusable = (pw: string, row: { salt: string; password_hash: string }) => scryptSync(pw, row.salt, 64).toString("hex") !== row.password_hash;
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(80, 9)]);
const strip = (s: string) => s.replace(/<!-- -->/g, "");

(async () => {
  const sql = neon(process.env.DATABASE_URL!);
  const farmIds: string[] = []; const lots: string[] = []; const claimIds: string[] = []; const mails: string[] = [];
  const realRows = async () => JSON.stringify(await sql`SELECT id, email, username, role, supplier_id, org_code, branch_id, status, account_id, password_hash, salt FROM users WHERE email NOT LIKE '%@klora-qa.test' ORDER BY id`);
  const realBefore = await realRows();
  const ipKeys = () => sql`DELETE FROM rate_limits WHERE (key LIKE 'register:ip:%' OR key LIKE 'login:ip:%' OR key LIKE 'join:ip:%' OR key LIKE 'forgot:ip:%' OR key LIKE 'otp:ip:%' OR key LIKE 'invites:ip:%' OR key LIKE 'claim-%:ip:%') AND (key LIKE '%:::1' OR key LIKE '%127.0.0.1' OR key LIKE '%unknown')`;
  const failKeys = () => sql`DELETE FROM rate_limits WHERE key LIKE 'login:fail:qa-%' OR key LIKE 'login:acct:qa-%' OR key LIKE 'forgot:email:qa-%' OR key LIKE 'otp:email:qa-%' OR key LIKE 'invites:email:qa-%'`;
  const fresh = async () => { await ipKeys(); await failKeys(); };
  const userRows = (email: string) => sql`SELECT id, role, account_id, email, username, password_hash, salt, org_code, branch_id, supplier_id, status FROM users WHERE email = ${email} ORDER BY created_at, id`;
  const mkFarm = async (tag: string, pw = PW1, linkToken?: string) => {
    await fresh();
    const email = `qa-ac-${tag}-${TS}@klora-qa.test`;
    const jar: Jar = {};
    const r = await call("/api/auth/register", "POST", { farmName: `QA Acct ${tag} ${TS}`, address: "อ.แม่ริม จ.เชียงใหม่", gps: "18.91, 98.94", contactName: "QA", flowerType: "มะม่วง", email, username: `qa_ac_${tag}_${TS}`, password: pw, confirmPassword: pw, ...(linkToken ? { carrierLink: linkToken } : {}) }, jar);
    if (!r.json.supplier?.id) throw new Error(`farm ${tag} sign-up failed ${r.status} ${r.json.error}`);
    farmIds.push(r.json.supplier.id);
    return { email, jar, id: r.json.supplier.id as string, username: `qa_ac_${tag}_${TS}` };
  };
  const login = async (who: string, pw: string, jar: Jar = {}) => { const r = await call("/api/auth/login", "POST", { login: who, password: pw }, jar); return { ...r, jar }; };
  const KYN = mint("USR-0003"); const kynJar = sess(KYN);
  const approve = (orgCode: string) => call(`/api/logistic/companies/${orgCode}`, "PATCH", { action: "approve" }, kynJar);
  const carrierBody = (tag: string, email: string, extra: Record<string, unknown> = {}) => ({ ...companyForm(tag, TS), email, username: undefined, password: undefined, confirmPassword: undefined, ...extra });
  const bounced = (r: { status: number; text: string; headers: Headers }, to: string) => ((r.status === 307 || r.status === 308) && (r.headers.get("location") ?? "").includes(to)) || (r.text.includes("NEXT_REDIRECT") && r.text.includes(to));
  try {
    await fresh();
    const FA = await mkFarm("a");
    const FAroot = (await userRows(FA.email))[0];
    log("farm signs up: one row, account_id null (root)", FAroot.role === "supplier" && FAroot.account_id === null);

    // ===== adding the carrier role with the same email ==============================================================
    const noPw = await call("/api/auth/register-logistic", "POST", carrierBody("ac", FA.email));
    log("same email, carrier company sign-up, no password -> 409 ACCOUNT_EXISTS", noPw.status === 409 && noPw.json.code === "ACCOUNT_EXISTS", `${noPw.status} ${noPw.json.code}`);
    const wrong = await call("/api/auth/register-logistic", "POST", carrierBody("ac", FA.email, { existingPassword: "wrong-pass-1" }));
    const failCount = Number((await sql`SELECT count FROM rate_limits WHERE key = ${"login:fail:" + FA.email}`)[0]?.count ?? 0);
    log("wrong existing password -> 401 and it counts toward the login lock", wrong.status === 401 && failCount === 1 && (await userRows(FA.email)).length === 1, `${wrong.status} count=${failCount}`);
    const ok1 = await call("/api/auth/register-logistic", "POST", carrierBody("ac", FA.email, { existingPassword: PW1 }));
    const rowsA = await userRows(FA.email);
    const linked = rowsA.find((r) => r.role === "logistic")!;
    log("right password -> 201, a linked carrier row on the same account", ok1.status === 201 && rowsA.length === 2 && linked?.account_id === FAroot.id && linked?.email === FAroot.email && linked?.username === FAroot.username && !!linked?.org_code, `${ok1.status} ${ok1.json.error ?? ""}`);
    log("the linked row has an unusable random hash (not the password, not the root's)", !!linked && unusable(PW1, linked) && linked.password_hash !== FAroot.password_hash);
    await approve(ok1.json.orgCode);

    const LK = await mkFarm("lk");
    await fresh();
    const lk: number[] = [];
    for (let i = 0; i < 5; i++) lk.push((await call("/api/auth/register-logistic", "POST", carrierBody("lk", LK.email, { existingPassword: `bad-pass-${i}` }))).status);
    const lkRight = await call("/api/auth/register-logistic", "POST", carrierBody("lk", LK.email, { existingPassword: PW1 }));
    log("5 wrong existing passwords lock the email for 5 minutes (429), even the right one", lk.slice(0, 4).every((s) => s === 401) && lk[4] === 429 && lkRight.status === 429 && (await userRows(LK.email)).length === 1, `${lk.join(",")} then ${lkRight.status}`);
    await failKeys();

    // ===== login lands on the last used role, switch ==================================================================
    await fresh();
    const l1 = await login(FA.email, PW1);
    log("login with the account's email: lands on the root (farm) view", l1.status === 200 && l1.json.redirect === "/app" && l1.json.role === "supplier", `${l1.status} ${l1.json.redirect}`);
    const sw = await call("/api/auth/switch", "POST", { to: linked.id }, l1.jar);
    log("switch to the carrier view -> redirect /logistic, session re-issued", sw.status === 200 && sw.json.redirect === "/logistic" && l1.jar.klora_view === "logistic");
    const farmPageFromCarrier = await call("/app", "GET", undefined, l1.jar);
    const logisticPage = await call("/logistic", "GET", undefined, l1.jar);
    log("carrier view: /logistic opens, the farm page /app bounces to /logistic", logisticPage.status === 200 && bounced(farmPageFromCarrier, "/logistic"), `${logisticPage.status} ${farmPageFromCarrier.status}`);
    const apiFarmFromCarrier = await call("/api/batches", "POST", {}, l1.jar);
    log("carrier view: a farm-only API answers 403", apiFarmFromCarrier.status === 403, String(apiFarmFromCarrier.status));
    const swBack = await call("/api/auth/switch", "POST", { to: FAroot.id }, l1.jar);
    const carrierPageFromFarm = await call("/logistic", "GET", undefined, l1.jar);
    const apiCarrierFromFarm = await call("/api/carrier-links", "POST", { carrierKey: "sorting_center" }, l1.jar);
    log("switch back to the farm view: /logistic bounces to /app, a carrier-only API answers 403", swBack.json.redirect === "/app" && bounced(carrierPageFromFarm, "/app") && apiCarrierFromFarm.status === 403, `${carrierPageFromFarm.status} ${apiCarrierFromFarm.status}`);
    const lastCarrier = await login(FA.email, PW1, { klora_view: "logistic" });
    const lastFarm = await login(FA.email, PW1, { klora_view: "supplier" });
    const lastNone = await login(FA.email, PW1, {});
    log("login lands on the role used last (klora_view), else on the root", lastCarrier.json.redirect === "/logistic" && lastFarm.json.redirect === "/app" && lastNone.json.redirect === "/app", `${lastCarrier.json.redirect} ${lastFarm.json.redirect} ${lastNone.json.redirect}`);
    const other = await mkFarm("o");
    const otherRow = (await userRows(other.email))[0];
    await fresh();
    const jarMe = (await login(FA.email, PW1)).jar;
    const swBad = [(await call("/api/auth/switch", "POST", { to: otherRow.id }, jarMe)).status, (await call("/api/auth/switch", "POST", { to: "USR-0003" }, jarMe)).status, (await call("/api/auth/switch", "POST", { to: "" }, jarMe)).status];
    log("switch: another account's row, a KYN row, nothing -> 403; GET -> 405; signed out -> 401", swBad.every((s) => s === 403) && (await call("/api/auth/switch", "GET", undefined, jarMe)).status === 405 && (await call("/api/auth/switch", "POST", { to: FAroot.id })).status === 401, swBad.join(","));
    const farmHtml = strip((await call("/app", "GET", undefined, jarMe)).text);
    log("farm header: the switch lists the farm view and the carrier view by name", farmHtml.includes("สลับมุมมอง") && farmHtml.includes("มุมมองฟาร์ม") && farmHtml.includes("มุมมองโรงคัด/ขนส่ง") && farmHtml.includes(`QA Acct a ${TS}`) && farmHtml.includes(`QA ขนส่ง ac ${TS}`));
    const single = strip((await call("/app", "GET", undefined, (await login(other.email, PW1)).jar)).text);
    log("an account with one row shows no switch", !single.includes("สลับมุมมอง"));

    // ===== password: either view, reset ===============================================================================
    await fresh();
    const jarC = (await login(FA.email, PW1, { klora_view: "logistic" })).jar;
    const linkedHashBefore = (await userRows(FA.email)).find((r) => r.role === "logistic")!.password_hash;
    const badOld = await call("/api/auth/change-password", "POST", { oldPassword: "nope-nope-1", newPassword: PW2 }, jarC);
    const ch1 = await call("/api/auth/change-password", "POST", { oldPassword: PW1, newPassword: PW2 }, jarC);
    await fresh();
    const oldFails = await login(FA.email, PW1), newWorks = await login(FA.email, PW2);
    log("password changed from the carrier view: wrong old -> 400; old password fails, new works", badOld.status === 400 && ch1.status === 200 && oldFails.status === 401 && newWorks.status === 200, `${badOld.status} ${ch1.status} ${oldFails.status} ${newWorks.status}`);
    const after = await userRows(FA.email);
    log("only the root's hash changed; the linked row stays unusable", after.find((r) => r.role === "supplier")!.password_hash !== FAroot.password_hash && after.find((r) => r.role === "logistic")!.password_hash === linkedHashBefore);
    await fresh();
    const jarF = (await login(FA.email, PW2, { klora_view: "supplier" })).jar;
    const ch2 = await call("/api/auth/change-password", "POST", { oldPassword: PW2, newPassword: PW3 }, jarF);
    await fresh();
    log("password changed from the farm view works the same", ch2.status === 200 && (await login(FA.email, PW2)).status === 401 && (await login(FA.email, PW3)).status === 200);
    await fresh();
    const fg = await call("/api/auth/forgot", "POST", { email: FA.email });
    const code = String((await sql`SELECT code FROM otp WHERE email = ${FA.email}`)[0]?.code ?? "");
    const rs = await call("/api/auth/reset", "POST", { email: FA.email, code, password: PW4 });
    await fresh();
    log("reset by email sets the root's password: new works, old fails", fg.status === 200 && rs.status === 200 && (await login(FA.email, PW3)).status === 401 && (await login(FA.email, PW4)).status === 200, `${fg.status} ${rs.status}`);
    await fresh();
    const prof = await call("/api/profile", "PATCH", { username: `qa_ac_a2_${TS}`, email: FA.email, phone: "0899999999" }, (await login(FA.email, PW4, { klora_view: "logistic" })).jar);
    const prRows = await userRows(FA.email);
    await fresh();
    log("username edited from the carrier view changes every row of the account", prof.status === 200 && prRows.every((r) => r.username === `qa_ac_a2_${TS}`) && (await login(`qa_ac_a2_${TS}`, PW4)).status === 200);
    await call("/api/profile", "PATCH", { username: FA.username, email: FA.email, phone: "" }, (await login(FA.email, PW4)).jar);

    // ===== suspension is per role ==========================================================================================
    await fresh();
    const carrierRowId = (await userRows(FA.email)).find((r) => r.role === "logistic")!.id;
    await call(`/api/users/${carrierRowId}`, "PATCH", { status: "suspended" }, kynJar);
    const sCar = await login(FA.email, PW4, { klora_view: "logistic" });
    log("carrier role suspended: login lands on the farm view", sCar.status === 200 && sCar.json.redirect === "/app", `${sCar.status} ${sCar.json.redirect}`);
    const swSusp = await call("/api/auth/switch", "POST", { to: carrierRowId }, sCar.jar);
    log("switching to the suspended role is refused (403)", swSusp.status === 403);
    await call(`/api/users/${carrierRowId}`, "PATCH", { status: "active" }, kynJar);
    const supBefore = (await sql`SELECT status FROM suppliers WHERE id = ${FA.id}`)[0].status as string | null;
    await call(`/api/suppliers/${FA.id}`, "PATCH", { status: "suspended" }, kynJar);
    await fresh();
    const sFarm = await login(FA.email, PW4);
    log("farm suspended: the carrier role still logs in (lands on /logistic)", sFarm.status === 200 && sFarm.json.redirect === "/logistic", `${sFarm.status} ${sFarm.json.redirect}`);
    await call(`/api/users/${carrierRowId}`, "PATCH", { status: "suspended" }, kynJar);
    await fresh();
    const sBoth = await login(FA.email, PW4);
    log("both roles suspended: sign-in refused with the root's message (403)", sBoth.status === 403 && /ระงับ/.test(String(sBoth.json.error)), `${sBoth.status} ${sBoth.json.error}`);
    await call(`/api/users/${carrierRowId}`, "PATCH", { status: "active" }, kynJar);
    await call(`/api/suppliers/${FA.id}`, "PATCH", { status: supBefore ?? "active" }, kynJar);

    // ===== branch join by invite, same role twice, session proof, KYN never linked, deleting the root =====================
    await fresh();
    const C = await qaCarrier(sql, "ab", TS, { providerType: "sorting_center" });
    const FB = await mkFarm("b");
    const FBroot = (await userRows(FB.email))[0];
    const inv = await call("/api/invites", "POST", { email: FB.email }, sess(C.cookie));
    const [ivRow] = await sql`SELECT token FROM invites WHERE email = ${FB.email} AND status = 'pending'`;
    await fresh();
    const j0 = await call("/api/auth/join", "POST", { token: ivRow?.token });
    const jWrong = await call("/api/auth/join", "POST", { token: ivRow?.token, existingPassword: "wrong-pass-9" });
    const jRight = await call("/api/auth/join", "POST", { token: ivRow?.token, existingPassword: PW1 });
    const rowsB = await userRows(FB.email);
    const lb = rowsB.find((r) => r.role === "logistic");
    log("invited email with a farm account: join asks for the old password (ACCOUNT_EXISTS), wrong 401, right 201", inv.status === 201 && j0.status === 409 && j0.json.code === "ACCOUNT_EXISTS" && jWrong.status === 401 && jRight.status === 201 && jRight.json.redirect === "/logistic", `${inv.status} ${j0.status} ${jWrong.status} ${jRight.status} ${jRight.json.error ?? ""}`);
    log("the joined row sits in the inviting company and branch, linked to the farm account", lb?.account_id === FBroot.id && lb?.org_code === C.orgCode && lb?.branch_id === C.branchId && !!lb && unusable(PW1, lb));
    await fresh();
    const dup = await call("/api/auth/register-logistic", "POST", carrierBody("ab2", FB.email, { existingPassword: PW1 }));
    log("at most one row per role per account: a second carrier role -> 409, no link", dup.status === 409 && dup.json.code !== "ACCOUNT_EXISTS" && (await userRows(FB.email)).length === 2, `${dup.status} ${dup.json.error}`);

    const FC = await mkFarm("c");
    const withSession = await call("/api/auth/register-logistic", "POST", carrierBody("sess", FC.email), FC.jar);
    const FD = await mkFarm("d"), FG = await mkFarm("g");
    const otherSession = await call("/api/auth/register-logistic", "POST", carrierBody("sess2", FG.email), FD.jar);
    log("a live session on that account links without a password; another account's session does not", withSession.status === 201 && otherSession.status === 409 && otherSession.json.code === "ACCOUNT_EXISTS" && (await userRows(FC.email)).length === 2 && (await userRows(FG.email)).length === 1, `${withSession.status} ${otherSession.status} ${otherSession.json.code}`);

    // the other direction: a carrier account signs the same email up as a farm
    await fresh();
    const CR = await qaCarrier(sql, "rv", TS, { providerType: "sorting_center" });
    const farmBody = (email: string, extra: Record<string, unknown> = {}) => ({ farmName: `QA Acct rv ${TS}`, address: "อ.แม่ริม จ.เชียงใหม่", gps: "18.91, 98.94", contactName: "QA", flowerType: "มะม่วง", email, ...extra });
    const rv0 = await call("/api/auth/register", "POST", farmBody(CR.email));
    const rv1 = await call("/api/auth/register", "POST", farmBody(CR.email, { existingPassword: QA_PASSWORD }));
    const rvRows = await userRows(CR.email);
    if (rv1.json.supplier?.id) farmIds.push(rv1.json.supplier.id);
    log("a carrier account adds the farm role the same way (ACCOUNT_EXISTS, then the password links it)", rv0.status === 409 && rv0.json.code === "ACCOUNT_EXISTS" && rv1.status === 201 && rvRows.length === 2 && rvRows.some((r) => r.role === "supplier" && r.account_id === CR.userId), `${rv0.status} ${rv1.status} ${rv1.json.error ?? ""}`);
    const rvViews = strip((await call("/logistic", "GET", undefined, (await login(CR.email, QA_PASSWORD, { klora_view: "logistic" })).jar)).text);
    log("carrier header shows the switch with the farm view too", rvViews.includes("สลับมุมมอง") && rvViews.includes(`QA Acct rv ${TS}`));

    await fresh();
    const kEmail = `qa-ac-k-${TS}@klora-qa.test`;
    await call("/api/invites", "POST", { email: kEmail }, kynJar);
    const [kInv] = await sql`SELECT token FROM invites WHERE email = ${kEmail} AND status = 'pending'`;
    const kJoin = await call("/api/auth/join", "POST", { token: kInv?.token, username: `qa_ac_k_${TS}`, password: PW1, confirmPassword: PW1 });
    const kFarm = await call("/api/auth/register", "POST", { farmName: `QA Acct kynfarm ${TS}`, address: "a", gps: "1,1", contactName: "QA", flowerType: "x", email: kEmail, existingPassword: PW1, username: "x", password: PW1, confirmPassword: PW1 });
    const kLogi = await call("/api/auth/register-logistic", "POST", carrierBody("kyn", kEmail, { existingPassword: PW1 }));
    await call("/api/invites", "POST", { email: FB.email }, kynJar); // KYN invites a farm account's email
    const [kInv2] = await sql`SELECT token FROM invites WHERE email = ${FB.email} AND status = 'pending' ORDER BY invited_at DESC`;
    const kJoin2 = await call("/api/auth/join", "POST", { token: kInv2?.token, existingPassword: PW1 });
    log("KYN is never linked: a KYN email is refused as farm and as carrier; a farm email cannot join KYN", kJoin.status === 201 && kFarm.status === 409 && kFarm.json.code !== "ACCOUNT_EXISTS" && kLogi.status === 409 && kLogi.json.code !== "ACCOUNT_EXISTS" && kJoin2.status === 409 && kJoin2.json.code !== "ACCOUNT_EXISTS" && (await userRows(kEmail)).length === 1 && (await userRows(FB.email)).length === 2, `${kJoin.status} ${kFarm.status} ${kLogi.status} ${kJoin2.status}`);

    await fresh();
    const [mem0] = await sql`SELECT count(*)::int AS n FROM members WHERE lower(email) = ${FB.email.toLowerCase()}`;
    const jarFB = (await login(FB.email, PW1, { klora_view: "supplier" })).jar;
    const del = await call("/api/profile", "DELETE", { password: PW1 }, jarFB);
    const rowsAfter = await userRows(FB.email);
    const [mem1] = await sql`SELECT count(*)::int AS n FROM members WHERE lower(email) = ${FB.email.toLowerCase()}`;
    log("deleting the root: the linked row is promoted (root, same password), members kept", del.status === 200 && rowsAfter.length === 1 && rowsAfter[0].role === "logistic" && rowsAfter[0].account_id === null && rowsAfter[0].password_hash === FBroot.password_hash && Number(mem0.n) >= 1 && Number(mem1.n) === Number(mem0.n), `${del.status} members ${mem0.n}->${mem1.n}`);
    await fresh();
    const afterDel = await login(FB.email, PW1);
    log("…and that role can still log in", afterDel.status === 200 && afterDel.json.redirect === "/logistic");
    const del2 = await call("/api/profile", "DELETE", { password: PW1 }, afterDel.jar);
    const [mem2] = await sql`SELECT count(*)::int AS n FROM members WHERE lower(email) = ${FB.email.toLowerCase()}`;
    log("deleting the last row removes the account's members rows too", del2.status === 200 && (await userRows(FB.email)).length === 0 && Number(mem2.n) === 0, `members ${mem2.n}`);
    await fresh();
    const delLinked = await call("/api/profile", "DELETE", { password: PW4 }, (await login(FA.email, PW4, { klora_view: "logistic" })).jar);
    const rowsA2 = await userRows(FA.email);
    log("deleting a linked row (carrier view, the root's password) leaves the root as it was", delLinked.status === 200 && rowsA2.length === 1 && rowsA2[0].role === "supplier" && rowsA2[0].account_id === null, `${delLinked.status} ${rowsA2.length}`);

    // ===== F4b: branch-level carrier bells ==================================================================================
    await fresh();
    const bl = await call("/api/logistic/branch-link", "POST", { action: "new" }, sess(C.cookie));
    const bEmail = `qa-ac-br-${TS}@klora-qa.test`;
    const brReg = await call("/api/auth/register-branch", "POST", { token: bl.json.token, branchName: `สาขา QA ${TS}`, phone: "053000001", address: "1 หมู่ 2", province: "เชียงราย", district: "เมืองเชียงราย", subdistrict: "รอบเวียง", gps: "19.9105, 99.8406", username: `qa_ac_br_${TS}`, email: bEmail, password: QA_PASSWORD, confirmPassword: QA_PASSWORD, accept: true });
    const brJar = sess(/klora_session=([^;]+)/.exec(brReg.headers.get("set-cookie") ?? "")?.[1] ?? "");
    const [bu] = await sql`SELECT id, branch_id FROM users WHERE email = ${bEmail}`;
    await call(`/api/logistic/branches/${bu.branch_id}`, "PATCH", { action: "approve" }, sess(C.cookie));
    const clink = await call("/api/carrier-links", "POST", { carrierKey: "sorting_center" }, sess(C.cookie));
    const FE = await mkFarm("e", PW1, clink.json.token);
    const mkLot = async () => { const id = (await call("/api/batches", "POST", { productCategory: "fruit", productType: "มะม่วง", unit: "kg", quantity: 40, distanceKm: 300, destination: "กรุงเทพฯ", shippedWeightKg: 45, packagingItems: [], cutDate: todayBangkok() }, FE.jar)).json.id as string; lots.push(id); return id; };
    const L1 = await mkLot(), L2 = await mkLot();
    await sql`UPDATE batches SET branch_id = ${bu.branch_id} WHERE id = ${L2}`; // L2 belongs to the branch; L1 to the head office
    const [l1b] = await sql`SELECT branch_id FROM batches WHERE id = ${L1}`;
    const mkClaim = async (lot: string, n: number) => {
      const mail = `qa-ac-cl${n}-${TS}@klora-qa.test`; mails.push(mail);
      await ipKeys();
      await call("/api/claims/otp", "POST", { batchId: lot, phone: "0812345678", email: mail });
      const code2 = String((await sql`SELECT code FROM otp WHERE email = ${"mail:" + mail}`)[0]?.code ?? ""); const key = `qaac${TS}${n}`.padEnd(20, "x");
      const fd = new FormData(); fd.append("file", new Blob([JPG], { type: "image/jpeg" }), "p.jpg"); fd.append("kind", "box"); fd.append("batchId", lot); fd.append("upload_key", key);
      await fetch(BASE + "/api/claims/photos", { method: "POST", body: fd });
      const r = await call("/api/claims", "POST", { batchId: lot, uploadKey: key, cause: "spoiled", damagedQty: "1", damagedUnit: "กก.", description: "ช้ำ", name: "QA", phone: "0812345678", email: mail, code: code2, consent: true, consentVersion: CONSENT_VERSION });
      const id = String(r.json.id ?? ""); if (id) claimIds.push(id); return id;
    };
    const cHq = await mkClaim(L1, 1), cBr = await mkClaim(L2, 2);
    await call(`/api/claims/${cBr}/status`, "POST", { to: "reviewing" }, kynJar);
    await call(`/api/claims/${cHq}/status`, "POST", { to: "reviewing" }, kynJar);
    const bellRows = async (id: string) => (await sql`SELECT branch_id FROM notifications WHERE audience = 'org' AND org_code = ${C.orgCode} AND title LIKE ${"%" + id + "%"}`).map((r) => r.branch_id as string | null);
    const hqRows = await bellRows(cHq), brRows = await bellRows(cBr);
    log("carrier bells about a lot carry that lot's branch (new claim + status change)", hqRows.length === 2 && hqRows.every((b) => b === l1b.branch_id && b !== null) && brRows.length === 2 && brRows.every((b) => b === bu.branch_id), `hq=${hqRows.join("|")} br=${brRows.join("|")}`);
    const { getOrgNotifications, addOrgNotification } = await import("../../src/lib/store");
    await addOrgNotification(C.orgCode, { kind: "info", title: `QA company-wide ${TS}`, body: "x" });
    const hqSees = (await getOrgNotifications(C.orgCode, { hq: true, branchId: C.branchId })).map((n) => n.title);
    const brSees = (await getOrgNotifications(C.orgCode, { hq: false, branchId: bu.branch_id })).map((n) => n.title);
    const has = (list: string[], id: string) => list.some((t) => t.includes(id));
    log("head office sees every bell row of its company; the branch sees its own and company-wide ones only", has(hqSees, cHq) && has(hqSees, cBr) && has(hqSees, `QA company-wide ${TS}`) && has(brSees, cBr) && !has(brSees, cHq) && has(brSees, `QA company-wide ${TS}`));
    const brPage = strip((await call("/logistic", "GET", undefined, brJar)).text), hqPage = strip((await call("/logistic", "GET", undefined, sess(C.cookie))).text);
    log("the headers render the same scope (branch page without the head office's claim, head office page with both)", brPage.includes(cBr) && !brPage.includes(cHq) && hqPage.includes(cBr) && hqPage.includes(cHq));
    await call("/api/notifications/read", "POST", {}, brJar);
    const unreadHq = await sql`SELECT read FROM notifications WHERE audience = 'org' AND org_code = ${C.orgCode} AND title LIKE ${"%" + cHq + "%"}`;
    const unreadBr = await sql`SELECT read FROM notifications WHERE audience = 'org' AND org_code = ${C.orgCode} AND title LIKE ${"%" + cBr + "%"}`;
    log("a branch marking its bell read does not touch the head office's rows", unreadHq.every((r) => r.read !== true) && unreadBr.every((r) => r.read === true));

    // ===== nothing real touched ===============================================================================================
    log("the real users rows are byte-identical (account_id still null on all of them)", (await realRows()) === realBefore);
    log("no real row got a link", (await sql`SELECT 1 FROM users WHERE account_id IS NOT NULL AND email NOT LIKE '%@klora-qa.test'`).length === 0);
  } catch (e) {
    log("run", false, String((e as Error).stack ?? e).slice(0, 700));
  } finally {
    const cl = lots.length ? await sql`SELECT id FROM claims WHERE batch_id = ANY(${lots})` : [];
    const ids = [...new Set([...claimIds, ...cl.map((c) => String(c.id))])];
    if (lots.length) {
      await sql`DELETE FROM claim_photos WHERE batch_id = ANY(${lots})`;
      if (ids.length) await sql`DELETE FROM claim_events WHERE claim_id = ANY(${ids})`;
      await sql`DELETE FROM claims WHERE batch_id = ANY(${lots})`;
    }
    for (const id of ids) await sql`DELETE FROM notifications WHERE title LIKE ${"%" + id + "%"}`;
    await sql`DELETE FROM notifications WHERE title = ${"QA company-wide " + TS}`;
    const qaFarms = await sql`SELECT supplier_id FROM users WHERE email LIKE '%@klora-qa.test' AND supplier_id IS NOT NULL`;
    const kynFarm = await sql`SELECT id FROM suppliers WHERE farm_name = ${`QA Acct kynfarm ${TS}`}`;
    const all = [...new Set([...farmIds, ...qaFarms.map((u) => String(u.supplier_id)), ...kynFarm.map((s) => String(s.id))])];
    if (all.length) {
      await sql`DELETE FROM batch_events WHERE batch_id IN (SELECT id FROM batches WHERE supplier_id = ANY(${all}))`;
      await sql`DELETE FROM pack_photos WHERE supplier_id = ANY(${all})`;
      await sql`DELETE FROM notifications WHERE supplier_id = ANY(${all})`;
      await sql`DELETE FROM prints WHERE supplier_id = ANY(${all})`;
      await sql`DELETE FROM custom_entries WHERE supplier_id = ANY(${all})`;
      await sql`DELETE FROM batches WHERE supplier_id = ANY(${all})`;
      await sql`DELETE FROM suppliers WHERE id = ANY(${all})`;
    }
    await sql`DELETE FROM notifications WHERE audience IS NOT NULL AND org_code IN (SELECT org_code FROM logistic_orgs WHERE company LIKE 'QA ขนส่ง %')`;
    await sql`DELETE FROM invites WHERE lower(email) LIKE 'qa-ac-%@klora-qa.test'`;
    await sql`DELETE FROM members WHERE lower(email) LIKE 'qa-ac-%@klora-qa.test'`;
    await sql`DELETE FROM otp WHERE email LIKE 'qa-ac-%@klora-qa.test' OR email LIKE 'mail:qa-ac-%@klora-qa.test'`;
    await sql`DELETE FROM rate_limits WHERE key LIKE '%qa-ac-%' OR key LIKE 'claim-%klora-qa.test%'`;
    await sql`DELETE FROM users WHERE account_id IN (SELECT id FROM users WHERE email LIKE '%@klora-qa.test') OR email LIKE 'qa-ac-%@klora-qa.test'`;
    await cleanupQaCarriers(sql);
    await sql`DELETE FROM rate_limits WHERE key LIKE 'pwcheck:user:%' AND substring(key from 'pwcheck:user:(.*)') NOT IN (SELECT id FROM users)`;
    await sql`DELETE FROM rate_limits WHERE (key LIKE 'register:ip:%' OR key LIKE 'login:ip:%' OR key LIKE 'join:ip:%' OR key LIKE 'forgot:ip:%' OR key LIKE 'otp:ip:%' OR key LIKE 'invites:ip:%' OR key LIKE 'claim-%:ip:%') AND (key LIKE '%:::1' OR key LIKE '%127.0.0.1' OR key LIKE '%unknown')`;
  }
  console.log(fails ? `${fails} failed` : "all passed");
  process.exit(fails ? 1 : 0);
})();
