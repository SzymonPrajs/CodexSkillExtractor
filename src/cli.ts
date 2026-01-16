import { cac } from "cac";
import path from "node:path";
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import os from "node:os";
import { glob } from "tinyglobby";
import yaml from "yaml";
import { Type, Static } from "@sinclair/typebox";
import { createLogger } from "./shared/logger.js";
import { getCodexPaths, getExtractorPaths, getExtractorProfilePaths, resolveCodexHome, resolveStateDir, ensureDir } from "./shared/paths.js";
import { validateOrThrow } from "./shared/validate.js";
import { scanSessions } from "./scan/scan.js";
import { diffManifest } from "./scan/manifest.js";
import { FileCache } from "./cache/fileCache.js";
import { parseRolloutFile } from "./parse/parseSession.js";
import { fileContainsPattern } from "./parse/ignore.js";
import { buildSynopsisFromDigest } from "./parse/synopsis.js";
import { packetizeSynopsesWithContents } from "./parse/packets.js";
import { sha1 } from "./shared/hash.js";
import { loadPromptFile, renderPromptFile } from "./shared/promptFiles.js";
import { mergeClusters } from "./cluster/merge.js";
import { SdkEngine } from "./engine/sdkEngine.js";
import type { Engine } from "./engine/types.js";
import type { EngineUsage } from "./engine/types.js";
import { mineCandidatesFromPackets, consolidateCandidatesToClusters, summarizeMiningCorpus, CandidateDraftSchema, buildClusterFromCandidates } from "./engine/mining.js";
import { runInteractiveSelectionWithContext } from "./ui/interactive.js";
import type { ClusterDecision, SimilarSkill } from "./ui/interactive.js";
import { createReporter } from "./ui/reporter.js";
import type { Reporter } from "./ui/reporter.js";
import { generatePrompt, generateSkill } from "./engine/generateArtifacts.js";
import { evaluateSkill } from "./engine/evaluate.js";
import { writeReport } from "./commands/describe.js";
import { computeDigestMetrics } from "./shared/metrics.js";
import type { Candidate, SessionDigest, SessionSynopsis, CorpusPacket, Cluster } from "./shared/schema.js";
import type { Manifest } from "./cache/types.js";
import type { ScanResult, ScanStats } from "./scan/scan.js";

function readPackageVersion(): string {
  try {
    const raw = fs.readFileSync(new URL("../package.json", import.meta.url), "utf8");
    const parsed = JSON.parse(raw) as { version?: unknown };
    if (typeof parsed.version === "string" && parsed.version.trim()) return parsed.version.trim();
  } catch {
    // fall through
  }
  return "0.0.0";
}

const VERSION = readPackageVersion();

const cli = cac("codex-skill-extractor");

process.on("unhandledRejection", (err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
process.on("uncaughtException", (err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});

cli.option("--codex-home <path>", "Override Codex home directory");
cli.option("--state-dir <path>", "Where to store cache/reports (default: ~/.codex-skill-extractor)");
cli.option("--years <years>", "Comma-separated years", { default: "2025,2026" });
cli.option("--since <date>", "Only scan sessions on/after date (YYYY-MM-DD)");
cli.option("--until <date>", "Only scan sessions on/before date (YYYY-MM-DD)");
cli.option("--mine <spec>", "Model+effort for mining (map/refine), e.g. gpt-5.1-codex-mini-medium", { default: "gpt-5.1-codex-mini-medium" });
cli.option("--reduce <spec>", "Model+effort for reduce clustering, e.g. gpt-5.1-codex-mini-medium", { default: "gpt-5.1-codex-mini-medium" });
cli.option("--generate <spec>", "Model+effort for SKILL.md generation, e.g. gpt-5.2-medium", { default: "gpt-5.2-medium" });
cli.option("--evaluate-model <spec>", "Model+effort for skill evaluation (when --evaluate)", { default: "gpt-5.2-medium" });
cli.option("--dry-run", "Do not write skills/prompts");
cli.option("--out <dir>", "Write generated artifacts to this directory");
cli.option("--install <mode>", "repo|user|none|interactive", { default: "interactive" });
cli.option("--max-sessions <n>", "Limit sessions processed", { default: "0" });
cli.option("--synopsis-mode <mode>", "outcomes-only|balanced", { default: "balanced" });
cli.option("--packet-max-tokens <n>", "Target max tokens per corpus packet", { default: "50000" });
cli.option("--packet-format <format>", "md|json", { default: "md" });
cli.option("--reduce-delta-threshold <ratio>", "Max fraction of new candidates to assign into existing clusters before full reduce (0 disables)", { default: "0.1" });
cli.option("--redact-urls", "Redact URLs in cached text", { default: false });
cli.option("--redact-secrets", "Redact secrets in cached text", { default: true });
cli.option("--include-asset-dirs", "Create scripts/references/assets folders in skills", { default: false });
cli.option("--conflict <strategy>", "Conflict strategy: skip|rename|overwrite|merge", { default: "skip" });
cli.option("--evaluate", "Run a best-effort evaluation of generated skills", { default: false });
cli.option("--ignore-path <substr>", "Skip sessions whose path contains this substring", { default: "" });
cli.option("--ignore-content <regex>", "Skip sessions whose content matches regex", { default: "" });
cli.option("--ignore-workdir <substr>", "Skip sessions whose working directory contains this substring", { default: "" });
cli.option("--verbose", "Verbose logging", { default: false });
cli.option("--json", "Emit JSON logs", { default: false });
cli.option("--plain", "Disable fancy output", { default: false });
cli.option("--no-ui", "Disable fancy output");
cli.option("--reset-cache", "Clear cache before running", { default: false });

function parseYears(value: string): number[] {
  return value
    .split(",")
    .map((v) => Number(v.trim()))
    .filter((v) => Number.isFinite(v));
}

function parseIgnorePaths(value: string): string[] {
  if (!value) return [];
  return value
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);
}

type ReasoningEffort = "minimal" | "low" | "medium" | "high" | "xhigh";

const RefineClusterSchema = Type.Object({
  name: Type.String(),
  description: Type.String()
}, { additionalProperties: false });

type RefineClusterResult = Static<typeof RefineClusterSchema>;

const CanonicalSummarySchema = Type.Object({
  title: Type.String(),
  description: Type.String(),
  intent: Type.String(),
  triggerHints: Type.Array(Type.String()),
  inputs: Type.Array(Type.String()),
  outputs: Type.Array(Type.String()),
  limitations: Type.Array(Type.String())
}, { additionalProperties: false });

const AssignCandidatesSchema = Type.Object({
  assign: Type.Array(Type.Object({
    candidateId: Type.String(),
    clusterId: Type.String()
  }, { additionalProperties: false })),
  newClusters: Type.Array(Type.Object({
    recommendedOutput: Type.Union([Type.Literal("skill"), Type.Literal("prompt"), Type.Literal("skip")]),
    canonical: CanonicalSummarySchema,
    memberCandidateIds: Type.Array(Type.String(), { minItems: 1 })
  }, { additionalProperties: false }))
}, { additionalProperties: false });

type AssignCandidatesResult = Static<typeof AssignCandidatesSchema>;

type SkillMetadata = {
  name: string;
  description: string;
  path: string;
  scope: "repo" | "user";
};

type ModelSpec = {
  spec: string;
  model: string;
  reasoningEffort: ReasoningEffort;
};

const DEFAULT_MINING_SPEC = "gpt-5.1-codex-mini-medium";
const DEFAULT_REDUCE_SPEC = "gpt-5.1-codex-mini-medium";
const DEFAULT_GENERATE_SPEC = "gpt-5.2-medium";
const DEFAULT_EVALUATE_SPEC = "gpt-5.2-medium";

const REASONING_EFFORTS: ReasoningEffort[] = ["minimal", "low", "medium", "high", "xhigh"];

function parseModelSpec(input: string, fallbackEffort: ReasoningEffort = "medium"): ModelSpec {
  const raw = String(input || "").trim();
  if (!raw) {
    throw new Error("Model spec is required, e.g. gpt-5.2-medium");
  }
  const lower = raw.toLowerCase();
  const effort = REASONING_EFFORTS.find((e) => lower.endsWith(`-${e}`));
  if (!effort) {
    return {
      spec: `${raw}-${fallbackEffort}`,
      model: raw,
      reasoningEffort: fallbackEffort
    };
  }
  const model = raw.slice(0, raw.length - effort.length - 1);
  if (!model.trim()) {
    throw new Error(`Invalid model spec "${input}" (missing model before effort suffix)`);
  }
  return {
    spec: `${model}-${effort}`,
    model: model,
    reasoningEffort: effort
  };
}

function getModelSpec(options: any, stage: "mine" | "reduce" | "generate" | "evaluate"): ModelSpec {
  if (stage === "mine") return parseModelSpec(options.mine || DEFAULT_MINING_SPEC);
  if (stage === "reduce") return parseModelSpec(options.reduce || DEFAULT_REDUCE_SPEC);
  if (stage === "generate") return parseModelSpec(options.generate || DEFAULT_GENERATE_SPEC);
  return parseModelSpec(options.evaluateModel || DEFAULT_EVALUATE_SPEC);
}

function buildModelsLine(options: any): string {
  const mine = getModelSpec(options, "mine").spec;
  const reduce = getModelSpec(options, "reduce").spec;
  const generate = getModelSpec(options, "generate").spec;
  let line = `Models: mine ${mine} | reduce ${reduce} | generate ${generate}`;
  if (options.evaluate) {
    const evalSpec = getModelSpec(options, "evaluate").spec;
    line += ` | eval ${evalSpec}`;
  }
  return line;
}

function parseJsonSafe(text: string): any {
  try {
    return JSON.parse(text);
  } catch {
    const match = text.match(/\{[\s\S]*\}/);
    if (match) return JSON.parse(match[0]);
    throw new Error("Failed to parse JSON from Codex response");
  }
}

function oneLine(text: string): string {
  return String(text || "").replace(/\s+/g, " ").trim();
}

const STOPWORDS = new Set([
  "a", "an", "the", "and", "or", "but", "to", "of", "for", "with", "without", "in", "on", "at", "by", "from",
  "is", "are", "be", "as", "that", "this", "these", "those", "it", "its", "into", "over", "under", "up", "down",
  "use", "using", "used", "make", "making"
]);

function tokenize(text: string): Set<string> {
  const cleaned = String(text || "").toLowerCase().replace(/[^a-z0-9]+/g, " ");
  const tokens = cleaned.split(" ").map((t) => t.trim()).filter(Boolean);
  const filtered = tokens.filter((t) => t.length >= 3 && !STOPWORDS.has(t));
  return new Set(filtered);
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let intersection = 0;
  for (const token of a) {
    if (b.has(token)) intersection += 1;
  }
  const union = a.size + b.size - intersection;
  return union > 0 ? intersection / union : 0;
}

function parseSkillFrontMatter(contents: string): { name?: string; description?: string } {
  const match = contents.match(/^---\s*\n([\s\S]*?)\n---\s*\n/);
  if (!match) return {};
  try {
    const data = yaml.parse(match[1] ?? "") as any;
    const name = typeof data?.name === "string" ? data.name.trim() : "";
    const description = typeof data?.description === "string" ? data.description.trim() : "";
    return { name, description };
  } catch {
    return {};
  }
}

async function loadSkillMetadata(baseDir: string, scope: "repo" | "user"): Promise<SkillMetadata[]> {
  if (!fs.existsSync(baseDir)) return [];
  const files = await glob(["**/SKILL.md"], { cwd: baseDir, onlyFiles: true, dot: true });
  const skills: SkillMetadata[] = [];
  for (const relPath of files) {
    const rel = relPath.replace(/\\/g, "/");
    if (rel.startsWith(".system/") || rel.includes("/.system/")) continue;
    if (rel.startsWith("dist/") || rel.includes("/dist/")) continue;
    const fullPath = path.join(baseDir, relPath);
    let contents = "";
    try {
      contents = fs.readFileSync(fullPath, "utf8");
    } catch {
      continue;
    }
    const meta = parseSkillFrontMatter(contents);
    const fallbackName = path.basename(path.dirname(fullPath));
    const name = oneLine(meta.name || fallbackName);
    const description = oneLine(meta.description || "");
    if (!name) continue;
    skills.push({ name, description, path: fullPath, scope });
  }
  return skills;
}

async function gatherSkillMetadata(codexHome: string): Promise<SkillMetadata[]> {
  const paths = getCodexPaths(codexHome);
  const repoSkillsDir = path.join(process.cwd(), ".codex", "skills");
  const [repoSkills, userSkills] = await Promise.all([
    loadSkillMetadata(repoSkillsDir, "repo"),
    loadSkillMetadata(paths.userSkillsDir, "user")
  ]);
  return [...repoSkills, ...userSkills];
}

function buildSimilarSkillsIndex(clusters: Cluster[], skills: SkillMetadata[]): Record<string, SimilarSkill[]> {
  const threshold = 0.18;
  const limit = 3;
  if (!clusters.length || !skills.length) return {};
  const skillTokens = skills.map((skill) => ({
    skill,
    tokens: tokenize(`${skill.name} ${skill.description}`)
  }));
  const index: Record<string, SimilarSkill[]> = {};
  for (const cluster of clusters) {
    const clusterText = [
      cluster.canonical.title,
      cluster.canonical.description,
      cluster.canonical.intent,
      ...(cluster.canonical.triggerHints || [])
    ].join(" ");
    const clusterTokens = tokenize(clusterText);
    if (!clusterTokens.size) continue;
    const scored: SimilarSkill[] = [];
    for (const entry of skillTokens) {
      const score = jaccard(clusterTokens, entry.tokens);
      if (score < threshold) continue;
      scored.push({
        name: entry.skill.name,
        description: entry.skill.description,
        scope: entry.skill.scope,
        path: entry.skill.path,
        score
      });
    }
    scored.sort((a, b) => b.score - a.score);
    if (scored.length) index[cluster.clusterId] = scored.slice(0, limit);
  }
  return index;
}

function syncSdkCodexHomeAuth(codexHome: string, sdkCodexHome: string): void {
  const files: Array<{ name: string; mode?: number }> = [
    { name: "auth.json", mode: 0o600 },
    { name: "config.toml" },
    { name: "config.json" }
  ];

  for (const file of files) {
    const src = path.join(codexHome, file.name);
    if (!fs.existsSync(src)) continue;
    const dest = path.join(sdkCodexHome, file.name);
    try {
      fs.copyFileSync(src, dest);
      if (file.mode != null) fs.chmodSync(dest, file.mode);
    } catch {
      // Best-effort: allow env-based auth (OPENAI_API_KEY/CODEX_API_KEY) to still work.
    }
  }
}

function loadSkillCreatorRubric(codexHome: string): string {
  const rubricPath = path.join(codexHome, "skills", ".system", "skill-creator", "SKILL.md");
  if (!fs.existsSync(rubricPath)) {
    throw new Error(`Skill-creator rubric not found at ${rubricPath}`);
  }
  return fs.readFileSync(rubricPath, "utf8");
}

function createReporterFromOptions(options: any) {
  const noUi = Boolean(options.ui === false || options.noUi === true);
  const plain = Boolean(
    options.plain ||
    noUi ||
    options.json ||
    options.verbose ||
    !process.stdout.isTTY
  );
  return createReporter({ plain, verbose: options.verbose, json: options.json });
}

type DigestBuildResult = {
  cache: FileCache;
  manifest: Manifest;
  scanStats: ScanStats;
  diff: ReturnType<typeof diffManifest>;
  activeRolloutKeys: string[];
  parsedCount: number;
  skippedContent: number;
  skippedWorkdir: number;
};

function getCache(codexHome: string, stateDir: string): FileCache {
  const paths = getExtractorProfilePaths(stateDir, codexHome);
  const cache = new FileCache(paths.cacheDir);
  cache.init(VERSION);
  return cache;
}

async function resetCache(codexHome: string, stateDir: string): Promise<void> {
  const paths = getExtractorProfilePaths(stateDir, codexHome);
  if (fs.existsSync(paths.cacheDir)) {
    fs.rmSync(paths.cacheDir, { recursive: true, force: true });
  }
}

async function runSelfCheck(codexHome: string, stateDir: string, reporter?: Reporter) {
  const paths = getCodexPaths(codexHome);
  const state = getExtractorProfilePaths(stateDir, codexHome);
  if (!fs.existsSync(paths.codexHome)) {
    throw new Error(`Codex home not found: ${paths.codexHome}`);
  }
  if (!fs.existsSync(paths.sessionsDir)) {
    throw new Error(`Sessions directory not found: ${paths.sessionsDir}`);
  }
  const which = spawnSync("which", ["codex"], { stdio: "ignore" });
  if (which.status !== 0) {
    if (reporter) reporter.warn("codex binary not found in PATH. (This is OK; the extractor uses the Codex SDK.)");
    else console.warn("codex binary not found in PATH. (This is OK; the extractor uses the Codex SDK.)");
  }
  const hasEnvAuth = Boolean(process.env.OPENAI_API_KEY || process.env.CODEX_API_KEY);
  const authPath = path.join(paths.codexHome, "auth.json");
  if (!hasEnvAuth && !fs.existsSync(authPath)) {
    if (reporter) reporter.warn("No Codex auth found (missing ~/.codex/auth.json and no OPENAI_API_KEY/CODEX_API_KEY). Mining will fail.");
    else console.warn("No Codex auth found (missing ~/.codex/auth.json and no OPENAI_API_KEY/CODEX_API_KEY). Mining will fail.");
  }
  ensureDir(state.cacheDir);
  ensureDir(state.reportsDir);
  ensureDir(state.sdkCodexHome);
  syncSdkCodexHomeAuth(paths.codexHome, state.sdkCodexHome);
  if (reporter) reporter.info("Self-check OK.");
  else console.log("Self-check OK.");
}

async function runScan(options: any) {
  const reporter = createReporterFromOptions(options);
  const logger = createLogger({ verbose: options.verbose, json: options.json });
  const codexHome = resolveCodexHome(options.codexHome);
  const stateDir = resolveStateDir(options.stateDir);
  if (options.resetCache) await resetCache(codexHome, stateDir);
  const cache = getCache(codexHome, stateDir);
  const manifestPrev = cache.readManifest();
  const { manifest, stats } = await scanSessions({
    codexHome,
    years: parseYears(options.years),
    since: options.since,
    until: options.until,
    ignorePaths: parseIgnorePaths(options.ignorePath)
  });
  const diff = diffManifest(manifest, manifestPrev);

  cache.writeManifest({
    ...manifest,
    createdAt: manifestPrev?.createdAt || manifest.createdAt,
    updatedAt: new Date().toISOString()
  });

  const ignored = stats.ignoredPath + stats.ignoredDate + stats.ignoredInvalidDate;
  reporter.section("Scan overview");
  reporter.scanOverview({
    sessionsFound: Object.keys(manifest.entries).length,
    newOrChanged: diff.newOrChanged.length,
    ignored
  });
  if (options.verbose || options.json) {
    logger.info(`Found ${Object.keys(manifest.entries).length} rollout files.`);
    logger.info(`New/changed: ${diff.newOrChanged.length}, unchanged: ${diff.unchanged.length}`);
  }

  if (options.list) {
    diff.newOrChanged.forEach((entry) => reporter.info(`NEW: ${entry.rolloutPath}`));
  }
}

async function buildDigests(
  options: any,
  reporter?: Reporter,
  parseLabel = "Parsing sessions",
  scanOverride?: ScanResult
): Promise<DigestBuildResult> {
  const logger = createLogger({ verbose: options.verbose, json: options.json });
  const codexHome = resolveCodexHome(options.codexHome);
  const stateDir = resolveStateDir(options.stateDir);
  if (options.resetCache) await resetCache(codexHome, stateDir);
  const cache = getCache(codexHome, stateDir);
  const scanResult = scanOverride ?? await scanSessions({
    codexHome,
    years: parseYears(options.years),
    since: options.since,
    until: options.until,
    ignorePaths: parseIgnorePaths(options.ignorePath)
  });
  const { manifest, stats: scanStats } = scanResult;
  const previous = cache.readManifest();
  const diff = diffManifest(manifest, previous);
  const maxSessions = Number(options.maxSessions || 0);
  const orderedEntries = Object.values(manifest.entries).sort((a, b) => {
    if (a.date !== b.date) return b.date.localeCompare(a.date);
    if (a.mtimeMs !== b.mtimeMs) return b.mtimeMs - a.mtimeMs;
    return a.rolloutPath.localeCompare(b.rolloutPath);
  });
  const activeEntries = maxSessions > 0 ? orderedEntries.slice(0, maxSessions) : orderedEntries;
  const prevEntriesByPath = previous?.entries || {};
  const toProcess = activeEntries.filter((entry) => {
    const prev = prevEntriesByPath[entry.rolloutPath];
    const changed = !prev || prev.rolloutKey !== entry.rolloutKey;
    if (changed) return true;
    try {
      return cache.readDigest(entry.rolloutKey) == null;
    } catch {
      return true;
    }
  });

  if (options.verbose || options.json) {
    logger.info(`Scan summary: ${Object.keys(manifest.entries).length} sessions, ${diff.newOrChanged.length} new/changed.`);
  }
  if (reporter) {
    const ignored = scanStats.ignoredPath + scanStats.ignoredDate + scanStats.ignoredInvalidDate;
    reporter.section("Scan overview");
    reporter.scanOverview({
      sessionsFound: Object.keys(manifest.entries).length,
      newOrChanged: diff.newOrChanged.length,
      ignored
    });
    if (ignored) {
      reporter.info(
        `Ignored breakdown: path ${scanStats.ignoredPath} | date ${scanStats.ignoredDate} | invalid-date ${scanStats.ignoredInvalidDate}`
      );
    }
    reporter.info(`Source: ${path.join(codexHome, "sessions")}`);
    if (options.ignorePath) reporter.info(`Ignore path contains: ${options.ignorePath}`);
    if (options.ignoreContent) reporter.info("Ignore content: regex provided");
    if (options.ignoreWorkdir) reporter.info(`Ignore workdir contains: ${options.ignoreWorkdir}`);
    if (options.since || options.until) {
      reporter.info(`Filter range: ${options.since || "start"} -> ${options.until || "now"}`);
    }
    const activeLabel = maxSessions > 0 ? ` (limit ${maxSessions})` : "";
    reporter.info(`Processing ${toProcess.length}/${activeEntries.length} sessions${activeLabel}`);
    reporter.section("Stage progress");
  }
  if (options.verbose || options.json) logger.info(`Parsing ${toProcess.length} rollout files...`);

  const ignoreRegex = options.ignoreContent ? new RegExp(options.ignoreContent, "i") : null;
  const ignoreWorkdirs = parseIgnorePaths(options.ignoreWorkdir);
  const progress = reporter?.startProgress(parseLabel, toProcess.length);
  let processed = 0;
  let skippedContent = 0;
  let skippedWorkdir = 0;

  for (const entry of toProcess) {
    if (ignoreRegex) {
      const shouldSkip = await fileContainsPattern(entry.rolloutPath, ignoreRegex);
      if (shouldSkip) {
        skippedContent += 1;
        if (options.verbose || options.json) logger.info(`Skipping ${entry.rolloutPath} (ignore-content match)`);
        processed += 1;
        progress?.update(processed, { detail: "skip content" });
        continue;
      }
    }
    const digest = await parseRolloutFile({
      filePath: entry.rolloutPath,
      sessionId: entry.sessionId,
      date: entry.date,
      rolloutPath: entry.rolloutPath,
      redactUrls: Boolean(options.redactUrls),
      redactSecrets: options.redactSecrets !== false
    });
    if (digest.workingDirectory && ignoreWorkdirs.some((w) => digest.workingDirectory!.includes(w))) {
      skippedWorkdir += 1;
      if (options.verbose || options.json) logger.info(`Skipping ${entry.rolloutPath} (ignore-workdir match)`);
      processed += 1;
      progress?.update(processed, { detail: "skip workdir" });
      continue;
    }
    cache.writeDigest(entry.rolloutKey, digest);
    processed += 1;
    progress?.update(processed);
  }

  progress?.stop(`Parsed ${processed} sessions.`);

  cache.writeManifest({
    ...manifest,
    createdAt: previous?.createdAt || manifest.createdAt,
    updatedAt: new Date().toISOString()
  });

  const availableDigestKeys = new Set(cache.listDigestKeys());
  const activeRolloutKeys = activeEntries.map((e) => e.rolloutKey).filter((k) => availableDigestKeys.has(k));

  return {
    cache,
    manifest,
    scanStats,
    diff,
    activeRolloutKeys,
    parsedCount: processed,
    skippedContent,
    skippedWorkdir
  };
}

function createEngine(options: any, spec: ModelSpec): Engine {
  const codexHome = resolveCodexHome(options.codexHome);
  const stateDir = resolveStateDir(options.stateDir);
  const sdkCodexHome = getExtractorPaths(stateDir).sdkCodexHome;
  ensureDir(sdkCodexHome);
  syncSdkCodexHomeAuth(codexHome, sdkCodexHome);
  const config = {
    model: spec.model,
    reasoningEffort: spec.reasoningEffort,
    sdkCodexHome,
    // The extractor doesn't need a git repo, but Codex will refuse to run in "untrusted" dirs
    // unless skipGitRepoCheck is set (otherwise we can hit a misleading write EPIPE).
    skipGitRepoCheck: true,
    workingDirectory: process.cwd()
  } as const;
  return new SdkEngine(config);
}

function formatCompact(value: number): string {
  return new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(value);
}

function truncateLabel(value: string, max = 48): string {
  if (value.length <= max) return value;
  return `${value.slice(0, Math.max(0, max - 3))}...`;
}

function formatDurationSeconds(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function formatPacketRate(rate: number): string {
  if (!(rate > 0)) return "0 pkt/s";
  if (rate >= 1) return `${rate.toFixed(2)} pkt/s`;
  const secondsPerPacket = 1 / rate;
  const value = secondsPerPacket >= 10 ? String(Math.round(secondsPerPacket)) : secondsPerPacket.toFixed(1);
  return `${value} s/pkt`;
}

function formatUserFacingError(err: unknown): string {
  const code = err && typeof err === "object" && "code" in err ? (err as any).code : undefined;
  const raw = err instanceof Error ? err.message : String(err);
  if (code === "EPIPE" || /write EPIPE/i.test(raw)) {
    return [
      "Codex subprocess closed early (EPIPE).",
      "This is often caused by running Codex outside a trusted directory (not a git repo).",
      "Workaround: run `codex-skill-extractor` from inside any git repo.",
    ].join(" ");
  }
  if (/401/.test(raw) || /unauthorized/i.test(raw)) {
    return [
      "Codex request failed (401 Unauthorized).",
      "Make sure you are authenticated (e.g. set OPENAI_API_KEY) and that your account has access to the selected model.",
    ].join(" ");
  }
  return raw;
}

function parseDeltaThreshold(value: any): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return num;
}

type SynopsisBuildResult = DigestBuildResult & {
  synopses: SessionSynopsis[];
  synopsisKeys: string[];
  synopsesUpToDate: boolean;
  synopsisOptionsHash: string;
};

type PacketBuildResult = SynopsisBuildResult & {
  packets: CorpusPacket[];
  packetsUpToDate: boolean;
  packetOptionsHash: string;
};

type MiningBuildResult = PacketBuildResult & {
  candidates: Candidate[];
  miningUpToDate: boolean;
  miningCalls: number;
  miningUsage: EngineUsage | null;
};

type CodexClustersBuildResult = MiningBuildResult & {
  clusters: Cluster[];
  clustersUpToDate: boolean;
  reduceCalls: number;
  reduceUsage: EngineUsage | null;
};

function loadActiveDigests(cache: FileCache, manifest: Manifest, keys: string[]): SessionDigest[] {
  const byKey = new Map(Object.values(manifest.entries).map((e) => [e.rolloutKey, e]));
  const digests: SessionDigest[] = [];
  for (const key of keys) {
    const digest = cache.readDigest(key);
    if (!digest) continue;
    const entry = byKey.get(key);
    if (!entry) continue;
    digests.push(digest);
  }
  return digests;
}

function loadSynopses(cache: FileCache, keys: string[]): SessionSynopsis[] {
  const synopses: SessionSynopsis[] = [];
  for (const key of keys) {
    const synopsis = cache.readSynopsis(key);
    if (synopsis) synopses.push(synopsis);
  }
  return synopses;
}

function loadPackets(cache: FileCache, packetIds: string[]): CorpusPacket[] {
  const packets: CorpusPacket[] = [];
  for (const id of packetIds) {
    const packet = cache.readPacket(id);
    if (packet) packets.push(packet);
  }
  return packets;
}

function usageTokenTotals(usage: EngineUsage | null): { input: number; cached: number; output: number; total: number } {
  const input = usage?.inputTokens || 0;
  const cached = usage?.cachedInputTokens || 0;
  const output = usage?.outputTokens || 0;
  return { input, cached, output, total: input + cached + output };
}

function usageToMiningIndexUsage(usage: EngineUsage | null): { inputTokens: number; cachedInputTokens: number; outputTokens: number } {
  return {
    inputTokens: usage?.inputTokens || 0,
    cachedInputTokens: usage?.cachedInputTokens || 0,
    outputTokens: usage?.outputTokens || 0
  };
}

function getManifestRange(manifest: Manifest | null): { since?: string; until?: string } {
  if (!manifest) return {};
  const dates = Object.values(manifest.entries)
    .map((e) => e.date)
    .filter((d) => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d));
  if (dates.length === 0) return {};
  dates.sort();
  return { since: dates[0], until: dates[dates.length - 1] };
}

const SYNOPSIS_PIPELINE_VERSION = 4;
const PACKET_PIPELINE_VERSION = 2;
const MINING_PIPELINE_VERSION = 2;
const CLUSTER_PIPELINE_VERSION = 2;

function promptHash(fileName: string): string {
  return sha1(loadPromptFile(fileName));
}

function miningOptionsHash(options: any): string {
  const spec = getModelSpec(options, "mine");
  return sha1(JSON.stringify({
    v: MINING_PIPELINE_VERSION,
    model: spec.model,
    reasoningEffort: spec.reasoningEffort,
    prompts: {
      map: promptHash("mining_map.md"),
      refine: promptHash("mining_refine.md")
    }
  }));
}

function clusterOptionsHash(options: any): string {
  const spec = getModelSpec(options, "reduce");
  return sha1(JSON.stringify({
    v: CLUSTER_PIPELINE_VERSION,
    model: spec.model,
    reasoningEffort: spec.reasoningEffort,
    prompts: {
      reduce: promptHash("mining_reduce.md")
    }
  }));
}

function synopsisOptionsHash(options: any): string {
  return sha1(JSON.stringify({
    v: SYNOPSIS_PIPELINE_VERSION,
    mode: String(options.synopsisMode || "balanced")
  }));
}

function packetOptionsHash(options: any): string {
  return sha1(JSON.stringify({
    v: PACKET_PIPELINE_VERSION,
    maxTokens: Number(options.packetMaxTokens || 0),
    format: String(options.packetFormat || "md")
  }));
}

async function buildSynopses(
  options: any,
  reporter?: Reporter,
  digestResult?: DigestBuildResult,
  label = "Building synopses"
): Promise<SynopsisBuildResult> {
  const digest = digestResult ?? await buildDigests(options, reporter);
  const cache = digest.cache;
  const keys = digest.activeRolloutKeys;
  const digestKeysHash = sha1([...keys].sort().join("|"));
  const optionsHash = synopsisOptionsHash(options);

  const index = cache.readSynopsesIndex();
  const shouldRebuildAll = Boolean(index && index.optionsHash !== optionsHash);
  if (index && index.digestKeysHash === digestKeysHash && index.optionsHash === optionsHash) {
    return {
      ...digest,
      synopses: loadSynopses(cache, index.synopsisKeys),
      synopsisKeys: index.synopsisKeys,
      synopsesUpToDate: true,
      synopsisOptionsHash: optionsHash
    };
  }

  const digestsByKey = new Map(Object.values(digest.manifest.entries).map((e) => [e.rolloutKey, e]));
  const progress = reporter?.startProgress(label, keys.length);
  let processed = 0;

  for (const key of keys) {
    const existing = cache.readSynopsis(key);
    if (existing && !shouldRebuildAll) {
      processed += 1;
      progress?.update(processed);
      continue;
    }
    const entry = digestsByKey.get(key);
    const digestObj = cache.readDigest(key);
    if (!entry || !digestObj) {
      processed += 1;
      progress?.update(processed, { detail: "missing digest" });
      continue;
    }
    const synopsis = buildSynopsisFromDigest(digestObj, {
      mode: options.synopsisMode === "outcomes-only" ? "outcomes-only" : "balanced"
    });
    cache.writeSynopsis(key, synopsis);
    processed += 1;
    progress?.update(processed);
  }

  progress?.stop(`Built synopses for ${processed} sessions.`);
  cache.writeSynopsesIndex({
    schemaVersion: 1,
    createdAt: index?.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    digestKeysHash,
    optionsHash,
    synopsisKeys: keys
  });

  return {
    ...digest,
    synopses: loadSynopses(cache, keys),
    synopsisKeys: keys,
    synopsesUpToDate: false,
    synopsisOptionsHash: optionsHash
  };
}

async function buildPackets(
  options: any,
  reporter?: Reporter,
  synopsisResult?: SynopsisBuildResult,
  label = "Packing corpus"
): Promise<PacketBuildResult> {
  const syn = synopsisResult ?? await buildSynopses(options, reporter);
  const cache = syn.cache;
  const synopsisKeysHash = sha1(JSON.stringify({
    keys: [...syn.synopsisKeys].sort(),
    synopsisOptionsHash: syn.synopsisOptionsHash
  }));
  const optionsHash = packetOptionsHash(options);
  const index = cache.readPacketsIndex();

  if (index && index.synopsisKeysHash === synopsisKeysHash && index.optionsHash === optionsHash) {
    return {
      ...syn,
      packets: loadPackets(cache, index.packetIds),
      packetsUpToDate: true,
      packetOptionsHash: optionsHash
    };
  }

  const codexHome = resolveCodexHome(options.codexHome);
  const stateDir = resolveStateDir(options.stateDir);
  const packetsDir = path.join(getExtractorProfilePaths(stateDir, codexHome).cacheDir, "packets");
  const maxTokens = Number(options.packetMaxTokens || 50000);
  const format = options.packetFormat === "json" ? "json" : "md";

  const spinner = reporter?.startSpinner(label);
  const grouped = packetizeSynopsesWithContents(syn.synopses, { maxTokens, format, packetsDir });
  for (const { packet, contents } of grouped) {
    cache.writePacket(packet, contents);
  }
  cache.writePacketsIndex({
    schemaVersion: 1,
    createdAt: index?.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    synopsisKeysHash,
    optionsHash,
    packetIds: grouped.map((g) => g.packet.packetId)
  });
  spinner?.succeed(`Packed ${grouped.length} corpus packets.`);

  return {
    ...syn,
    packets: grouped.map((g) => g.packet),
    packetsUpToDate: false,
    packetOptionsHash: optionsHash
  };
}

async function mineCandidates(
  options: any,
  reporter?: Reporter,
  packetResult?: PacketBuildResult,
  label = "Mining candidates"
): Promise<MiningBuildResult> {
  const result = packetResult ?? await buildPackets(options, reporter);
  const cache = result.cache;
  const packets = result.packets;
  const packetIdsHash = sha1(packets.map((p) => p.packetId).sort().join("|"));
  const index = cache.readMiningIndex();
  const optionsHash = miningOptionsHash(options);

  if (index && index.packetIdsHash === packetIdsHash && index.optionsHash === optionsHash) {
    return {
      ...result,
      candidates: cache.listCandidates(),
      miningUpToDate: true,
      miningCalls: index.llm?.calls || 0,
      miningUsage: index.llm
        ? { inputTokens: index.llm.inputTokens, cachedInputTokens: index.llm.cachedInputTokens, outputTokens: index.llm.outputTokens }
        : null
    };
  }

  const digests = loadActiveDigests(cache, result.manifest, result.activeRolloutKeys);
  const digestsBySessionId = new Map(digests.map((d) => [d.sessionId, d]));
  const packetsWithContents = packets
    .map((packet) => ({ packetId: packet.packetId, contents: cache.readPacketContents(packet) || "" }))
    .filter((p) => p.contents.trim().length > 0);

  const progress = reporter?.startProgress(label, packetsWithContents.length);
  const miningSpec = getModelSpec(options, "mine");
  const engine = createEngine(options, miningSpec);
  const startedAt = Date.now();
  const totalPackets = packetsWithContents.length;

  try {
    const { candidates, stats } = await mineCandidatesFromPackets({
      engine,
      packets: packetsWithContents,
      digestsBySessionId,
      readPacketResult: (packetId) => {
        const existing = cache.readPacketMiningResult(packetId);
        if (!existing || existing.optionsHash !== optionsHash) return null;
        return existing;
      },
      writePacketResult: (packetId, candidateIds, usage) => {
        cache.writePacketMiningResult({
          schemaVersion: 1,
          createdAt: new Date().toISOString(),
          optionsHash,
          packetId,
          candidateIds,
          llm: usage ? usageToMiningIndexUsage(usage) : undefined
        });
      },
      readCandidate: (id) => cache.readCandidate(id),
      writeCandidate: (candidate) => cache.writeCandidate(candidate),
      readRefinement: (candidateId, inputHash) => {
        const existing = cache.readCandidateRefinement(candidateId);
        if (!existing || existing.optionsHash !== optionsHash || existing.inputHash !== inputHash) return null;
        try {
          validateOrThrow(CandidateDraftSchema, existing.draft, "CandidateDraft");
          return existing.draft as any;
        } catch {
          return null;
        }
      },
      writeRefinement: (candidateId, inputHash, draft, usage) => {
        cache.writeCandidateRefinement({
          schemaVersion: 1,
          createdAt: new Date().toISOString(),
          candidateId,
          optionsHash,
          inputHash,
          draft,
          llm: usage ? usageToMiningIndexUsage(usage) : undefined
        });
      },
      refinementSalt: optionsHash,
      onProgress: (p) => {
        const totals = usageTokenTotals(p.usage);
        const elapsed = (Date.now() - startedAt) / 1000;
        const rate = elapsed > 0 ? p.processed / elapsed : 0;
        const eta = rate > 0 ? (totalPackets - p.processed) / rate : 0;
        const etaLabel = p.processed < totalPackets ? `eta ${formatDurationSeconds(eta)}` : "eta 0:00";
        const rateLabel = formatPacketRate(rate);
        const tokenLabel = p.usage
          ? `tokens ${formatCompact(totals.total)} · calls ${p.calls} · ${rateLabel} · ${etaLabel}`
          : `calls ${p.calls} · ${rateLabel} · ${etaLabel}`;
        const last = p.lastPacket;
        let detail: string | undefined;
        if (last) {
          const top = last.topTitles.length
            ? ` · top: ${last.topTitles.map((t) => `"${truncateLabel(t, 32)}"`).join(", ")}`
            : "";
          detail = `${last.candidateCount > 0 ? `+${last.candidateCount}` : "0"} candidates${top}`;
        }
        progress?.update(p.processed, { detail, extra: tokenLabel });
      }
    });

    progress?.stop(`Mined ${candidates.length} candidates.`);

    cache.writeMiningIndex({
      schemaVersion: 1,
      createdAt: index?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      packetIdsHash,
      optionsHash,
      candidateIds: candidates.map((c) => c.candidateId),
      llm: stats.usage
        ? { calls: stats.calls, ...usageToMiningIndexUsage(stats.usage) }
        : { calls: stats.calls, inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 }
    });

    return {
      ...result,
      candidates,
      miningUpToDate: false,
      miningCalls: stats.calls,
      miningUsage: stats.usage
    };
  } catch (err) {
    progress?.fail("Mining candidates failed.");
    throw err;
  }
}

async function assignNewCandidatesToClusters(params: {
  engine: Engine;
  clusters: Cluster[];
  candidates: Candidate[];
  newCandidates: Candidate[];
  onProgress?: (usage: EngineUsage | null) => void;
}): Promise<{ clusters: Cluster[]; usage: EngineUsage | null; calls: number } | null> {
  if (params.newCandidates.length === 0) return null;
  const clusterSummaries = params.clusters.map((cluster) => ({
    clusterId: cluster.clusterId,
    recommendedOutput: cluster.recommendedOutput,
    canonical: cluster.canonical,
    evidence: cluster.evidence.slice(0, 2).map((e) => e.excerpt)
  }));
  const candidateSummaries = params.newCandidates.map((candidate) => ({
    candidateId: candidate.candidateId,
    classification: candidate.classification,
    title: candidate.title,
    description: candidate.description,
    intent: candidate.intent,
    triggerHints: candidate.triggerHints,
    inputs: candidate.inputs,
    outputs: candidate.outputs,
    limitations: candidate.limitations,
    evidence: candidate.supportingSessions
      .slice(0, 2)
      .flatMap((s) => s.evidenceQuotes || [])
      .slice(0, 2)
  }));

  const prompt = renderPromptFile("assign_candidates.md", {
    EXISTING_CLUSTERS_JSON: JSON.stringify({ clusters: clusterSummaries }, null, 2),
    NEW_CANDIDATES_JSON: JSON.stringify({ candidates: candidateSummaries }, null, 2)
  });
  const run = await params.engine.run(prompt, { outputSchema: AssignCandidatesSchema });
  params.onProgress?.(run.usage);
  const parsed = parseJsonSafe(run.text) as AssignCandidatesResult;
  validateOrThrow(AssignCandidatesSchema, parsed, "AssignCandidates");

  const newIds = new Set(params.newCandidates.map((c) => c.candidateId));
  const seen = new Set<string>();
  const assignMap = new Map<string, string[]>();
  let invalid = false;

  for (const assign of parsed.assign) {
    if (!newIds.has(assign.candidateId)) {
      invalid = true;
      continue;
    }
    if (seen.has(assign.candidateId)) {
      invalid = true;
      continue;
    }
    const target = params.clusters.find((c) => c.clusterId === assign.clusterId);
    if (!target) {
      invalid = true;
      continue;
    }
    seen.add(assign.candidateId);
    const list = assignMap.get(assign.clusterId) || [];
    list.push(assign.candidateId);
    assignMap.set(assign.clusterId, list);
  }

  const newClusterDrafts = parsed.newClusters || [];
  for (const draft of newClusterDrafts) {
    const memberIds = Array.from(new Set(draft.memberCandidateIds));
    if (memberIds.length === 0) {
      invalid = true;
      continue;
    }
    for (const id of memberIds) {
      if (!newIds.has(id) || seen.has(id)) {
        invalid = true;
        continue;
      }
    }
    for (const id of memberIds) seen.add(id);
  }

  if (invalid || seen.size !== newIds.size) return null;

  const candidatesById = new Map(params.candidates.map((c) => [c.candidateId, c]));
  const clustersById = new Map(params.clusters.map((c) => [c.clusterId, c]));

  for (const [clusterId, memberIds] of assignMap) {
    const base = clustersById.get(clusterId);
    if (!base) continue;
    const combined = Array.from(new Set([...base.memberCandidateIds, ...memberIds]));
    const updated = buildClusterFromCandidates({
      canonical: base.canonical,
      recommendedOutput: base.recommendedOutput,
      memberCandidateIds: combined,
      candidatesById,
      clusterId: base.clusterId
    });
    clustersById.set(clusterId, updated);
  }

  for (const draft of newClusterDrafts) {
    const cluster = buildClusterFromCandidates({
      canonical: draft.canonical,
      recommendedOutput: draft.recommendedOutput,
      memberCandidateIds: draft.memberCandidateIds,
      candidatesById
    });
    clustersById.set(cluster.clusterId, cluster);
  }

  return {
    clusters: Array.from(clustersById.values()),
    usage: run.usage,
    calls: 1
  };
}

async function buildCodexClusters(
  options: any,
  reporter?: Reporter,
  miningResult?: MiningBuildResult,
  label = "Consolidating clusters"
): Promise<CodexClustersBuildResult> {
  const result = miningResult ?? await mineCandidates(options, reporter);
  const cache = result.cache;
  const candidates = result.candidates;
  const candidateIdsHash = sha1(candidates.map((c) => c.candidateId).sort().join("|"));
  const index = cache.readClustersIndex();
  const optionsHash = clusterOptionsHash(options);

  if (index && index.candidateIdsHash === candidateIdsHash && index.optionsHash === optionsHash) {
    return {
      ...result,
      clusters: cache.listClusters(),
      clustersUpToDate: true,
      reduceCalls: 0,
      reduceUsage: null
    };
  }

  const existingClusters = index
    ? cache.listClusters().filter((c) => !index.clusterIds?.length || index.clusterIds.includes(c.clusterId))
    : [];
  const deltaThreshold = parseDeltaThreshold(options.reduceDeltaThreshold);
  if (existingClusters.length && deltaThreshold > 0 && index?.optionsHash === optionsHash) {
    const existingCandidateIds = new Set(existingClusters.flatMap((c) => c.memberCandidateIds));
    const currentCandidateIds = new Set(candidates.map((c) => c.candidateId));
    let removedCount = 0;
    for (const id of existingCandidateIds) {
      if (!currentCandidateIds.has(id)) removedCount += 1;
    }
    const newCandidates = candidates.filter((c) => !existingCandidateIds.has(c.candidateId));
    const newRatio = candidates.length ? newCandidates.length / candidates.length : 0;
    if (removedCount === 0 && newCandidates.length > 0 && newRatio <= deltaThreshold) {
      const spinner = reporter?.startSpinner("Assigning new candidates");
      const reduceSpec = getModelSpec(options, "reduce");
      const engine = createEngine(options, reduceSpec);
      try {
        const delta = await assignNewCandidatesToClusters({
          engine,
          clusters: existingClusters,
          candidates,
          newCandidates,
          onProgress: (usage) => {
            if (!usage) return;
            const totals = usageTokenTotals(usage);
            spinner?.update(`Assigning new candidates (tokens ${formatCompact(totals.total)})`);
          }
        });
        if (delta) {
          spinner?.succeed(`Assigned ${newCandidates.length} new candidates into ${delta.clusters.length} clusters.`);
          for (const cluster of delta.clusters) cache.writeCluster(cluster);
          cache.writeClustersIndex({
            schemaVersion: 1,
            createdAt: index?.createdAt || new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            candidateIdsHash,
            optionsHash,
            clusterIds: delta.clusters.map((c) => c.clusterId)
          });
          return {
            ...result,
            clusters: delta.clusters,
            clustersUpToDate: false,
            reduceCalls: delta.calls,
            reduceUsage: delta.usage
          };
        }
        spinner?.fail("Delta assignment incomplete; falling back to full reduce.");
      } catch (err) {
        spinner?.fail("Delta assignment failed; falling back to full reduce.");
      }
    }
  }

  const spinner = reporter?.startSpinner(label);
  const reduceSpec = getModelSpec(options, "reduce");
  const engine = createEngine(options, reduceSpec);
  let consolidated: Awaited<ReturnType<typeof consolidateCandidatesToClusters>>;
  try {
    consolidated = await consolidateCandidatesToClusters({
      engine,
      candidates,
      onProgress: (p) => {
        if (!p.usage) return;
        const totals = usageTokenTotals(p.usage);
        spinner?.update(`Consolidating clusters (tokens ${formatCompact(totals.total)}, calls ${p.calls})`);
      }
    });
  } catch (err) {
    spinner?.fail("Consolidating clusters failed.");
    throw err;
  }
  spinner?.succeed(`Built ${consolidated.clusters.length} clusters.`);

  for (const cluster of consolidated.clusters) cache.writeCluster(cluster);
  cache.writeClustersIndex({
    schemaVersion: 1,
    createdAt: index?.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    candidateIdsHash,
    optionsHash,
    clusterIds: consolidated.clusters.map((c) => c.clusterId)
  });

  return {
    ...result,
    clusters: consolidated.clusters,
    clustersUpToDate: false,
    reduceCalls: consolidated.calls,
    reduceUsage: consolidated.usage
  };
}

async function refineClusterDecisions(params: {
  options: any;
  reporter: Reporter;
  decisions: ClusterDecision[];
  clusters: Cluster[];
}): Promise<void> {
  const targets = params.decisions.filter((d) => d.refineNote && d.outputType !== "skip");
  if (targets.length === 0) return;
  if (params.options.dryRun) {
    params.reporter.info("[dry-run] Skipping name/description refinement.");
    return;
  }
  const generateSpec = getModelSpec(params.options, "generate");
  const engine = createEngine(params.options, generateSpec);
  for (const decision of targets) {
    const cluster = params.clusters.find((c) => c.clusterId === decision.clusterId);
    if (!cluster) continue;
    const payload = {
      recommendedOutput: cluster.recommendedOutput,
      canonical: cluster.canonical,
      evidence: cluster.evidence.slice(0, 2).map((e) => e.excerpt)
    };
    const prompt = renderPromptFile("refine_cluster.md", {
      CLUSTER_JSON: JSON.stringify(payload, null, 2),
      REFINE_NOTE: decision.refineNote || ""
    });
    const run = await engine.run(prompt, { outputSchema: RefineClusterSchema });
    const parsed = parseJsonSafe(run.text) as RefineClusterResult;
    validateOrThrow(RefineClusterSchema, parsed, "RefineCluster");
    const nextName = oneLine(parsed.name);
    const nextDesc = oneLine(parsed.description);
    if (nextName) decision.name = nextName;
    if (nextDesc) decision.description = nextDesc;
    params.reporter.info(`Refined: ${cluster.canonical.title} -> ${decision.name}`);
  }
}

async function reviewAndGenerateFromClusters(params: {
  options: any;
  reporter: Reporter;
  clusters: Cluster[];
  codexHome: string;
  stateDir: string;
  state: ReturnType<typeof getExtractorProfilePaths>;
  cache: FileCache;
}): Promise<void> {
  let clusters = params.clusters;
  const suggestedTitles = [...clusters]
    .sort((a, b) => (b.scores?.value || 0) - (a.scores?.value || 0))
    .slice(0, 3)
    .map((c) => c.canonical.title);
  params.reporter.suggested(suggestedTitles);

  let decisions: ClusterDecision[];
  if (params.options.install === "interactive") {
    const skillMetadata = await gatherSkillMetadata(params.codexHome);
    const similarSkills = buildSimilarSkillsIndex(clusters, skillMetadata);
    const priorUiState = params.cache.readUiState<{ decisions?: ClusterDecision[] }>();
    const preselectedIds = priorUiState?.decisions
      ?.filter((d) => d.outputType !== "skip")
      .map((d) => d.clusterId) || [];
    const selected = await runInteractiveSelectionWithContext({ clusters, similarSkills, preselectedIds });
    if (selected == null) {
      params.reporter.info("Review canceled.");
      return;
    }
    decisions = selected;
  } else {
    decisions = clusters.map((cluster) => ({
      clusterId: cluster.clusterId,
      outputType: cluster.recommendedOutput,
      name: cluster.canonical.title,
      description: cluster.canonical.description,
      install: params.options.install,
      mergeInto: undefined
    }));
  }

  // Apply any merge requests from the interactive UI
  if (decisions.some((d) => d.mergeInto)) {
    const clusterMap = new Map(clusters.map((c) => [c.clusterId, c]));
    for (const decision of decisions) {
      if (!decision.mergeInto) continue;
      const source = clusterMap.get(decision.clusterId);
      const target = clusterMap.get(decision.mergeInto);
      if (!source || !target) continue;
      clusterMap.set(decision.mergeInto, mergeClusters(target, source));
      clusterMap.delete(decision.clusterId);
      decision.outputType = "skip";
    }
    clusters = Array.from(clusterMap.values());
    decisions = decisions.filter((d) => d.outputType !== "skip");
  }
  if (decisions.length === 0) {
    params.reporter.warn("No selections made.");
    return;
  }

  const paths = getCodexPaths(params.codexHome);
  const repoSkillsDir = path.join(process.cwd(), ".codex", "skills");

  await refineClusterDecisions({
    options: params.options,
    reporter: params.reporter,
    decisions,
    clusters
  });
  params.cache.writeUiState({ decisions, savedAt: new Date().toISOString() });

  const evaluationResults: any[] = [];
  let generatedSkills = 0;
  let generatedPrompts = 0;
  let skippedOutputs = 0;
  const outputPaths = new Set<string>();
  let generateEngine: Engine | null = null;
  let skillRubric: string | null = null;

  for (const decision of decisions) {
    if (decision.outputType === "skip") continue;
    const cluster = clusters.find((c) => c.clusterId === decision.clusterId);
    if (!cluster) continue;

    if (params.options.dryRun) {
      params.reporter.info(`[dry-run] Would generate ${decision.outputType}: ${decision.name}`);
      skippedOutputs += 1;
      continue;
    }

    const conflict = params.options.conflict as "skip" | "rename" | "overwrite" | "merge";

    if (decision.outputType === "skill") {
      let baseDir: string | null = null;
      if (decision.install === "repo") baseDir = repoSkillsDir;
      if (decision.install === "user") baseDir = paths.userSkillsDir;
      if (decision.install === "none") baseDir = params.options.out ? path.join(params.options.out, "skills") : null;
      if (!baseDir) {
        params.reporter.info(`Skipping skill generation for ${decision.name} (install=none, no --out)`);
        skippedOutputs += 1;
        continue;
      }
      if (!generateEngine) {
        const generateSpec = getModelSpec(params.options, "generate");
        generateEngine = createEngine(params.options, generateSpec);
      }
      if (!skillRubric) {
        skillRubric = loadSkillCreatorRubric(params.codexHome);
      }
      const result = await generateSkill({
        baseDir,
        cluster,
        name: decision.name,
        description: decision.description,
        conflict,
        includeDirs: Boolean(params.options.includeAssetDirs),
        engine: generateEngine,
        rubric: skillRubric
      });
      if (result.skipped) {
        params.reporter.warn(`Skipped skill (exists): ${decision.name}`);
        skippedOutputs += 1;
      } else {
        params.reporter.info(`Generated skill at ${result.dir}`);
        if (result.dir) outputPaths.add(result.dir);
        generatedSkills += 1;
      }
    }

    if (decision.outputType === "prompt") {
      let baseDir: string | null = null;
      if (decision.install === "user") baseDir = paths.userPromptsDir;
      if (decision.install === "none") baseDir = params.options.out ? path.join(params.options.out, "prompts") : null;
      if (!baseDir) {
        params.reporter.info(`Skipping prompt generation for ${decision.name} (install=none, no --out)`);
        skippedOutputs += 1;
        continue;
      }
      if (!generateEngine) {
        const generateSpec = getModelSpec(params.options, "generate");
        generateEngine = createEngine(params.options, generateSpec);
      }
      const result = await generatePrompt({
        baseDir,
        cluster,
        name: decision.name,
        description: decision.description,
        conflict,
        engine: generateEngine
      });
      if (result.skipped) {
        params.reporter.warn(`Skipped prompt (exists): ${decision.name}`);
        skippedOutputs += 1;
      } else {
        params.reporter.info(`Generated prompt at ${result.path}`);
        if (result.path) outputPaths.add(result.path);
        generatedPrompts += 1;
      }
    }

    if (params.options.evaluate && decision.outputType === "skill") {
      try {
        const evalSpec = getModelSpec(params.options, "evaluate");
        const engine = createEngine(params.options, evalSpec);
        const evalResult = await evaluateSkill(engine, cluster, decision.name);
        evaluationResults.push(evalResult);
        params.reporter.info(`Evaluation for ${decision.name}: ${evalResult.result}`);
      } catch (err) {
        params.reporter.warn(`Evaluation failed for ${decision.name}: ${String(err)}`);
      }
    }
  }

  if (evaluationResults.length) {
    const evaluationStore = params.cache.readEvaluations();
    evaluationStore.results.push(...evaluationResults);
    evaluationStore.updatedAt = new Date().toISOString();
    params.cache.writeEvaluations(evaluationStore);
  }

  const reportPath = path.join(params.state.reportsDir, `run-${Date.now()}.json`);
  writeReport(reportPath, {
    generatedAt: new Date().toISOString(),
    decisions,
    evaluation: evaluationResults
  });
  params.reporter.endSummary({
    skills: generatedSkills,
    prompts: generatedPrompts,
    skipped: skippedOutputs,
    reportPath,
    outputPaths: Array.from(outputPaths)
  });
}

async function runEndToEnd(options: any) {
  const reporter = createReporterFromOptions(options);
  const codexHome = resolveCodexHome(options.codexHome);
  const stateDir = resolveStateDir(options.stateDir);
  const state = getExtractorProfilePaths(stateDir, codexHome);
  try {
    const scanResult = await scanSessions({
      codexHome,
      years: parseYears(options.years),
      since: options.since,
      until: options.until,
      ignorePaths: parseIgnorePaths(options.ignorePath)
    });
    const hasDateRange = Boolean(scanResult.stats.minDate || scanResult.stats.maxDate);
    reporter.header({
      modelsLine: buildModelsLine(options),
      engine: "sdk",
      codexHome,
      stateDir,
      cacheDir: state.cacheDir,
      years: hasDateRange ? undefined : parseYears(options.years),
      since: scanResult.stats.minDate || options.since,
      until: scanResult.stats.maxDate || options.until
    });
    reporter.section("Pipeline");
    reporter.info("[1/6] Parse sessions -> digests (prompts, tool calls, token stats)");
    reporter.info("[2/6] Build synopses -> per-message requests + minimal tool traces");
    reporter.info("[3/6] Pack corpus -> packets sized for context");
    reporter.info(`[4/6] Mine candidates -> Codex map step (${getModelSpec(options, "mine").spec})`);
    reporter.info("[5/6] Consolidate clusters -> Codex reduce step");
    reporter.info("[6/6] Review -> interactive selection + generation");

    const digestResult = await buildDigests(options, reporter, "[1/6] Parsing sessions", scanResult);
    const digests = loadActiveDigests(digestResult.cache, digestResult.manifest, digestResult.activeRolloutKeys);
    const digestMetrics = computeDigestMetrics(digests);
    reporter.section("Session details");
    reporter.digestOverview({
      userMessages: digestMetrics.userMessages,
      assistantMessages: digestMetrics.assistantMessages,
      assistantReasoning: digestMetrics.assistantReasoning,
      toolCalls: digestMetrics.toolCalls,
      toolOutputs: digestMetrics.toolOutputs,
      customToolCalls: digestMetrics.customToolCalls,
      customToolOutputs: digestMetrics.customToolOutputs,
      images: digestMetrics.images,
      inputTextParts: digestMetrics.inputTextParts,
      outputTextParts: digestMetrics.outputTextParts,
      tokens: {
        input: digestMetrics.tokens.input,
        cachedInput: digestMetrics.tokens.cachedInput,
        output: digestMetrics.tokens.output,
        reasoning: digestMetrics.tokens.reasoning,
        tool: digestMetrics.tokens.tool,
        total: digestMetrics.tokens.total
      }
    });
    const missingStats = digests.filter((d) => !d.stats).length;
    const missingTotals = digests.filter((d) => !d.totals || d.totals.totalTokens == null).length;
    if (missingStats > 0) {
      reporter.info(`Note: Detailed message/tool stats missing for ${formatCompact(missingStats)} sessions (derived from events).`);
    }
    if (missingTotals > 0) {
      const hint = options.resetCache
        ? "Some Codex sessions simply do not record token usage."
        : "Try --reset-cache to recompute (if parser/caches changed), but some sessions may not record token usage.";
      reporter.info(`Note: Token usage missing for ${formatCompact(missingTotals)} sessions. ${hint}`);
    }
    if (digestResult.skippedContent || digestResult.skippedWorkdir) {
      reporter.info(`Ignored by filters: content ${digestResult.skippedContent} | workdir ${digestResult.skippedWorkdir}`);
    }

    let clusters: Cluster[] = [];

    const synResult = await buildSynopses(options, reporter, digestResult, "[2/6] Building synopses");
    reporter.section("Corpus overview");
    const corpus = summarizeMiningCorpus(synResult.synopses);
    reporter.info(
      `Synopses: ${corpus.sessions} | sessions w/ outcome: ${corpus.withOutcome} | requests: ${corpus.totalRequests} (w/ tools: ${corpus.requestsWithToolTrace})`
    );
    reporter.info(`Estimated mining corpus tokens (pre-packet): ~${formatCompact(corpus.estimatedTokens)}`);
    const redactionKeys = Object.keys(corpus.redactions);
    if (redactionKeys.length) {
      reporter.info(`Filters applied: ${redactionKeys.map((k) => `${k} (${corpus.redactions[k]})`).join(", ")}`);
    } else {
      reporter.info("Filters applied: none");
    }

    const packetResult = await buildPackets(options, reporter, synResult, "[3/6] Packing corpus");
    const avg = packetResult.packets.length
      ? Math.round(packetResult.packets.reduce((sum, p) => sum + p.estimatedTokens, 0) / packetResult.packets.length)
      : 0;
    reporter.info(`Packets: ${packetResult.packets.length} (target max ${formatCompact(Number(options.packetMaxTokens || 0))} tokens)`);
    if (avg) reporter.info(`Avg packet size (est): ${formatCompact(avg)} tokens`);
    reporter.info(`Inspect packets: ${path.join(state.cacheDir, "packets")}`);

    const miningResult = await mineCandidates(options, reporter, packetResult, "[4/6] Mining candidates");
    const miningTotals = usageTokenTotals(miningResult.miningUsage);
    reporter.info(
      `Mined candidates: ${miningResult.candidates.length} (calls ${miningResult.miningCalls}, ` +
      `tokens in ${formatCompact(miningTotals.input + miningTotals.cached)} ` +
      `out ${formatCompact(miningTotals.output)} total ${formatCompact(miningTotals.total)})`
    );

    const clusterResult = await buildCodexClusters(options, reporter, miningResult, "[5/6] Consolidating clusters");
    const reduceTotals = usageTokenTotals(clusterResult.reduceUsage);
    if (clusterResult.reduceCalls) {
      reporter.info(
        `Consolidation: calls ${clusterResult.reduceCalls}, ` +
        `tokens in ${formatCompact(reduceTotals.input + reduceTotals.cached)} ` +
        `out ${formatCompact(reduceTotals.output)} total ${formatCompact(reduceTotals.total)}`
      );
    }
    clusters = clusterResult.clusters;
    reporter.info(`Clusters ready: ${clusters.length}`);
    reporter.info(`[6/6] Ready for review: ${clusters.length} clusters (interactive)`);
    await reviewAndGenerateFromClusters({
      options,
      reporter,
      clusters,
      codexHome,
      stateDir,
      state,
      cache: digestResult.cache
    });
  } catch (err) {
    reporter.error(formatUserFacingError(err));
    process.exitCode = 1;
  }
}

async function runReview(options: any) {
  const reporter = createReporterFromOptions(options);
  const codexHome = resolveCodexHome(options.codexHome);
  const stateDir = resolveStateDir(options.stateDir);
  const state = getExtractorProfilePaths(stateDir, codexHome);
  const cache = getCache(codexHome, stateDir);
  try {
    const manifest = cache.readManifest();
    const range = getManifestRange(manifest);
    reporter.header({
      modelsLine: buildModelsLine(options),
      engine: "sdk",
      codexHome,
      stateDir,
      cacheDir: state.cacheDir,
      since: range.since,
      until: range.until
    });
    reporter.section("Review");
    const clusters = cache.listClusters();
    if (clusters.length === 0) {
      reporter.warn("No cached clusters found. Run `codex-skill-extractor run` first.");
      process.exitCode = 1;
      return;
    }
    reporter.info(`Using cached clusters: ${clusters.length}`);
    reporter.info("Tip: rerun `codex-skill-extractor run` to rescan/mine new sessions.");
    await reviewAndGenerateFromClusters({
      options,
      reporter,
      clusters,
      codexHome,
      stateDir,
      state,
      cache
    });
  } catch (err) {
    reporter.error(formatUserFacingError(err));
    process.exitCode = 1;
  }
}

cli.command("doctor", "Run self-checks").action(async (options) => {
  const codexHome = resolveCodexHome(options.codexHome);
  const stateDir = resolveStateDir(options.stateDir);
  const reporter = createReporterFromOptions(options);
  await runSelfCheck(codexHome, stateDir, reporter);
});

cli.command("scan", "Scan sessions and update manifest")
  .option("--list", "List new/changed files")
  .action(runScan);

cli.command("", "Run full pipeline (default)")
  .action(runEndToEnd);

cli.command("run", "Run full pipeline")
  .action(runEndToEnd);

cli.command("review", "Review cached clusters and generate outputs")
  .action(runReview);

cli.command("feedback <skill> <helpful>", "Record feedback for a generated skill")
  .option("--note <note>", "Optional note")
  .action((skill: string, helpful: string, options) => {
    const codexHome = resolveCodexHome(options.codexHome);
    const stateDir = resolveStateDir(options.stateDir);
    const cache = getCache(codexHome, stateDir);
    const store = cache.readFeedback();
    const isHelpful = helpful.toLowerCase().startsWith("y");
    store.entries[skill] = {
      helpful: isHelpful,
      note: options.note,
      lastUsed: new Date().toISOString()
    };
    store.updatedAt = new Date().toISOString();
    cache.writeFeedback(store);
    const reporter = createReporterFromOptions(options);
    reporter.info(`Recorded feedback for ${skill}: ${isHelpful ? "helpful" : "not helpful"}`);
  });

cli.command("diagnostics", "Write a diagnostics bundle")
  .option("--out <path>", "Output path", { default: "" })
  .action((options) => {
    const codexHome = resolveCodexHome(options.codexHome);
    const stateDir = resolveStateDir(options.stateDir);
    const cache = getCache(codexHome, stateDir);
    const manifest = cache.readManifest();
    const state = getExtractorProfilePaths(stateDir, codexHome);
    const diagnostics = {
      version: VERSION,
      node: process.version,
      platform: os.platform(),
      codexHome,
      sessionsDirExists: fs.existsSync(getCodexPaths(codexHome).sessionsDir),
      cacheDir: state.cacheDir,
      reportsDir: state.reportsDir,
      stateDir,
      manifestEntries: manifest ? Object.keys(manifest.entries).length : 0,
      timestamp: new Date().toISOString()
    };
    const outPath = options.out || path.join(state.reportsDir, `diagnostics-${Date.now()}.json`);
    writeReport(outPath, diagnostics);
    const reporter = createReporterFromOptions(options);
    reporter.info(`Wrote diagnostics to ${outPath}`);
  });

cli.help();
cli.version(VERSION);
cli.parse();
