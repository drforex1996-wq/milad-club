/**
 * Creates the first admin (or resets an existing admin's password).
 * Usage:
 *   npm run admin:create -- --email you@example.com --name "نام و نام خانوادگی"
 * The password is asked interactively (not echoed), or read from ADMIN_PASSWORD.
 */
import { createInterface } from "node:readline";
import { hashPassword, passwordProblem } from "../src/lib/crypto";
import { getDb } from "../src/lib/db";
import { parseMemberInput } from "../src/lib/members/validation";
import { createMember, setPassword } from "../src/lib/repo/members";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
}

function askHidden(question: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const out = rl as unknown as { _writeToOutput: (s: string) => void; output: NodeJS.WriteStream };
    let muted = false;
    out._writeToOutput = (s: string) => { if (!muted) out.output.write(s); };
    rl.question(question, (answer) => { rl.close(); process.stdout.write("\n"); resolve(answer); });
    muted = true;
  });
}

async function main() {
  const email = arg("email")?.trim().toLowerCase();
  const name = arg("name")?.trim();
  if (!email || !name) throw new Error('Usage: npm run admin:create -- --email you@example.com --name "Full Name"');

  const password = process.env.ADMIN_PASSWORD ?? (await askHidden("Password: "));
  const problem = passwordProblem(password);
  if (problem) throw new Error("Password rejected: at least 10 characters with letters and digits.");

  const db = getDb();
  const [existing] = await db.query<{ id: string; role: string }>(
    `select id, role from users where email = $1::citext and deleted_at is null`, [email],
  );
  let id = existing?.id;
  if (existing && existing.role !== "ADMIN") {
    throw new Error("A team member already uses this email. Promote them from the panel, or use another email.");
  }
  if (!id) {
    const parsed = parseMemberInput({ full_name: name, role: "ADMIN", email, work_days: ["6", "0", "1", "2", "3", "4"] });
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors));
    id = await createMember(db, parsed.value, null);
    console.log(`Created admin ${email}`);
  } else {
    console.log(`Admin ${email} exists; resetting password`);
  }
  await setPassword(db, id, await hashPassword(password), null);
  console.log("Done. Sign in at /login");
  process.exit(0);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
