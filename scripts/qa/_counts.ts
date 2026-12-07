// Row counts before / after a QA run (they must match). Prints no secrets.
import { neon } from "@neondatabase/serverless";
(async () => {
  const sql = neon(process.env.DATABASE_URL!);
  const t = async (n: string, q: Promise<Record<string, unknown>[]>) => `${n}=${(await q)[0].n}`;
  console.log([
    await t("users", sql`SELECT count(*)::int n FROM users`), await t("suppliers", sql`SELECT count(*)::int n FROM suppliers`),
    await t("batches", sql`SELECT count(*)::int n FROM batches`), await t("prints", sql`SELECT count(*)::int n FROM prints`),
    await t("notifications", sql`SELECT count(*)::int n FROM notifications`), await t("logistic_orgs", sql`SELECT count(*)::int n FROM logistic_orgs`),
    await t("pack_photos", sql`SELECT count(*)::int n FROM pack_photos`), await t("claims", sql`SELECT count(*)::int n FROM claims`), await t("claim_photos", sql`SELECT count(*)::int n FROM claim_photos`), await t("claim_events", sql`SELECT count(*)::int n FROM claim_events`), await t("otp", sql`SELECT count(*)::int n FROM otp`), await t("qa_users", sql`SELECT count(*)::int n FROM users WHERE email LIKE '%@klora-qa.test'`),
    await t("qa_orgs", sql`SELECT count(*)::int n FROM logistic_orgs WHERE company LIKE 'QA ขนส่ง %'`),
  ].join(" "));
})();
