// The easier location and date fields (P'Ploy, 12 Dec 2026: "customers find the พิกัด box hard"), in a real
// browser with real touch and mouse events:
//   farm sign-up at phone width — no pin → can't go on; location permission denied → a Thai message; a pasted
//   Google Maps link becomes a pin; a short link says to use the map; the map opens at the typed ตำบล; the pin
//   stays in the middle while a finger drags the map; pinch and the zoom buttons change the zoom; zoomed too far
//   out → "ใช้ตำแหน่งนี้" waits; "ใช้ตำแหน่งปัจจุบัน" with permission fills the pin and names the ตำบล.
//   a QA farm's lot form on a computer — a click on a date opens our Thai calendar (popup; a sheet on a phone), วันนี้ / เมื่อวาน set it
//   in one click, the recipient pin field; farm settings show the farm's pin on a small map.
// Nothing is submitted except the QA farm's own sign-up through the API, removed at the end.
//   npx tsx --env-file=.env.local --tsconfig tsconfig.json scripts/qa/location-date-ui.ts   (dev server on :3123)
import puppeteer, { type Page } from "puppeteer-core";
import { neon } from "@neondatabase/serverless";

const BASE = "http://localhost:3123"; const TS = Date.now().toString(36); const EMAIL = `qa-loc-${TS}@klora-qa.test`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let fails = 0; const log = (n: string, ok: boolean, note = "") => { if (!ok) fails++; console.log(`${ok ? "PASS" : "FAIL"}  ${n}${note ? "  — " + note : ""}`); };
const text = (p: Page) => p.evaluate("document.body.innerText") as Promise<string>;
const waitText = (p: Page, t: string, ms = 10000) => p.waitForFunction(`document.body.innerText.includes(${JSON.stringify(t)})`, { timeout: ms }).then(() => true, () => false);
/** the middle of the visible button / link with this text (inside `scope`) */
async function spot(p: Page, t: string, scope = "body"): Promise<{ x: number; y: number } | null> {
  return p.evaluate(`(() => {
    const e = Array.from(document.querySelector(${JSON.stringify(scope)}).querySelectorAll("button, a")).find((b) => b.innerText.replace(/\\s+/g, " ").includes(${JSON.stringify(t)}) && b.getBoundingClientRect().width > 0);
    if (!e) return null; e.scrollIntoView({ block: "center", behavior: "instant" });
    const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })()`) as Promise<{ x: number; y: number } | null>;
}
async function tap(p: Page, t: string, scope = "body", mouse = false) {
  const s = await spot(p, t, scope);
  if (!s) throw new Error(`no button "${t}"`);
  await sleep(150);
  if (mouse) await p.mouse.click(s.x, s.y); else await p.touchscreen.tap(s.x, s.y);
  await sleep(250);
}
/** a paste: the whole text arrives at once */
const paste = (p: Page, placeholder: string, v: string) => p.evaluate(`(() => { const el = document.querySelector('input[placeholder="${placeholder}"]'); el.focus();
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event("input", { bubbles: true })); })()`);
const typeInto = async (p: Page, placeholder: string, v: string) => { await p.click(`input[placeholder="${placeholder}"]`, { count: 3 }); await p.type(`input[placeholder="${placeholder}"]`, v); };
const tileZoom = (p: Page) => p.evaluate(`Math.max(0, ...Array.from(document.querySelectorAll('[role="dialog"] img')).map((i) => Number((/tile\\.openstreetmap\\.org\\/(\\d+)\\//.exec(i.src) || [])[1] || 0)))`) as Promise<number>;
const tilesLoaded = (p: Page) => p.waitForFunction(`Array.from(document.querySelectorAll('[role="dialog"] img')).filter((i) => i.src.includes("tile.openstreetmap.org") && i.complete && i.naturalWidth > 0).length >= 2`, { timeout: 20000 }).then(() => true, () => false);
const pickerCoords = async (p: Page) => {
  const t = (await p.evaluate(`(document.querySelector('[role="dialog"] p.tabular-nums') || {}).textContent || ""`)) as string;
  const [la, ln] = t.split(",").map(Number); return { la, ln, t };
};
const fieldCoords = async (p: Page) => {
  const t = (await p.evaluate(`(document.querySelector('[data-location-field] p.tabular-nums') || {}).textContent || ""`)) as string;
  const [la, ln] = t.split(",").map(Number); return { la, ln, t };
};
async function touchDrag(p: Page, from: { x: number; y: number }, dx: number, dy: number) {
  await p.touchscreen.touchStart(from.x, from.y);
  for (let i = 1; i <= 8; i++) await p.touchscreen.touchMove(from.x + (dx * i) / 8, from.y + (dy * i) / 8);
  await p.touchscreen.touchEnd();
  await sleep(300);
}
async function pinchOut(p: Page, c: { x: number; y: number }) {
  const cdp = await p.createCDPSession();
  const pts = (d: number) => [{ x: c.x - d, y: c.y, id: 1 }, { x: c.x + d, y: c.y, id: 2 }];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: pts(20) });
  for (let d = 30; d <= 110; d += 10) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: pts(d) });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
  await sleep(400);
}
const mapBox = async (p: Page) => (await (await p.$('[role="dialog"] [data-map]'))!.boundingBox())!;
async function toFarmStep(p: Page) {
  await p.goto(`${BASE}/register`, { waitUntil: "networkidle0" });
  await typeInto(p, "กรอกชื่อผู้ใช้ของคุณ", `qa_loc_${TS}`);
  await typeInto(p, "example@gmail.com", EMAIL);
  await typeInto(p, "สร้างรหัสผ่านของคุณ", "QaPassw0rd!");
  await typeInto(p, "ยืนยันรหัสผ่านของคุณ", "QaPassw0rd!");
  await tap(p, "ถัดไป");
  return waitText(p, "ปักหมุดบนแผนที่");
}
const bangkokDay = (days = 0) => new Date(Date.now() + days * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok" });
const TH_SHORT = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
const isoShiftMonth = (iso: string, n: number) => { const [y, m] = iso.split("-").map(Number); const t = new Date(Date.UTC(y, m - 1 + n, 1)); return t.toISOString().slice(0, 10); };
const thaiLong = (iso: string) => { const [y, m, d] = iso.split("-").map(Number); return `${d} ${TH_SHORT[m - 1]} ${y + 543}`; };

(async () => {
  const sql = neon(process.env.DATABASE_URL!);
  const b = await puppeteer.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true });
  const errs: string[] = [];
  const watch = (p: Page) => { p.on("pageerror", (e) => errs.push(String(e).slice(0, 160))); p.on("console", (m) => { if (m.type() === "error" && !/tile\.openstreetmap|Failed to load resource/.test(m.text())) errs.push(m.text().slice(0, 160)); }); };
  let supId = "";
  try {
    // ---- 1. farm sign-up on a phone, location permission DENIED -------------------------------------------
    const c1 = await b.createBrowserContext();
    const p = await c1.newPage(); await p.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true }); watch(p);
    const cdp = await p.createCDPSession();
    await cdp.send("Browser.setPermission", { permission: { name: "geolocation" }, setting: "denied", origin: BASE });
    log("sign-up step 2 shows the two location buttons", await toFarmStep(p) && (await text(p)).includes("ใช้ตำแหน่งปัจจุบัน"));
    log("no made-up coordinates in the field", !(await p.evaluate(`document.body.innerHTML.includes("12.2222")`)));
    await tap(p, "ถัดไป");
    log("no pin → can't go on, says to pin the farm", await waitText(p, "กรุณาปักหมุดที่ตั้งแหล่งผลิต"));
    await tap(p, "ใช้ตำแหน่งปัจจุบัน");
    log("location denied → a Thai message, not silence", await waitText(p, "ยังไม่ได้อนุญาตให้ใช้ตำแหน่ง"));
    await paste(p, "หรือวางพิกัด / ลิงก์ Google Maps ตรงนี้", "https://maps.app.goo.gl/AbCdEf123");
    log("a short Google Maps link on the public sign-up → use the map instead", await waitText(p, "ลิงก์แบบย่อของ Google Maps ใช้ในหน้านี้ไม่ได้"));
    await paste(p, "หรือวางพิกัด / ลิงก์ Google Maps ตรงนี้", "https://www.google.com/maps/@19.90860,99.83250,16z");
    await sleep(600);
    const pasted = await fieldCoords(p);
    log("a pasted Google Maps link becomes a pin with the ตำบล named", pasted.t === "19.90860, 99.83250" && /ใกล้ ต\./.test(await text(p)), `${pasted.t} | ${(await text(p)).match(/ใกล้ [^\n]+/)?.[0] ?? ""}`);
    const sx = (await p.evaluate("document.documentElement.scrollWidth - innerWidth")) as number;
    log("no sideways scroll at 390 px", sx <= 1, `${sx}px`);

    // move the pin: the map moves under a pin fixed in the middle
    await tap(p, "ย้ายหมุด");
    await p.waitForSelector('[role="dialog"][aria-label="ปักหมุดที่ตั้งแหล่งผลิต"]', { timeout: 8000 });
    const t1 = await tilesLoaded(p);
    const before = await pickerCoords(p);
    log("picker opens at the pin, full screen, with tiles", t1 && before.t === "19.90860, 99.83250" && ((await p.evaluate(`(() => { const r = document.querySelector('[role="dialog"]').getBoundingClientRect(); return r.width >= 389 && r.height >= 800; })()`)) as boolean), before.t);
    const mb = await mapBox(p);
    await touchDrag(p, { x: mb.x + mb.width / 2, y: mb.y + mb.height / 2 }, -80, -60); // finger up-left → the place moves to the south-east of the pin
    const after = await pickerCoords(p);
    log("a finger drag moves the map under the pin (east and south)", after.ln > before.ln && after.la < before.la, after.t);
    const z0 = await tileZoom(p);
    await pinchOut(p, { x: mb.x + mb.width / 2, y: mb.y + mb.height / 2 });
    const z1 = await tileZoom(p);
    log("two-finger pinch zooms in", z1 > z0, `${z0} → ${z1}`);
    for (let i = 0; i < 8; i++) await p.click('[role="dialog"] button[aria-label="ซูมออก"]');
    await sleep(400);
    const farOut = (await p.evaluate(`Array.from(document.querySelectorAll('[role="dialog"] button')).find((b) => b.innerText.includes("ใช้ตำแหน่งนี้")).disabled`)) as boolean;
    log("zoomed far out → asks to zoom in before using the spot", farOut && (await text(p)).includes("ซูมเข้าใกล้อีกนิด"));
    for (let i = 0; i < 6; i++) await p.click('[role="dialog"] button[aria-label="ซูมเข้า"]');
    await sleep(500);
    const ready = await pickerCoords(p);
    await tap(p, "ใช้ตำแหน่งนี้", '[role="dialog"]');
    const moved = await fieldCoords(p);
    log("ใช้ตำแหน่งนี้ → the field takes the middle of the map", !(await p.$('[role="dialog"]')) && moved.t === ready.t && moved.t !== pasted.t, `${moved.t}`);

    // ---- 2. same form, location ALLOWED, address typed first -----------------------------------------------
    const c2 = await b.createBrowserContext();
    await c2.overridePermissions(BASE, ["geolocation"]);
    const q = await c2.newPage(); await q.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true }); watch(q);
    await q.setGeolocation({ latitude: 18.7883, longitude: 98.9853, accuracy: 25 });
    await toFarmStep(q);
    await typeInto(q, "123 ต.ท่าสุด อ.เมือง จ.เชียงราย", "55 หมู่ 2 ต.ท่าสุด อ.เมืองเชียงราย จ.เชียงราย");
    await tap(q, "ปักหมุดบนแผนที่");
    await q.waitForSelector('[role="dialog"]', { timeout: 8000 });
    await tilesLoaded(q);
    await sleep(800);
    const atAddr = await pickerCoords(q);
    log("no pin yet → the map opens at the typed ตำบล (not all of Thailand)", Math.abs(atAddr.la - 20.08) < 0.05 && Math.abs(atAddr.ln - 99.88) < 0.05 && (await text(q)).includes("ท่าสุด"), atAddr.t);
    await q.click('[role="dialog"] button[aria-label="ปิด"]');
    await sleep(300);
    await tap(q, "ใช้ตำแหน่งปัจจุบัน");
    await sleep(800);
    const here = await fieldCoords(q);
    log("ใช้ตำแหน่งปัจจุบัน → pin + map preview + ตำบล name", here.t === "18.78830, 98.98530" && /ใกล้ [^\n]*เชียงใหม่/.test(await text(q)) && !!(await q.$('[data-location-field] img')), `${here.t} | ${(await text(q)).match(/ใกล้ [^\n]+/)?.[0] ?? ""}`);
    log("the bad-coordinate error is gone once pinned", !(await text(q)).includes("กรุณาปักหมุดที่ตั้งแหล่งผลิต"));

    // ---- 3. a QA farm on a computer: lot form dates, recipient pin, farm settings ----------------------------
    const reg = await fetch(BASE + "/api/auth/register", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
      farmName: `QA Loc Farm ${TS}`, address: "อ.แม่ริม จ.เชียงใหม่", gps: "18.91, 98.94", contactName: "QA", flowerType: "กุหลาบ",
      flowerTypes: [{ category: "flower", type: "กุหลาบ", varieties: ["แดง"] }],
      email: EMAIL, username: "qa_loc_" + TS, password: "QaPassw0rd!", confirmPassword: "QaPassw0rd!" }) });
    const cookie = /klora_session=([^;]+)/.exec(reg.headers.get("set-cookie") || "")?.[1];
    supId = (await reg.json()).supplier?.id ?? "";
    log("QA farm registered", reg.status === 201 && !!cookie && !!supId, `${reg.status}`);
    if (!cookie) throw new Error("no QA farm");
    const c3 = await b.createBrowserContext();
    await c3.setCookie({ name: "klora_session", value: cookie, domain: "localhost", path: "/" });
    const d = await c3.newPage(); await d.setViewport({ width: 1280, height: 900 }); watch(d);
    await d.goto(`${BASE}/app/new`, { waitUntil: "networkidle0" });
    /** the middle of the date field under a label (the button that opens the calendar) */
    const dateAt = (pg: Page) => pg.evaluate(`(() => {
      const l = Array.from(document.querySelectorAll("label")).find((x) => /^วันที่(ตัด|เก็บ)/.test(x.textContent.trim()));
      const i = l && l.parentElement.querySelector('button[aria-haspopup="dialog"]'); if (!i) return null; i.scrollIntoView({ block: "center", behavior: "instant" });
      const r = i.getBoundingClientRect(); return { x: r.left + 40, y: r.top + r.height / 2 };
    })()`) as Promise<{ x: number; y: number } | null>;
    const calText = (pg: Page) => pg.evaluate(`(document.querySelector("[data-thai-calendar]") || {}).innerText || ""`) as Promise<string>;
    const dayAt = (pg: Page, iso: string) => pg.evaluate(`(() => { const e = document.querySelector('[data-thai-calendar] [data-day="${iso}"]'); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, off: e.getAttribute("aria-disabled") === "true" }; })()`) as Promise<{ x: number; y: number; off: boolean } | null>;
    const TH_FULL = ["มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน", "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"];
    const title = (iso: string) => { const [y, m] = iso.split("-").map(Number); return `${TH_FULL[m - 1]} ${y + 543}`; };
    const cutBox = await dateAt(d);
    if (!cutBox) throw new Error("no cut-date field");
    await d.mouse.click(cutBox.x, cutBox.y);
    await sleep(300);
    const cal0 = await calText(d);
    log("a click on the date opens our Thai calendar (this month, พ.ศ., Thai weekdays)", cal0.includes(title(bangkokDay())) && /อา\s+จ\s+อ\s+พ\s+พฤ\s+ศ\s+ส/.test(cal0), cal0.split("\n").slice(0, 2).join(" "));
    const tmr = await dayAt(d, bangkokDay(1));
    log("cut date: tomorrow can't be picked", !tmr || tmr.off);
    const yday = bangkokDay(-1);
    const yd = (await dayAt(d, yday))!;
    await d.mouse.click(yd.x, yd.y);
    await sleep(300);
    log("picking a day fills the field in Thai and closes the calendar", (await text(d)).includes(thaiLong(yday)) && !(await d.$("[data-thai-calendar]")), thaiLong(yday));
    await d.mouse.click(cutBox.x, cutBox.y);
    await sleep(300);
    await d.click('[data-thai-calendar] button[aria-label="เดือนก่อนหน้า"]');
    await sleep(200);
    log("‹ shows the month before", (await calText(d)).includes(title(isoShiftMonth(yday, -1))), (await calText(d)).split("\n")[0]);
    await d.evaluate(`Array.from(document.querySelectorAll("[data-thai-calendar] button")).find((b) => /[0-9]{4}/.test(b.innerText) && !b.dataset.day).click()`);
    await sleep(200);
    const yearsView = await calText(d);
    await d.evaluate(`Array.from(document.querySelectorAll("[data-thai-calendar] button")).find((b) => b.innerText.trim() === "มกราคม").click()`);
    await sleep(200);
    log("the title opens months + พ.ศ. year; a month jumps there", yearsView.includes("พ.ศ.") && yearsView.includes("กรกฎาคม") && (await calText(d)).includes("มกราคม"), (await calText(d)).split("\n")[0]);
    await d.keyboard.press("Escape");
    await sleep(200);
    log("Esc closes it and the keyboard is back on the field", !(await d.$("[data-thai-calendar]")) && ((await d.evaluate(`document.activeElement && document.activeElement.getAttribute("aria-haspopup")`)) === "dialog"));
    await d.keyboard.press("Backspace");
    await sleep(200);
    log("Backspace on the field clears the date", !(await text(d)).includes(thaiLong(yday)));

    // a phone: the calendar comes up from the bottom; real finger taps
    const ph = await c3.newPage(); await ph.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true }); watch(ph);
    await ph.goto(`${BASE}/app/new`, { waitUntil: "networkidle0" });
    const pb = (await dateAt(ph))!;
    await ph.touchscreen.tap(pb.x, pb.y);
    await sleep(400);
    const sheetBox = (await ph.evaluate(`(() => { const r = document.querySelector("[data-thai-calendar]").getBoundingClientRect(); return { w: r.width, bottom: r.bottom, h: innerHeight }; })()`)) as { w: number; bottom: number; h: number };
    const pd = (await dayAt(ph, yday))!;
    await ph.touchscreen.tap(pd.x, pd.y);
    await sleep(400);
    log("phone: a sheet from the bottom, a finger tap on a day fills the field", sheetBox.w >= 389 && Math.abs(sheetBox.bottom - sheetBox.h) <= 1 && (await text(ph)).includes(thaiLong(yday)) && !(await ph.$("[data-thai-calendar]")), JSON.stringify(sheetBox));
    log("phone: no sideways scroll", ((await ph.evaluate("document.documentElement.scrollWidth - innerWidth")) as number) <= 1);
    await ph.close();
    await tap(d, "เมื่อวาน", "body", true);
    const chips = (await d.evaluate(`Array.from(document.querySelectorAll("button")).map((b) => b.innerText.trim()).filter((t) => ["วันนี้", "เมื่อวาน", "พรุ่งนี้"].includes(t))`)) as string[];
    log("quick days: cut date วันนี้ + เมื่อวาน, ship date วันนี้ + พรุ่งนี้", chips.filter((c) => c === "วันนี้").length === 2 && chips.includes("เมื่อวาน") && chips.includes("พรุ่งนี้"), chips.join(","));
    const order = (await d.evaluate(`(() => { const f = document.querySelector('[data-location-field]'); return f ? Array.from(f.querySelectorAll("button")).map((b) => b.innerText.trim()).slice(0, 2) : []; })()`)) as string[];
    log("recipient pin: the map first (where you stand is not the recipient)", order[0] === "ปักหมุดบนแผนที่" && order[1] === "ใช้ตำแหน่งปัจจุบัน", order.join(" | "));
    await d.evaluate(`document.querySelector('[data-location-field] input').scrollIntoView({ block: "center", behavior: "instant" })`);
    await d.click('[data-location-field] input');
    await d.keyboard.type("13.7367, 100.5602");
    await sleep(800);
    log("typed recipient coordinates → pin preview near คลองเตย", /ใกล้ แขวงคลองเตย/.test(await text(d)), (await text(d)).match(/ใกล้ [^\n]+/)?.[0] ?? "");
    await d.goto(`${BASE}/app/farm`, { waitUntil: "networkidle0" });
    const farm = await d.evaluate(`(() => { const f = document.querySelector('[data-location-field]'); return f ? f.innerText : ""; })()`) as string;
    log("farm settings: the farm's pin on a small map, ย้ายหมุด to change", farm.includes("18.91000, 98.94000") && farm.includes("ย้ายหมุด") && !(await text(d)).includes("google.com/maps"), farm.replace(/\s+/g, " ").slice(0, 90));
    await tap(d, "ย้ายหมุด", "body", true);
    await d.waitForSelector('[role="dialog"]', { timeout: 8000 });
    await tilesLoaded(d);
    const db0 = await mapBox(d);
    const zA = await tileZoom(d);
    await d.mouse.move(db0.x + db0.width / 2, db0.y + db0.height / 2);
    await d.mouse.wheel({ deltaY: -120 });
    await sleep(500);
    log("mouse wheel zooms the map on a computer", (await tileZoom(d)) > zA, `${zA} → ${await tileZoom(d)}`);
    await d.keyboard.press("Escape");
    await sleep(200);
    log("Esc closes the map, nothing saved", !(await d.$('[role="dialog"]')));
    log("no page errors", errs.length === 0, errs.slice(0, 3).join(" | "));
  } catch (e) {
    log("run", false, String((e as Error).stack ?? e).slice(0, 300));
  } finally {
    await b.close();
    if (supId) {
      await sql`DELETE FROM notifications WHERE supplier_id = ${supId}`;
      await sql`DELETE FROM members WHERE supplier_id = ${supId}`;
      await sql`DELETE FROM suppliers WHERE id = ${supId}`;
    }
    await sql`DELETE FROM rate_limits WHERE key IN (SELECT k || id FROM users, (VALUES ('pkg-assets:user:'), ('geocode:user:')) v(k) WHERE email = ${EMAIL})`;
    await sql`DELETE FROM users WHERE email = ${EMAIL}`;
    await sql`DELETE FROM rate_limits WHERE key LIKE '%:ip:::1' OR key LIKE '%:ip:127.0.0.1'`;
    const left = await sql`SELECT (SELECT count(*) FROM users WHERE email = ${EMAIL}) AS u, (SELECT count(*) FROM suppliers WHERE id = ${supId}) AS s`;
    console.log(`cleanup: users ${left[0].u}, farms ${left[0].s} left`);
    console.log(fails ? `${fails} failed` : "all passed");
    process.exit(fails ? 1 : 0);
  }
})();
