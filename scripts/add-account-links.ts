// One-off migration (7 Dec 2026, updated KYN doc rows 11 + 12): one login, several roles. A farm that also sorts or
// ships keeps one row per role in `users`; the extra rows point at the account's root row through `account_id`.
// Null = the row is its own root (every existing user), so nothing changes until a role is added.
// Also notifications.branch_id: a carrier bell row about one lot goes to that lot's branch (and head office), not to
// every branch of the company. Null = the whole company (every existing row). Additive, idempotent.
//   npx tsx --env-file=.env.local scripts/add-account-links.ts
import { neon } from "@neondatabase/serverless";
const sql = neon(process.env.DATABASE_URL!);
(async () => {
  await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS account_id text`;
  await sql`CREATE INDEX IF NOT EXISTS users_account ON users (account_id)`;
  await sql`ALTER TABLE notifications ADD COLUMN IF NOT EXISTS branch_id text`;
  console.log("account links: ok");
})();
