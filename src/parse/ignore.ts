import fs from "node:fs";
import readline from "node:readline";

export async function fileContainsPattern(filePath: string, pattern: RegExp): Promise<boolean> {
  const rl = readline.createInterface({
    input: fs.createReadStream(filePath, { encoding: "utf8" }),
    crlfDelay: Infinity
  });
  for await (const line of rl) {
    if (pattern.test(line)) {
      rl.close();
      return true;
    }
  }
  return false;
}
