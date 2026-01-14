import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const distCli = path.join(__dirname, "..", "dist", "cli.js");

if (!fs.existsSync(distCli)) {
  console.error("Build required: run `npm run build` first.");
  process.exit(1);
}

const child = spawn(process.execPath, [distCli, ...process.argv.slice(2)], {
  stdio: "inherit"
});

child.on("exit", (code) => {
  process.exit(code ?? 0);
});
