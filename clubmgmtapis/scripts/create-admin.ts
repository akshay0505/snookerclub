/**
 * Creates an admin account. Run once on the server; there is no open endpoint for this.
 *   pnpm create-admin --username owner --name "Club Owner"
 * The password is read from ADMIN_PASSWORD, or asked for interactively (input hidden).
 */
import { parseArgs } from "node:util";
import readline from "node:readline";
import { createDb } from "../src/db/client.js";
import { writeAudit } from "../src/modules/audit/audit.js";
import { hashPassword, passwordProblem } from "../src/modules/auth/passwords.js";
import { publicUser, usersRepo } from "../src/modules/users/users.repo.js";

function askHidden(question: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
      terminal: true,
    });
    const write = (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput;
    (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput = (s: string) => {
      write.call(rl, s.startsWith(question) ? s : "");
    };
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write("\n");
      resolve(answer);
    });
  });
}

const { values } = parseArgs({
  options: { username: { type: "string" }, name: { type: "string" } },
});
const username = values.username?.trim();
const name = values.name?.trim() || username;
if (!username || !/^[a-zA-Z0-9._-]{3,32}$/.test(username) || !name) {
  console.error('Usage: create-admin --username <3-32 chars> --name "Full Name"');
  process.exit(1);
}
const url = process.env.DB_URL;
if (!url) {
  console.error("DB_URL is required");
  process.exit(1);
}

const password = process.env.ADMIN_PASSWORD ?? (await askHidden("Password for the new admin: "));
const problem = passwordProblem(password, username);
if (problem) {
  console.error(problem);
  process.exit(1);
}

const { db, pool } = createDb(url, 1);
try {
  if (await usersRepo.findByUsername(db, username)) {
    console.error(`User "${username}" already exists`);
    process.exitCode = 1;
  } else {
    const passwordHash = await hashPassword(password);
    const user = await db.transaction(async (tx) => {
      const u = await usersRepo.insert(tx, {
        name,
        username,
        passwordHash,
        role: "admin",
        mustChangePassword: false,
        createdBy: null,
      });
      await writeAudit(tx, {
        userId: null,
        entityType: "user",
        entityId: u.id,
        action: "user.create",
        after: publicUser(u),
        reason: "create-admin script",
      });
      return u;
    });
    console.log(`Admin "${user.username}" created`);
  }
} finally {
  await pool.end();
}
