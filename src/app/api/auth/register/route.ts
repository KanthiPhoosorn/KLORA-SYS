import { NextResponse } from "next/server";
import { addSupplier, addUser, getUserByLogin } from "@/lib/store";
import { hashPassword, setSessionCookie } from "@/lib/auth";
import { accountGate, addLinkedRow, rememberView } from "@/lib/accounts";
import { provinceFromAddress } from "@/lib/geo";
import { clientIp, rateLimit, tooMany } from "@/lib/rate-limit";
import type { SupplierInput } from "@/lib/types";
import { parseProduceGroups, categoriesOf, parseCertifications, parseYieldLines, legacyYieldTotal, asFuelKind, asFertilizerKind, asChemicalKind } from "@/lib/produce-parse";
import { DEFAULT_PLAN } from "@/lib/plans";
import { asCarrierKey } from "@/lib/carriers";
import { parseResourceLines, linesToLegacy } from "@/lib/resource-types";
import { queueResourceOthers, queueProductOthers } from "@/lib/custom-queue";
import { getCarrierLink, useCarrierLink, bindingOf } from "@/lib/store";
import { linkUsable } from "@/lib/logistic-org";

// POST /api/auth/register — creates a farm profile + a login account in one step,
// issues a SUP ID, and signs the new user in.
export async function POST(req: Request) {
  const rl = await rateLimit(`register:ip:${clientIp(req)}`, 5, 15 * 60 * 1000);
  if (!rl.allowed) return tooMany(rl.retryAfter);

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "ข้อมูลไม่ถูกต้อง (invalid JSON)" }, { status: 400 });
  }

  const s = (k: string) => (body[k] != null ? String(body[k]).trim() : "");
  const n = (k: string) => (body[k] != null && body[k] !== "" ? Number(body[k]) : undefined);

  // Multi-step register maps onto the supplier profile:
  //  contactName → owner · phone+lineId → contact · details → highlights
  const contactName = s("contactName") || s("owner");
  const phone = s("phone");
  const lineId = s("lineId");
  const contact = s("contact") || [phone && `โทร ${phone}`, lineId && `LINE ${lineId}`].filter(Boolean).join(" / ");
  const highlights = s("highlights") || s("details");
  const varieties = Array.isArray(body.varieties)
    ? (body.varieties as unknown[]).map((x) => String(x).trim()).filter(Boolean)
    : undefined;

  // Mandatory farm profile.
  const farmName = s("farmName");
  const address = s("address");
  const flowerType = s("flowerType");
  if (!farmName || !address || !contactName || !flowerType) {
    return NextResponse.json(
      { error: "กรอกข้อมูลผู้ผลิตไม่ครบ (ชื่อแหล่งผลิต / ผู้ติดต่อ / ที่อยู่ / ชนิดดอกไม้)" },
      { status: 400 },
    );
  }

  // Account.
  const email = s("email");
  const username = s("username");
  const password = s("password");
  const confirm = s("confirmPassword");
  if (!email) {
    return NextResponse.json({ error: "กรอกอีเมล ชื่อผู้ใช้ และรหัสผ่าน" }, { status: 400 });
  }
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    return NextResponse.json({ error: "อีเมลไม่ถูกต้อง" }, { status: 400 });
  }
  // an email that already has an account adds this role to it (after the old password, or a session on that account)
  const gate = await accountGate(req, { email, role: "supplier", existingPassword: s("existingPassword") });
  if (gate.kind === "refuse") return gate.res;
  const linkRoot = gate.kind === "link" ? gate.root : null;
  if (!linkRoot) {
    if (!username || !password) {
      return NextResponse.json({ error: "กรอกอีเมล ชื่อผู้ใช้ และรหัสผ่าน" }, { status: 400 });
    }
    if (password.length < 8) {
      return NextResponse.json({ error: "รหัสผ่านต้องยาวอย่างน้อย 8 ตัวอักษร" }, { status: 400 });
    }
    if (password !== confirm) {
      return NextResponse.json({ error: "รหัสผ่านและการยืนยันไม่ตรงกัน" }, { status: 400 });
    }
    if ((await getUserByLogin(email)) || (await getUserByLogin(username))) {
      return NextResponse.json(
        { error: "อีเมลหรือชื่อผู้ใช้นี้ถูกใช้แล้ว" },
        { status: 409 },
      );
    }
  }

  // GPS may arrive as "lat, lng" in a single field.
  let gpsLat = n("gpsLat") ?? 0;
  let gpsLng = n("gpsLng") ?? 0;
  const gpsStr = s("gps");
  if (gpsStr && (!gpsLat || !gpsLng)) {
    const [la, ln] = gpsStr.split(",").map((x) => Number(x.trim()));
    if (!Number.isNaN(la)) gpsLat = la;
    if (!Number.isNaN(ln)) gpsLng = ln;
  }

  const resLines = parseResourceLines(body.resourceLines);
  // A carrier's sign-up link (/c/<token>): checked here, bound from the stored link — the request's own
  // via / org values are ignored when a token is present.
  const linkToken = body.carrierLink ? String(body.carrierLink) : "";
  const link = linkToken ? await getCarrierLink(linkToken) : null;
  if (linkToken && (!link || link.revokedAt || !(await linkUsable(link)))) {
    return NextResponse.json({ error: "ลิงก์ของผู้ขนส่งนี้ถูกปิดแล้ว ขอลิงก์ใหม่จากผู้ขนส่ง หรือสมัครแบบปกติ" }, { status: 400 });
  }

  const input: SupplierInput = {
    farmName,
    address,
    province: provinceFromAddress(address) || undefined,
    gpsLat,
    gpsLng,
    owner: contactName,
    contactName,
    phone: phone || undefined,
    lineId: lineId || undefined,
    flowerType,
    varieties,
    flowerTypes: parseProduceGroups(body.flowerTypes),
    productCategories: categoriesOf(parseProduceGroups(body.flowerTypes)),
    certifications: parseCertifications(body.certifications)?.map((c) => ({ ...c, fileId: undefined, fileName: undefined })),
    highlights: highlights || "–",
    contact: contact || "–",
    fuelLitres: n("fuelLitres"),
    electricityKwh: n("electricityKwh"),
    fertilizerKg: n("fertilizerKg"),
    agriChemicalsKg: n("agriChemicalsKg"),
    waterM3: n("waterM3"),
    wasteKg: n("wasteKg"),
    flowersPerMonth: legacyYieldTotal(parseYieldLines(body.yieldLines)) ?? n("flowersPerMonth"),
    fuelKind: asFuelKind(body.fuelKind),
    fertilizerKind: asFertilizerKind(body.fertilizerKind),
    chemicalKind: asChemicalKind(body.chemicalKind),
    ...(resLines ? { resourceLines: resLines, ...linesToLegacy(resLines) } : {}),
    yieldLines: parseYieldLines(body.yieldLines),
    plan: DEFAULT_PLAN,
    ...(link ? bindingOf(link) : { signupVia: asCarrierKey(body.via) }),
  };

  const supplier = await addSupplier(input);
  if (link) await useCarrierLink(link.token);
  await queueResourceOthers(resLines, { supplierId: supplier.id });
  await queueProductOthers(supplier.flowerTypes, { supplierId: supplier.id });
  const user = linkRoot
    ? await addLinkedRow(linkRoot, { role: "supplier", supplierId: supplier.id })
    : await (async () => {
        const { hash, salt } = hashPassword(password);
        return addUser({ role: "supplier", supplierId: supplier.id, email, username, passwordHash: hash, salt });
      })();
  await setSessionCookie(user.id);
  await rememberView("supplier");

  // Note: a real confirmation email would be sent here (stubbed for the demo).
  return NextResponse.json({ supplier, userId: user.id }, { status: 201 });
}
