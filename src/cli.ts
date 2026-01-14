import { cac } from "cac";
import path from "node:path";
import fs from "node:fs";
import { execa } from "execa";
import os from "node:os";
import { createLogger } from "./shared/logger.js";
import { getCodexPaths, resolveCodexHome, ensureDir } from "./shared/paths.js";
import { scanSessions } from "./scan/scan.js";
import { diffManifest } from "./scan/manifest.js";
import { FileCache } from "./cache/fileCache.js";
import { parseRolloutFile } from "./parse/parseSession.js";
import { fileContainsPattern } from "./parse/ignore.js";
import { extractCandidates } from "./cluster/extractCandidates.js";
import { sha1 } from "./shared/hash.js";
import { canonicalizeCandidates } from "./cluster/canonicalize.js";
import { clusterCandidates } from "./cluster/cluster.js";
import { mergeClusters } from "./cluster/merge.js";
import { refineClusters } from "./cluster/refineClusters.js";
import { SdkEngine } from "./engine/sdkEngine.js";
import { AppServerEngine } from "./engine/appServerEngine.js";
import type { Engine } from "./engine/types.js";
import { runInteractiveSelection } from "./ui/interactive.js";
import type { ClusterDecision } from "./ui/interactive.js";
import { createReporter } from "./ui/reporter.js";
import type { Reporter } from "./ui/reporter.js";
import { generatePrompt, generateSkill } from "./engine/generateArtifacts.js";
import { evaluateSkill } from "./engine/evaluate.js";
import { summarizeCandidates, summarizeClusters, writeReport } from "./commands/describe.js";
import { computeDigestMetrics } from "./shared/metrics.js";
import type { Candidate, Cluster } from "./shared/schema.js";
import type { Manifest } from "./cache/types.js";
import type { ScanResult, ScanStats } from "./scan/scan.js";

const VERSION = "0.1.0";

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
cli.option("--years <years>", "Comma-separated years", { default: "2025,2026" });
cli.option("--since <date>", "Only scan sessions on/after date (YYYY-MM-DD)");
cli.option("--until <date>", "Only scan sessions on/before date (YYYY-MM-DD)");
cli.option("--model <name>", "Model name", { default: "gpt-5.2" });
cli.option("--reasoning-effort <level>", "low|medium|high", { default: "medium" });
cli.option("--engine <engine>", "sdk|app-server", { default: "sdk" });
cli.option("--dry-run", "Do not write skills/prompts");
cli.option("--out <dir>", "Write generated artifacts to this directory");
cli.option("--install <mode>", "repo|user|none|interactive", { default: "interactive" });
cli.option("--max-sessions <n>", "Limit sessions processed", { default: "0" });
cli.option("--max-tokens <n>", "Budget LLM tokens across canonicalization", { default: "0" });
cli.option("--redact-urls", "Redact URLs in cached text", { default: false });
cli.option("--redact-secrets", "Redact secrets in cached text", { default: true });
cli.option("--refine-clusters", "Use Codex to refine cluster canonical summaries", { default: false });
cli.option("--include-asset-dirs", "Create scripts/references/assets folders in skills", { default: false });
cli.option("--conflict <strategy>", "Conflict strategy: skip|rename|overwrite|merge", { default: "skip" });
cli.option("--evaluate", "Run a best-effort evaluation of generated skills", { default: false });
cli.option("--ignore-path <substr>", "Skip sessions whose path contains this substring", { default: "" });
cli.option("--ignore-content <regex>", "Skip sessions whose content matches regex", { default: "" });
cli.option("--ignore-workdir <substr>", "Skip sessions whose working directory contains this substring", { default: "" });
cli.option("--use-embeddings", "Use a lightweight embedding signature for clustering", { default: false });
cli.option("--verbose", "Verbose logging", { default: false });
cli.option("--json", "Emit JSON logs", { default: false });
cli.option("--plain", "Disable fancy output", { default: false });
cli.option("--no-ui", "Disable fancy output", { default: false });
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

function createReporterFromOptions(options: any) {
  const noUi = Boolean(options.noUi || options.ui === false);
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
  parsedCount: number;
  skippedContent: number;
  skippedWorkdir: number;
};

type CandidateBuildResult = DigestBuildResult & {
  candidates: Candidate[];
  candidatesUpToDate: boolean;
};

type ClusterBuildResult = CandidateBuildResult & {
  clusters: Cluster[];
  clustersUpToDate: boolean;
  canonicalStats?: {
    total: number;
    processed: number;
    calls: number;
    skippedBudget: number;
    failed: number;
    estimatedTokensUsed: number;
    budget: number | null;
  };
};

function getCache(codexHome: string): FileCache {
  const paths = getCodexPaths(codexHome);
  const cache = new FileCache(paths.cacheDir);
  cache.init(VERSION);
  return cache;
}

async function resetCache(codexHome: string): Promise<void> {
  const paths = getCodexPaths(codexHome);
  if (fs.existsSync(paths.cacheDir)) {
    fs.rmSync(paths.cacheDir, { recursive: true, force: true });
  }
}

async function runSelfCheck(codexHome: string, reporter?: Reporter) {
  const paths = getCodexPaths(codexHome);
  if (!fs.existsSync(paths.codexHome)) {
    throw new Error(`Codex home not found: ${paths.codexHome}`);
  }
  if (!fs.existsSync(paths.sessionsDir)) {
    throw new Error(`Sessions directory not found: ${paths.sessionsDir}`);
  }
  try {
    await execa("which", ["codex"]);
  } catch {
    if (reporter) reporter.warn("codex binary not found in PATH. Engine calls may fail.");
    else console.warn("codex binary not found in PATH. Engine calls may fail.");
  }
  ensureDir(paths.cacheDir);
  ensureDir(paths.reportsDir);
  if (reporter) reporter.info("Self-check OK.");
  else console.log("Self-check OK.");
}

async function runScan(options: any) {
  const reporter = createReporterFromOptions(options);
  const logger = createLogger({ verbose: options.verbose, json: options.json });
  const codexHome = resolveCodexHome(options.codexHome);
  if (options.resetCache) await resetCache(codexHome);
  const cache = getCache(codexHome);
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
  if (options.resetCache) await resetCache(codexHome);
  const cache = getCache(codexHome);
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
  const toProcess = maxSessions > 0 ? diff.newOrChanged.slice(0, maxSessions) : diff.newOrChanged;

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
    reporter.info(`Source: ${path.join(codexHome, "sessions")}`);
    if (options.ignorePath) reporter.info(`Ignore path contains: ${options.ignorePath}`);
    if (options.ignoreContent) reporter.info("Ignore content: regex provided");
    if (options.ignoreWorkdir) reporter.info(`Ignore workdir contains: ${options.ignoreWorkdir}`);
    if (options.since || options.until) {
      reporter.info(`Filter range: ${options.since || "start"} -> ${options.until || "now"}`);
    }
    if (maxSessions > 0) {
      reporter.info(`Processing ${toProcess.length}/${diff.newOrChanged.length} new/changed sessions (limit ${maxSessions})`);
    } else {
      reporter.info(`Processing ${toProcess.length} new/changed sessions`);
    }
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

  return {
    cache,
    manifest,
    scanStats,
    diff,
    parsedCount: processed,
    skippedContent,
    skippedWorkdir
  };
}

async function buildCandidates(
  options: any,
  reporter?: Reporter,
  digestResult?: DigestBuildResult,
  candidateLabel = "Extracting candidates"
): Promise<CandidateBuildResult> {
  const logger = createLogger({ verbose: options.verbose, json: options.json });
  const digest = digestResult ?? await buildDigests(options, reporter);
  const { cache } = digest;
  const digests = cache.listDigests();
  const digestKeys = cache.listDigestKeys();
  const digestKeysHash = sha1(digestKeys.sort().join("|"));
  const index = cache.readCandidatesIndex();
  if (index && index.digestKeysHash === digestKeysHash) {
    if (options.verbose || options.json) logger.info("Candidates are up to date.");
    return {
      ...digest,
      candidates: cache.listCandidates(),
      candidatesUpToDate: true
    };
  }

  const spinner = reporter?.startSpinner(candidateLabel);
  const candidates = extractCandidates(digests);
  for (const candidate of candidates) {
    cache.writeCandidate(candidate);
  }
  cache.writeCandidatesIndex({
    schemaVersion: 1,
    createdAt: index?.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    digestKeysHash,
    candidateIds: candidates.map((c) => c.candidateId)
  });
  spinner?.succeed(`Extracted ${candidates.length} candidates.`);
  return {
    ...digest,
    candidates,
    candidatesUpToDate: false
  };
}

function createEngine(options: any): Engine {
  const config = {
    model: options.model,
    reasoningEffort: options.reasoningEffort
  } as const;
  if (options.engine === "app-server") return new AppServerEngine(config);
  return new SdkEngine(config);
}

function formatCompact(value: number): string {
  return new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(value);
}

function truncateLabel(value: string, max = 48): string {
  if (value.length <= max) return value;
  return `${value.slice(0, Math.max(0, max - 3))}...`;
}

async function buildClusters(
  options: any,
  reporter?: Reporter,
  candidateResult?: CandidateBuildResult,
  canonicalLabel = "Canonicalizing",
  clusterLabel = "Clustering"
): Promise<ClusterBuildResult> {
  const logger = createLogger({ verbose: options.verbose, json: options.json });
  const result = candidateResult ?? await buildCandidates(options, reporter);
  const cache = result.cache;
  const candidates = result.candidates;
  const candidateIdsHash = sha1(candidates.map((c) => c.candidateId).sort().join("|"));
  const index = cache.readClustersIndex();
  if (index && index.candidateIdsHash === candidateIdsHash) {
    if (options.verbose || options.json) logger.info("Clusters are up to date.");
    return {
      ...result,
      clusters: cache.listClusters(),
      clustersUpToDate: true
    };
  }

  const digestsBySession = new Map(cache.listDigests().map((d) => [d.sessionId, d]));
  const engine = createEngine(options);
  const progress = reporter?.startProgress(canonicalLabel, candidates.length);
  const { map: canonicalMap, stats: canonicalStats } = await canonicalizeCandidates(engine, candidates, digestsBySession, {
    maxTokens: Number(options.maxTokens || 0),
    onProgress: (p) => {
      const tokenLabel = p.budgetRemaining != null
        ? `tokens ${formatCompact(p.estimatedTokensUsed)} / ${formatCompact(p.estimatedTokensUsed + p.budgetRemaining)}`
        : `tokens ${formatCompact(p.estimatedTokensUsed)} (est.)`;
      const extra = `calls ${p.calls}`;
      const detail = p.lastTitle ? truncateLabel(p.lastTitle, 60) : undefined;
      progress?.update(p.processed, { detail, extra: `${tokenLabel} | ${extra}` });
    }
  });
  progress?.stop(
    `Canonicalized ${canonicalStats.processed} candidates (calls ${canonicalStats.calls}, est tokens ${formatCompact(canonicalStats.estimatedTokensUsed)}).`
  );
  const clusterSpinner = reporter?.startSpinner(clusterLabel);
  let clusters = clusterCandidates(candidates, canonicalMap, { useEmbeddings: Boolean(options.useEmbeddings) });
  if (options.refineClusters) {
    clusters = await refineClusters(engine, clusters, candidates);
  }
  for (const cluster of clusters) {
    cache.writeCluster(cluster);
  }
  cache.writeClustersIndex({
    schemaVersion: 1,
    createdAt: index?.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    candidateIdsHash,
    clusterIds: clusters.map((c) => c.clusterId)
  });
  clusterSpinner?.succeed(`Built ${clusters.length} clusters.`);
  return {
    ...result,
    clusters,
    clustersUpToDate: false,
    canonicalStats
  };
}

async function runEndToEnd(options: any) {
  const reporter = createReporterFromOptions(options);
  const scanResult = await scanSessions({
    codexHome: resolveCodexHome(options.codexHome),
    years: parseYears(options.years),
    since: options.since,
    until: options.until,
    ignorePaths: parseIgnorePaths(options.ignorePath)
  });
  const hasDateRange = Boolean(scanResult.stats.minDate || scanResult.stats.maxDate);
  reporter.header({
    model: options.model,
    reasoningEffort: options.reasoningEffort,
    engine: options.engine,
    codexHome: resolveCodexHome(options.codexHome),
    years: hasDateRange ? undefined : parseYears(options.years),
    since: scanResult.stats.minDate || options.since,
    until: scanResult.stats.maxDate || options.until
  });
  reporter.section("Pipeline");
  reporter.info("[1/5] Parse sessions -> digests (prompts, tool calls, token stats)");
  reporter.info("[2/5] Extract candidates -> detect reusable patterns");
  reporter.info("[3/5] Canonicalize -> summarize + classify with Codex");
  reporter.info("[4/5] Cluster -> dedupe similar candidates");
  reporter.info("[5/5] Review -> interactive selection + generation");

  const digestResult = await buildDigests(options, reporter, "[1/5] Parsing sessions", scanResult);
  const digests = digestResult.cache.listDigests();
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
  if (missingStats || missingTotals) {
    reporter.warn(
      `Metrics incomplete for ${missingStats || 0} sessions (stats) and ${missingTotals || 0} sessions (tokens). ` +
      "Run with --reset-cache to recompute."
    );
  }
  if (digestResult.skippedContent || digestResult.skippedWorkdir) {
    reporter.info(`Ignored by filters: content ${digestResult.skippedContent} | workdir ${digestResult.skippedWorkdir}`);
  }

  const candidateResult = await buildCandidates(options, reporter, digestResult, "[2/5] Extracting candidates");
  if (candidateResult.candidatesUpToDate) {
    reporter.info("Candidates are up to date.");
  }
  reporter.info(`Candidates to consider: ${candidateResult.candidates.length}`);
  reporter.info("Heuristics: repeated prompts, tool-heavy flows, user-taught steps, long sessions, success signals");

  const clusterResult = await buildClusters(
    options,
    reporter,
    candidateResult,
    "[3/5] Canonicalizing",
    "[4/5] Clustering"
  );
  if (clusterResult.clustersUpToDate) {
    reporter.info("Clusters are up to date.");
  }

  let clusters = clusterResult.clusters;
  reporter.info(`Clusters ready: ${clusters.length}`);
  reporter.info(`[5/5] Ready for review: ${clusters.length} clusters (interactive)`);
  const suggestedTitles = [...clusters]
    .sort((a, b) => (b.scores?.value || 0) - (a.scores?.value || 0))
    .slice(0, 3)
    .map((c) => c.canonical.title);
  reporter.suggested(suggestedTitles);

  let decisions: ClusterDecision[] = options.install === "interactive"
    ? await runInteractiveSelection(clusters)
    : clusters.map((cluster) => ({
        clusterId: cluster.clusterId,
        outputType: cluster.recommendedOutput,
        name: cluster.canonical.title,
        description: cluster.canonical.description,
        install: options.install,
        mergeInto: undefined
      }));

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
    reporter.warn("No selections made.");
    return;
  }

  const codexHome = resolveCodexHome(options.codexHome);
  const paths = getCodexPaths(codexHome);
  const repoSkillsDir = path.join(process.cwd(), ".codex", "skills");
  const cache = getCache(codexHome);
  cache.writeUiState({ decisions, savedAt: new Date().toISOString() });

  const evaluationResults: any[] = [];
  let generatedSkills = 0;
  let generatedPrompts = 0;
  let skippedOutputs = 0;
  const outputPaths = new Set<string>();

  for (const decision of decisions) {
    if (decision.outputType === "skip") continue;
    const cluster = clusters.find((c) => c.clusterId === decision.clusterId);
    if (!cluster) continue;

    if (options.dryRun) {
      reporter.info(`[dry-run] Would generate ${decision.outputType}: ${decision.name}`);
      skippedOutputs += 1;
      continue;
    }

    const conflict = options.conflict as "skip" | "rename" | "overwrite" | "merge";

    if (decision.outputType === "skill") {
      let baseDir: string | null = null;
      if (decision.install === "repo") baseDir = repoSkillsDir;
      if (decision.install === "user") baseDir = paths.userSkillsDir;
      if (decision.install === "none") baseDir = options.out ? path.join(options.out, "skills") : null;
      if (!baseDir) {
        reporter.info(`Skipping skill generation for ${decision.name} (install=none, no --out)`);
        skippedOutputs += 1;
        continue;
      }
      const result = generateSkill({
        baseDir,
        cluster,
        name: decision.name,
        description: decision.description,
        conflict,
        includeDirs: Boolean(options.includeAssetDirs)
      });
      if (result.skipped) {
        reporter.warn(`Skipped skill (exists): ${decision.name}`);
        skippedOutputs += 1;
      } else {
        reporter.info(`Generated skill at ${result.dir}`);
        if (result.dir) outputPaths.add(result.dir);
        generatedSkills += 1;
      }
    }

    if (decision.outputType === "prompt") {
      let baseDir: string | null = null;
      if (decision.install === "user") baseDir = paths.userPromptsDir;
      if (decision.install === "none") baseDir = options.out ? path.join(options.out, "prompts") : null;
      if (!baseDir) {
        reporter.info(`Skipping prompt generation for ${decision.name} (install=none, no --out)`);
        skippedOutputs += 1;
        continue;
      }
      const result = generatePrompt({
        baseDir,
        cluster,
        name: decision.name,
        description: decision.description,
        conflict
      });
      if (result.skipped) {
        reporter.warn(`Skipped prompt (exists): ${decision.name}`);
        skippedOutputs += 1;
      } else {
        reporter.info(`Generated prompt at ${result.path}`);
        if (result.path) outputPaths.add(result.path);
        generatedPrompts += 1;
      }
    }

    if (options.evaluate && decision.outputType === "skill") {
      try {
        const engine = createEngine(options);
        const evalResult = await evaluateSkill(engine, cluster, decision.name);
        evaluationResults.push(evalResult);
        reporter.info(`Evaluation for ${decision.name}: ${evalResult.result}`);
      } catch (err) {
        reporter.warn(`Evaluation failed for ${decision.name}: ${String(err)}`);
      }
    }
  }

  if (evaluationResults.length) {
    const evaluationStore = cache.readEvaluations();
    evaluationStore.results.push(...evaluationResults);
    evaluationStore.updatedAt = new Date().toISOString();
    cache.writeEvaluations(evaluationStore);
  }

  const reportPath = path.join(getCodexPaths(resolveCodexHome(options.codexHome)).reportsDir, `run-${Date.now()}.json`);
  writeReport(reportPath, {
    generatedAt: new Date().toISOString(),
    decisions,
    evaluation: evaluationResults
  });
  reporter.endSummary({
    skills: generatedSkills,
    prompts: generatedPrompts,
    skipped: skippedOutputs,
    reportPath,
    outputPaths: Array.from(outputPaths)
  });
}

cli.command("doctor", "Run self-checks").action(async (options) => {
  const codexHome = resolveCodexHome(options.codexHome);
  const reporter = createReporterFromOptions(options);
  await runSelfCheck(codexHome, reporter);
});

cli.command("scan", "Scan sessions and update manifest")
  .option("--list", "List new/changed files")
  .action(runScan);

cli.command("candidates", "Extract candidates from cached digests")
  .option("--out <path>", "Write JSON report to this path")
  .action(async (options) => {
    const reporter = createReporterFromOptions(options);
    const result = await buildCandidates(options, reporter);
    reporter.section("Candidates");
    reporter.info(`Candidates: ${result.candidates.length}`);
    summarizeCandidates(result.candidates, 10).forEach((line) => reporter.info(line));
    if (options.out) {
      writeReport(options.out, result.candidates);
      reporter.info(`Wrote report to ${options.out}`);
    }
  });

cli.command("clusters", "Build clusters from canonicalized candidates")
  .option("--out <path>", "Write JSON report to this path")
  .action(async (options) => {
    const reporter = createReporterFromOptions(options);
    const result = await buildClusters(options, reporter);
    reporter.section("Clusters");
    reporter.info(`Clusters: ${result.clusters.length}`);
    summarizeClusters(result.clusters, 10).forEach((line) => reporter.info(line));
    if (options.out) {
      writeReport(options.out, result.clusters);
      reporter.info(`Wrote report to ${options.out}`);
    }
  });

cli.command("", "Run full pipeline (default)")
  .action(runEndToEnd);

cli.command("run", "Run full pipeline")
  .action(runEndToEnd);

cli.command("feedback <skill> <helpful>", "Record feedback for a generated skill")
  .option("--note <note>", "Optional note")
  .action((skill: string, helpful: string, options) => {
    const codexHome = resolveCodexHome(options.codexHome);
    const cache = getCache(codexHome);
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
    const cache = getCache(codexHome);
    const manifest = cache.readManifest();
    const diagnostics = {
      version: VERSION,
      node: process.version,
      platform: os.platform(),
      codexHome,
      sessionsDirExists: fs.existsSync(getCodexPaths(codexHome).sessionsDir),
      cacheDir: getCodexPaths(codexHome).cacheDir,
      manifestEntries: manifest ? Object.keys(manifest.entries).length : 0,
      timestamp: new Date().toISOString()
    };
    const outPath = options.out || path.join(getCodexPaths(codexHome).reportsDir, `diagnostics-${Date.now()}.json`);
    writeReport(outPath, diagnostics);
    const reporter = createReporterFromOptions(options);
    reporter.info(`Wrote diagnostics to ${outPath}`);
  });

cli.help();
cli.version(VERSION);
cli.parse();
