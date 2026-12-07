// One-off migration (7 Dec 2026, KYN doc "สิ่งที่ระบบ Corta ต้องทำเพิ่มเติม 05122026"): product claims from the QR
// page, the carrier's notification bell, farms allowed to print their own QR, and photo fields for the lot-number
// stamp and the similar-photo check. Additive only (new tables, nullable columns), so the live app keeps working
// before and after it runs. Idempotent.
//   claims          one case per report, CLM-YYMM-NNNN, bound to a lot; the claimant has no account (token link)
//   claim_photos    photos sent with a claim (unattached until the claim is submitted, by upload_key)
//   claim_events    who did what to a case and when (status changes, edits, messages): the edit history
//   notifications.org_code / .audience   a bell row for a carrier org, or for KYN; legacy rows stay farm rows
//   suppliers.can_print                  the carrier lets this farm print its own QR labels
//   prints.printed_role                  "supplier" when the farm printed (a farm print is not a carrier handover)
//   pack_photos.dhash / .similar_to / .stamped_lot / .original_url   similar-photo check, lot stamp, original file
//   npx tsx --env-file=.env.local scripts/add-claims.ts
import { neon } from "@neondatabase/serverless";
const sql = neon(process.env.DATABASE_URL!);
(async () => {
  await sql`CREATE TABLE IF NOT EXISTS claims (
    id text PRIMARY KEY,
    batch_id text NOT NULL REFERENCES batches(id) ON DELETE CASCADE ON UPDATE CASCADE,
    supplier_id text NOT NULL,
    carrier_org text,
    status text NOT NULL,
    cause text NOT NULL,
    damaged_qty double precision,
    damaged_unit text,
    description text,
    claimant_name text NOT NULL,
    claimant_phone text,
    claimant_email text,
    verified_via text,
    verified_at text,
    consent_at text NOT NULL,
    consent_version text NOT NULL,
    access_hash text NOT NULL,
    sent_to text,
    sent_at text,
    outcome text,
    outcome_amount double precision,
    outcome_note text,
    created_at text NOT NULL,
    updated_at text NOT NULL
  )`;
  await sql`CREATE INDEX IF NOT EXISTS claims_batch ON claims (batch_id)`;
  await sql`CREATE INDEX IF NOT EXISTS claims_supplier ON claims (supplier_id)`;
  await sql`CREATE INDEX IF NOT EXISTS claims_carrier ON claims (carrier_org)`;

  await sql`CREATE TABLE IF NOT EXISTS claim_photos (
    id text PRIMARY KEY,
    claim_id text REFERENCES claims(id) ON DELETE CASCADE ON UPDATE CASCADE,
    batch_id text NOT NULL,
    upload_key text,
    kind text NOT NULL,
    mime text NOT NULL,
    size integer NOT NULL,
    data text NOT NULL,
    taken_at text,
    taken_src text NOT NULL,
    uploaded_at text NOT NULL,
    src_hash text,
    dhash text,
    similar_to text
  )`;
  await sql`CREATE INDEX IF NOT EXISTS claim_photos_claim ON claim_photos (claim_id)`;
  await sql`CREATE INDEX IF NOT EXISTS claim_photos_key ON claim_photos (upload_key)`;

  await sql`CREATE TABLE IF NOT EXISTS claim_events (
    id text PRIMARY KEY,
    claim_id text NOT NULL REFERENCES claims(id) ON DELETE CASCADE ON UPDATE CASCADE,
    at text NOT NULL,
    actor_id text,
    actor_name text,
    actor_role text NOT NULL,
    action text NOT NULL,
    detail jsonb
  )`;
  await sql`CREATE INDEX IF NOT EXISTS claim_events_claim ON claim_events (claim_id)`;

  await sql`ALTER TABLE notifications ADD COLUMN IF NOT EXISTS org_code text`;
  await sql`ALTER TABLE notifications ADD COLUMN IF NOT EXISTS audience text`;
  await sql`ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS can_print boolean`;
  await sql`ALTER TABLE prints ADD COLUMN IF NOT EXISTS printed_role text`;
  await sql`ALTER TABLE pack_photos ADD COLUMN IF NOT EXISTS dhash text`;
  await sql`ALTER TABLE pack_photos ADD COLUMN IF NOT EXISTS similar_to text`;
  await sql`ALTER TABLE pack_photos ADD COLUMN IF NOT EXISTS stamped_lot text`;
  await sql`ALTER TABLE pack_photos ADD COLUMN IF NOT EXISTS original_url text`;
  console.log("claims: ok");
})();
