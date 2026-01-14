import path from "node:path";
import fs from "node:fs";
import { glob } from "tinyglobby";
import { sha1 } from "../shared/hash.js";
import type { Manifest, ManifestEntry } from "../cache/types.js";

export type ScanOptions = {
  codexHome: string;
  years: number[];
  since?: string;
  until?: string;
  ignorePaths?: string[];
};

export type ScanStats = {
  totalFiles: number;
  ignoredPath: number;
  ignoredDate: number;
  ignoredInvalidDate: number;
  included: number;
  minDate?: string;
  maxDate?: string;
};

export type ScanResult = {
  manifest: Manifest;
  stats: ScanStats;
};

function parseDateFromPath(filePath: string): string | null {
  const parts = filePath.split(path.sep);
  const idx = parts.findIndex((p) => p === "sessions");
  if (idx === -1 || idx + 3 >= parts.length) return null;
  const year = parts[idx + 1];
  const month = parts[idx + 2];
  const day = parts[idx + 3];
  if (!year || !month || !day) return null;
  if (!/\d{4}/.test(year) || !/\d{2}/.test(month) || !/\d{2}/.test(day)) return null;
  return `${year}-${month}-${day}`;
}

function withinRange(date: string, since?: string, until?: string): boolean {
  if (since && date < since) return false;
  if (until && date > until) return false;
  return true;
}

function inferSessionId(filePath: string): string {
  const base = path.basename(filePath);
  const match = base.match(/rollout-(.+)\.jsonl$/);
  if (match?.[1]) return match[1];
  return base.replace(/\.jsonl$/, "");
}

export async function scanSessions(opts: ScanOptions): Promise<ScanResult> {
  const patterns = opts.years.map((year) =>
    path.join(opts.codexHome, "sessions", String(year), "*", "*", "rollout-*.jsonl")
  );
  const files = await glob(patterns, { onlyFiles: true });
  const entries: Record<string, ManifestEntry> = {};
  const now = new Date().toISOString();
  const stats: ScanStats = {
    totalFiles: files.length,
    ignoredPath: 0,
    ignoredDate: 0,
    ignoredInvalidDate: 0,
    included: 0,
    minDate: undefined,
    maxDate: undefined
  };

  for (const filePath of files) {
    if (opts.ignorePaths?.some((p) => filePath.includes(p))) {
      stats.ignoredPath += 1;
      continue;
    }
    const fileStats = fs.statSync(filePath);
    const date = parseDateFromPath(filePath);
    if (!date) {
      stats.ignoredInvalidDate += 1;
      continue;
    }
    if (!withinRange(date, opts.since, opts.until)) {
      stats.ignoredDate += 1;
      continue;
    }

    const relPath = path.relative(opts.codexHome, filePath);
    const sessionId = inferSessionId(filePath);
    const rolloutKey = sha1(`${filePath}:${fileStats.size}:${fileStats.mtimeMs}`);

    entries[filePath] = {
      rolloutKey,
      rolloutPath: filePath,
      relPath,
      size: fileStats.size,
      mtimeMs: fileStats.mtimeMs,
      date,
      sessionId
    };
    stats.included += 1;
    if (!stats.minDate || date < stats.minDate) stats.minDate = date;
    if (!stats.maxDate || date > stats.maxDate) stats.maxDate = date;
  }

  return {
    manifest: {
      schemaVersion: 1,
      createdAt: now,
      updatedAt: now,
      entries
    },
    stats
  };
}
