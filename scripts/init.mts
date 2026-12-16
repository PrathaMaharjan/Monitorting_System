import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const template = readFileSync(".env.example", "utf8");
const content = template.replace(/^(\w+_PASSWORD=)$/gm, (_, key) =>
  key + randomBytes(32).toString("hex")
);
try {
  writeFileSync(".env", content, { flag: "wx", mode: 0o600 });
  console.log("Created .env with a Redis password. Set DATABASE_URL for Neon.");
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  console.log("Keeping existing .env. Check it against .env.example.");
}
