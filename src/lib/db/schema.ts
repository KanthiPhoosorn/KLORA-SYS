// Drizzle schema for KLORA (Postgres / Neon).
// Design notes:
//  - All date/time fields are stored as TEXT (ISO strings), matching how the app has
//    always treated them (string .localeCompare sorting, .slice(0,7) on cutDate). Using
//    real timestamp columns would return Date objects and break that downstream code.
//  - JS keys are camelCase (so rows line up with the domain types); columns are snake_case.
//  - Optional domain fields map to nullable columns; store.ts converts null -> undefined.

import { pgTable, text, integer, doublePrecision, boolean, bigint, jsonb } from "drizzle-orm/pg-core";
import type {
  OrgStatus,
  BranchStatus,
  BranchEvent,
  SupplierStatus,
  BatchStatus,
  ShipmentStatus,
  UserRole,
  MemberRole,
  Invite,
  Notification,
  ProductCategory,
  QuantityUnit,
  Ripeness,
  Certification,
  FuelKind,
  FertilizerKind,
  ChemicalKind,
  YieldLine,
  InnerMaterialLine,
  CarrierKey,
} from "../types";

export const suppliers = pgTable("suppliers", {
  id: text("id").primaryKey(),
  code: text("code"), // CID-NNNN (older farms keep a SUP-… id; new farms have id = code)
  farmName: text("farm_name").notNull(),
  address: text("address").notNull(),
  province: text("province"),
  gpsLat: doublePrecision("gps_lat").notNull(),
  gpsLng: doublePrecision("gps_lng").notNull(),
  owner: text("owner").notNull(),
  flowerType: text("flower_type").notNull(),
  highlights: text("highlights").notNull(),
  contact: text("contact").notNull(),
  fuelLitres: doublePrecision("fuel_litres"),
  electricityKwh: doublePrecision("electricity_kwh"),
  fertilizerKg: doublePrecision("fertilizer_kg"),
  agriChemicalsKg: doublePrecision("agri_chemicals_kg"),
  waterM3: doublePrecision("water_m3"),
  wasteKg: doublePrecision("waste_kg"),
  flowersPerMonth: doublePrecision("flowers_per_month"),
  contactName: text("contact_name"),
  phone: text("phone"),
  lineId: text("line_id"),
  varieties: text("varieties").array(),
  flowerTypes: jsonb("flower_types"),
  description: text("description"),
  careTips: text("care_tips"),
  photoUrl: text("photo_url"),
  plan: text("plan").$type<"free" | "pro">(),
  status: text("status").$type<SupplierStatus>().notNull(),
  createdAt: text("created_at").notNull(),
  // Produce extension (16 Sep 2026): which product categories the farm grows + agri certifications.
  productCategories: text("product_categories").array().$type<ProductCategory[]>(),
  certifications: jsonb("certifications").$type<Certification[]>(),
  // Resource types (21 Sep 2026) + per-product monthly yield lines.
  fuelKind: text("fuel_kind").$type<FuelKind>(),
  fertilizerKind: text("fertilizer_kind").$type<FertilizerKind>(),
  chemicalKind: text("chemical_kind").$type<ChemicalKind>(),
  yieldLines: jsonb("yield_lines").$type<YieldLine[]>(),
  resourceLines: jsonb("resource_lines").$type<import("../resource-types").ResourceLines>(),
  signupVia: text("signup_via").$type<CarrierKey>(),
  // bound to one carrier org through its sign-up link (scripts/add-carrier-links.ts)
  carrierOrg: text("carrier_org"),
  carrierCompany: text("carrier_company"),
  carrierBranch: text("carrier_branch"),
  carrierBranchId: text("carrier_branch_id"), // → logistic_branches.id
  carrierLink: text("carrier_link"),
  productPhotos: jsonb("product_photos").$type<Record<string, string>>(), // product type → "/api/media/<id>"
  canPrint: boolean("can_print"), // the carrier lets this farm print its own QR labels (null = no), scripts/add-claims.ts
});

// Reusable packaging registry (บรรจุภัณฑ์หมุนเวียน).
export const packagingAssets = pgTable("packaging_assets", {
  id: text("id").primaryKey(),
  kind: text("kind").notNull(),
  width: doublePrecision("width"),
  length: doublePrecision("length"),
  height: doublePrecision("height"),
  designLife: integer("design_life").notNull(),
  priorUses: integer("prior_uses").notNull().default(0),
  ownerSupplierId: text("owner_supplier_id"),
  ownerLabel: text("owner_label"),
  createdAt: text("created_at").notNull(),
  createdBy: text("created_by"),
});

// Who changed what on a lot (ประวัติการแก้ไข) — create, edit (field diffs), cancel, print, tracking.
// Carrier sign-up links: a carrier sends /c/<token> to its farms; farms joining through it ship only with it.
export const carrierLinks = pgTable("carrier_links", {
  token: text("token").primaryKey(),
  orgCode: text("org_code").notNull(),
  company: text("company"),
  carrierKey: text("carrier_key").notNull().$type<CarrierKey>(),
  branch: text("branch"),
  branchId: text("branch_id"), // → logistic_branches.id
  createdBy: text("created_by"),
  createdAt: text("created_at").notNull(),
  revokedAt: text("revoked_at"),
  uses: integer("uses").notNull().default(0),
});

export const batchEvents = pgTable("batch_events", {
  id: text("id").primaryKey(),
  // history goes with its lot (scripts/add-event-fk.ts): deleting a lot deletes its events, a rename follows
  batchId: text("batch_id").notNull().references(() => batches.id, { onDelete: "cascade", onUpdate: "cascade" }),
  at: text("at").notNull(),
  actorId: text("actor_id"),
  actorName: text("actor_name"),
  action: text("action").notNull(),
  detail: jsonb("detail"),
});

// "อื่นๆ (ระบุ)" values typed by users, waiting for KYN to confirm (and price in CO₂e).
export const customEntries = pgTable("custom_entries", {
  id: text("id").primaryKey(),
  field: text("field").notNull(),
  value: text("value").notNull(),
  detail: jsonb("detail"),
  supplierId: text("supplier_id"),
  userId: text("user_id"),
  batchId: text("batch_id"),
  uses: integer("uses").notNull().default(1),
  status: text("status").$type<"pending" | "approved" | "rejected">().notNull().default("pending"),
  ef: doublePrecision("ef"),
  note: text("note"),
  createdAt: text("created_at").notNull(),
  reviewedAt: text("reviewed_at"),
  reviewedBy: text("reviewed_by"),
});

// KYN-editable reference data (key "factors" → src/lib/factors.ts).
export const appSettings = pgTable("app_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: text("updated_at").notNull(),
  updatedBy: text("updated_by"),
});

export const batches = pgTable("batches", {
  id: text("id").primaryKey(), // LOT-YYMM-NNNN
  legacyId: text("legacy_id"), // BAT-… before the 9 Oct 2026 rename — old QR stickers
  expectedAgeDays: integer("expected_age_days"), // อายุหลังตัดที่คาดการณ์ (วัน) — farm's own estimate
  trackingNo: text("tracking_no"), // เลขพัสดุ (after the QR is printed)
  awbNo: text("awb_no"), // Air Waybill XXX-XXXXXXXX (international)
  cancelledAt: text("cancelled_at"), // ยกเลิกรายการ — soft cancel, kept for history
  cancelReason: text("cancel_reason"),
  cancelledBy: text("cancelled_by"),
  receivedAt: text("received_at"), // carrier receipt scan (9 Nov 2026)
  receivedBy: text("received_by"),
  receivedCondition: text("received_condition").$type<"ok" | "damaged">(),
  receivedNote: text("received_note"),
  trackingBy: text("tracking_by").$type<"farm" | "carrier">(),
  supplierId: text("supplier_id").notNull(),
  flowerCount: integer("flower_count").notNull(),
  variety: text("variety"),
  cutDate: text("cut_date").notNull(),
  distanceKm: doublePrecision("distance_km").notNull(),
  destination: text("destination"),
  destinationAddress: text("destination_address"),
  destLat: doublePrecision("dest_lat"),
  destLng: doublePrecision("dest_lng"),
  shipType: text("ship_type").$type<"domestic" | "international">(),
  shipDate: text("ship_date"),
  airline: text("airline"),
  flightNo: text("flight_no"),
  exportRecordedAt: text("export_recorded_at"),
  exportRecordedBy: text("export_recorded_by"),
  carrierOrg: text("carrier_org"), // the carrier org this lot was created for (bound farms)
  branchId: text("branch_id"), // สาขาต้นทาง → logistic_branches.id — the branch (and so the company) this lot belongs to
  innerMaterials: jsonb("inner_materials").$type<InnerMaterialLine[]>(),
  originAirport: text("origin_airport"),
  destAirport: text("dest_airport"),
  flightDistanceKm: doublePrecision("flight_distance_km"),
  carrier: text("carrier"),
  provider: text("provider"),
  postalCode: text("postal_code"),
  branch: text("branch"),
  boxMaterial: text("box_material"),
  weightKg: doublePrecision("weight_kg"),
  // Logistics throughput (Figma report #99 "ดอกไม้คัดทิ้ง"): received = flowerCount.
  forwardedCount: integer("forwarded_count"),
  discardedCount: integer("discarded_count"),
  basketIds: text("basket_ids").array().notNull(),
  // KYN full-spec inputs (optional — a batch without them falls back to the legacy engine)
  packagingItems: jsonb("packaging_items"),
  shippedWeightKg: doublePrecision("shipped_weight_kg"),
  vehicleKey: text("vehicle_key"),
  fuelKey: text("fuel_key"),
  isReeferUsed: boolean("is_reefer_used"),
  carbonBreakdown: jsonb("carbon_breakdown"),
  // Produce extension: ประเภทสินค้า / ชนิด / จำนวน+หน่วย / ข้อมูลผลไม้-ผัก. Null = legacy flower row.
  productCategory: text("product_category").$type<ProductCategory>(),
  productType: text("product_type"),
  quantity: doublePrecision("quantity"),
  unit: text("unit").$type<QuantityUnit>(),
  plantingDate: text("planting_date"),
  ripenessAtHarvest: text("ripeness_at_harvest").$type<Ripeness>(),
  grade: text("grade"),
  ethyleneUsed: boolean("ethylene_used"),
  ethyleneNote: text("ethylene_note"),
  // ผลไม้/ผัก: optional count next to the weight (doc "Logistic", 18 Oct 2026) — never used in any carbon maths
  pieceCount: integer("piece_count"),
  pieceUnit: text("piece_unit"), // ผล / ลูก / หวี / หัว / ต้น / มัด / กล่อง / ชิ้น
  entryDate: text("entry_date").notNull(),
  co2ePerFlower: doublePrecision("co2e_per_flower").notNull(),
  ageDays: integer("age_days").notNull(),
  status: text("status").$type<BatchStatus>().notNull(),
  shipmentStatus: text("shipment_status").$type<ShipmentStatus>().notNull(),
  createdAt: text("created_at").notNull(),
});

export const users = pgTable("users", {
  id: text("id").primaryKey(),
  orgCode: text("org_code"), // CID-NNNN for logistic organisations
  avatar: text("avatar"), // profile picture (small data URL)
  labelSize: text("label_size"), // preferred sticker size: 60x30 | 80x25 | 40x25 | a4
  role: text("role").$type<UserRole>().notNull(),
  supplierId: text("supplier_id"),
  company: text("company"),
  branch: text("branch"),
  phone: text("phone"),
  email: text("email").notNull(),
  username: text("username").notNull(),
  passwordHash: text("password_hash").notNull(),
  salt: text("salt").notNull(),
  createdAt: text("created_at").notNull(),
  status: text("status").$type<"active" | "suspended">(), // null = active (legacy rows)
  branchId: text("branch_id"), // logistic accounts: their branch (→ logistic_branches.id)
  accountId: text("account_id"), // null = root (login) row of the account; else the root row this role row is linked to
});

// Logistic companies and their branches (scripts/add-logistic-orgs.ts, doc tab "Logistic" 17 Oct 2026).
export const logisticOrgs = pgTable("logistic_orgs", {
  orgCode: text("org_code").primaryKey(), // CID-NNNN
  company: text("company").notNull(),
  providerType: text("provider_type").$type<CarrierKey>().notNull(),
  phone: text("phone"),
  taxId: text("tax_id"),
  address: text("address"),
  subdistrict: text("subdistrict"),
  district: text("district"),
  province: text("province"),
  postcode: text("postcode"),
  lat: doublePrecision("lat"),
  lng: doublePrecision("lng"),
  status: text("status").$type<OrgStatus>().notNull(),
  rejectReason: text("reject_reason"),
  joinToken: text("join_token"), // the one branch sign-up link of the company (null = closed)
  joinCreatedAt: text("join_created_at"),
  joinCreatedBy: text("join_created_by"),
  createdAt: text("created_at").notNull(),
  decidedAt: text("decided_at"),
  decidedBy: text("decided_by"),
});

export const logisticBranches = pgTable("logistic_branches", {
  id: text("id").primaryKey(), // LBR-NNNN
  orgCode: text("org_code").notNull(),
  name: text("name").notNull(),
  isHq: boolean("is_hq").notNull(),
  phone: text("phone"),
  address: text("address"),
  subdistrict: text("subdistrict"),
  district: text("district"),
  province: text("province"),
  postcode: text("postcode"),
  lat: doublePrecision("lat"),
  lng: doublePrecision("lng"),
  status: text("status").$type<BranchStatus>().notNull(),
  adminUserId: text("admin_user_id"),
  rejectReason: text("reject_reason"),
  history: jsonb("history").$type<BranchEvent[]>().notNull(),
  createdAt: text("created_at").notNull(),
  decidedAt: text("decided_at"),
  decidedBy: text("decided_by"),
});

export const members = pgTable("members", {
  id: text("id").primaryKey(),
  supplierId: text("supplier_id").notNull(),
  name: text("name").notNull(),
  email: text("email").notNull(),
  role: text("role").$type<MemberRole>().notNull(),
  lastActiveAt: text("last_active_at"),
  createdAt: text("created_at").notNull(),
});

export const invites = pgTable("invites", {
  id: text("id").primaryKey(),
  supplierId: text("supplier_id").notNull(),
  email: text("email").notNull(),
  role: text("role").$type<MemberRole>().notNull(),
  invitedAt: text("invited_at").notNull(),
  status: text("status").$type<Invite["status"]>().notNull(),
  token: text("token"), // secret join link; null on legacy rows
});

export const notifications = pgTable("notifications", {
  id: text("id").primaryKey(),
  supplierId: text("supplier_id"),
  title: text("title").notNull(),
  body: text("body").notNull(),
  kind: text("kind").$type<Notification["kind"]>().notNull(),
  createdAt: text("created_at").notNull(),
  read: boolean("read"),
  orgCode: text("org_code"), // a bell row for a carrier org (audience "org"), scripts/add-claims.ts
  audience: text("audience").$type<"org" | "kyn">(), // null = a legacy farm row
  branchId: text("branch_id"), // a carrier row about one lot / claim: the lot's carrier branch (null = whole company)
});

export const prints = pgTable("prints", {
  id: text("id").primaryKey(),
  supplierId: text("supplier_id").notNull(),
  batchId: text("batch_id"),
  destination: text("destination"),
  printedBy: text("printed_by").notNull(),
  sortingPoint: text("sorting_point"),
  printedAt: text("printed_at").notNull(),
  cancelled: boolean("cancelled"),
  orgCode: text("org_code"), // the carrier org that printed the QR (scripts/add-ratings.ts)
  printedRole: text("printed_role"), // "supplier" when the farm printed it itself (scripts/add-claims.ts)
});

// Photos taken while packing a round (scripts/add-pack-photos.ts) — batch_id NULL until the round is saved.
export const packPhotos = pgTable("pack_photos", {
  id: text("id").primaryKey(),
  supplierId: text("supplier_id").notNull(),
  batchId: text("batch_id"),
  mime: text("mime").notNull(),
  size: integer("size").notNull(),
  data: text("data").notNull(),
  takenAt: text("taken_at"),
  takenSrc: text("taken_src").notNull(),
  uploadedAt: text("uploaded_at").notNull(),
  createdBy: text("created_by"),
  stage: text("stage").notNull().default("pack"), // "pack" | "harvest"
  srcHash: text("src_hash"), // SHA-256 of the original file, to spot a photo reused on another lot
  dhash: text("dhash"), // 64-bit difference hash (hex) for the similar-photo check, scripts/add-claims.ts
  similarTo: text("similar_to"), // photo / lot ids flagged as similar (staff only)
  stampedLot: text("stamped_lot"), // the lot code burned into the display copy
  originalUrl: text("original_url"), // the untouched original file (Vercel Blob), when enabled
});

// Product claims from the QR page (scripts/add-claims.ts). The claimant has no account: a private link with a token
// (only its sha256 is stored). Never read by the public QR pages.
export const claims = pgTable("claims", {
  id: text("id").primaryKey(), // CLM-YYMM-NNNN
  batchId: text("batch_id").notNull().references(() => batches.id, { onDelete: "cascade", onUpdate: "cascade" }),
  supplierId: text("supplier_id").notNull(),
  carrierOrg: text("carrier_org"),
  status: text("status").$type<"received" | "reviewing" | "need_info" | "closed">().notNull(),
  cause: text("cause").notNull(),
  damagedQty: doublePrecision("damaged_qty"),
  damagedUnit: text("damaged_unit"),
  description: text("description"),
  claimantName: text("claimant_name").notNull(),
  claimantPhone: text("claimant_phone"),
  claimantEmail: text("claimant_email"),
  verifiedVia: text("verified_via"), // "sms" | "email"
  verifiedAt: text("verified_at"),
  consentAt: text("consent_at").notNull(),
  consentVersion: text("consent_version").notNull(),
  accessHash: text("access_hash").notNull(),
  sentTo: text("sent_to"),
  sentAt: text("sent_at"),
  outcome: text("outcome"),
  outcomeAmount: doublePrecision("outcome_amount"),
  outcomeNote: text("outcome_note"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const claimPhotos = pgTable("claim_photos", {
  id: text("id").primaryKey(),
  claimId: text("claim_id").references(() => claims.id, { onDelete: "cascade", onUpdate: "cascade" }), // null until submitted
  batchId: text("batch_id").notNull(),
  uploadKey: text("upload_key"),
  kind: text("kind").notNull(), // box | waybill | product
  mime: text("mime").notNull(),
  size: integer("size").notNull(),
  data: text("data").notNull(),
  takenAt: text("taken_at"),
  takenSrc: text("taken_src").notNull(),
  uploadedAt: text("uploaded_at").notNull(),
  srcHash: text("src_hash"),
  dhash: text("dhash"),
  similarTo: text("similar_to"),
});

export const claimEvents = pgTable("claim_events", {
  id: text("id").primaryKey(),
  claimId: text("claim_id").notNull().references(() => claims.id, { onDelete: "cascade", onUpdate: "cascade" }),
  at: text("at").notNull(),
  actorId: text("actor_id"),
  actorName: text("actor_name"),
  actorRole: text("actor_role").notNull(),
  action: text("action").notNull(),
  detail: jsonb("detail").$type<Record<string, unknown>>(),
});

// Public farm / product photos for the QR page (scripts/add-media.ts).
export const media = pgTable("media", {
  id: text("id").primaryKey(),
  supplierId: text("supplier_id").notNull(),
  kind: text("kind").notNull(), // farm | product
  mime: text("mime").notNull(),
  size: integer("size").notNull(),
  data: text("data").notNull(),
  createdAt: text("created_at").notNull(),
});

// Certificate attachments (scripts/add-cert-files.ts) — base64 body, farm + KYN only.
export const certFiles = pgTable("cert_files", {
  id: text("id").primaryKey(),
  supplierId: text("supplier_id").notNull(),
  name: text("name").notNull(),
  mime: text("mime").notNull(),
  size: integer("size").notNull(),
  data: text("data").notNull(),
  uploadedBy: text("uploaded_by"),
  createdAt: text("created_at").notNull(),
});

// Satisfaction ratings from the QR page (scripts/add-ratings.ts): one row per (lot, device).
export const ratings = pgTable("ratings", {
  id: text("id").primaryKey(),
  batchId: text("batch_id").notNull(),
  supplierId: text("supplier_id").notNull(),
  carrierKey: text("carrier_key"),
  carrierName: text("carrier_name"),
  farmStars: integer("farm_stars"),
  transportStars: integer("transport_stars"),
  comment: text("comment"),
  rater: text("rater").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const otp = pgTable("otp", {
  email: text("email").primaryKey(),
  code: text("code").notNull(),
  expiresAt: bigint("expires_at", { mode: "number" }).notNull(),
});

// KYN spec: one row per farm per reporting month, used to derive Dynamic_Flower_EF
// (kg CO2e per kg of flower) instead of charging every shipment a full month of farm carbon.
export const farmMonthlyInputs = pgTable("farm_monthly_inputs", {
  id: text("id").primaryKey(), // FMI-NNNN
  supplierId: text("supplier_id").notNull(),
  reportingMonth: text("reporting_month").notNull(), // YYYY-MM
  dieselLitres: doublePrecision("diesel_litres"),
  electricityKwh: doublePrecision("electricity_kwh"),
  fertilizerKg: doublePrecision("fertilizer_kg"),
  agrochemicalKg: doublePrecision("agrochemical_kg"),
  waterM3: doublePrecision("water_m3"),
  organicWasteKg: doublePrecision("organic_waste_kg"),
  totalFlowerYieldKg: doublePrecision("total_flower_yield_kg"),
  createdAt: text("created_at").notNull(),
});

// Fixed-window rate limiter (serverless-safe: shared state lives in Postgres, not memory).
export const rateLimits = pgTable("rate_limits", {
  key: text("key").primaryKey(),
  count: integer("count").notNull(),
  windowStart: bigint("window_start", { mode: "number" }).notNull(),
});
