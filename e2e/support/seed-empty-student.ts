// A second, empty account for end-to-end checks of empty states and of other Students' ids.
// create-student allows only one account, so this goes through Better Auth's internal adapter directly.
import { auth } from "@/server/auth";
import { pool } from "@/server/db/client";

// A third argument "wizard" leaves the account at setup step 1 (#63); every other account has setup done, so specs
// that expect the dashboard after sign-in keep working.
const [email, password, mode] = process.argv.slice(2) as [string, string, string?];
const ctx = await auth.$context;
const user = await ctx.internalAdapter.createUser({ email, name: "Student", emailVerified: true }, { method: "admin" });
await ctx.internalAdapter.linkAccount({ userId: user.id, providerId: "credential", accountId: user.id, password: await ctx.password.hash(password) });
if (mode !== "wizard") await pool.query('update "user" set setup_step = null where id = $1', [user.id]);
await pool.end();
