#!/usr/bin/env node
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
import { generatePrompt, generateSkill } from "./engine/generateArtifacts.js";
import { evaluateSkill } from "./engine/evaluate.js";
import { summarizeCandidates, summarizeClusters, writeReport } from "./commands/describe.js";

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

async function runSelfCheck(codexHome: string) {
  const logger = createLogger();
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
    logger.warn("codex binary not found in PATH. Engine calls may fail.");
  }
  ensureDir(paths.cacheDir);
  ensureDir(paths.reportsDir);
  logger.info("Self-check OK.");
}

async function runScan(options: any) {
  const logger = createLogger({ verbose: options.verbose });
  const codexHome = resolveCodexHome(options.codexHome);
  if (options.resetCache) await resetCache(codexHome);
  const cache = getCache(codexHome);
  const manifestPrev = cache.readManifest();
  const manifest = await scanSessions({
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

  logger.info(`Found ${Object.keys(manifest.entries).length} rollout files.`);
  logger.info(`New/changed: ${diff.newOrChanged.length}, unchanged: ${diff.unchanged.length}`);

  if (options.list) {
    diff.newOrChanged.forEach((entry) => logger.info(`NEW: ${entry.rolloutPath}`));
  }
}

async function buildDigests(options: any) {
  const logger = createLogger({ verbose: options.verbose });
  const codexHome = resolveCodexHome(options.codexHome);
  if (options.resetCache) await resetCache(codexHome);
  const cache = getCache(codexHome);
  const manifest = await scanSessions({
    codexHome,
    years: parseYears(options.years),
    since: options.since,
    until: options.until,
    ignorePaths: parseIgnorePaths(options.ignorePath)
  });
  const previous = cache.readManifest();
  const diff = diffManifest(manifest, previous);
  const maxSessions = Number(options.maxSessions || 0);

  logger.info(`Scan summary: ${Object.keys(manifest.entries).length} sessions, ${diff.newOrChanged.length} new/changed.`);
  const toProcess = maxSessions > 0 ? diff.newOrChanged.slice(0, maxSessions) : diff.newOrChanged;
  logger.info(`Parsing ${toProcess.length} rollout files...`);

  const ignoreRegex = options.ignoreContent ? new RegExp(options.ignoreContent, "i") : null;
  const ignoreWorkdirs = parseIgnorePaths(options.ignoreWorkdir);

  for (const entry of toProcess) {
    if (ignoreRegex) {
      const shouldSkip = await fileContainsPattern(entry.rolloutPath, ignoreRegex);
      if (shouldSkip) {
        logger.info(`Skipping ${entry.rolloutPath} (ignore-content match)`);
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
      logger.info(`Skipping ${entry.rolloutPath} (ignore-workdir match)`);
      continue;
    }
    cache.writeDigest(entry.rolloutKey, digest);
  }

  cache.writeManifest({
    ...manifest,
    createdAt: previous?.createdAt || manifest.createdAt,
    updatedAt: new Date().toISOString()
  });

  return { cache, manifest };
}

async function buildCandidates(options: any) {
  const logger = createLogger({ verbose: options.verbose });
  const { cache } = await buildDigests(options);
  const digests = cache.listDigests();
  const digestKeys = cache.listDigestKeys();
  const digestKeysHash = sha1(digestKeys.sort().join("|"));
  const index = cache.readCandidatesIndex();
  if (index && index.digestKeysHash === digestKeysHash) {
    logger.info("Candidates are up to date.");
    return cache.listCandidates();
  }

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
  logger.info(`Extracted ${candidates.length} candidates.`);
  return candidates;
}

function createEngine(options: any): Engine {
  const config = {
    model: options.model,
    reasoningEffort: options.reasoningEffort
  } as const;
  if (options.engine === "app-server") return new AppServerEngine(config);
  return new SdkEngine(config);
}

async function buildClusters(options: any) {
  const logger = createLogger({ verbose: options.verbose });
  const cache = getCache(resolveCodexHome(options.codexHome));
  const candidates = await buildCandidates(options);
  const candidateIdsHash = sha1(candidates.map((c) => c.candidateId).sort().join("|"));
  const index = cache.readClustersIndex();
  if (index && index.candidateIdsHash === candidateIdsHash) {
    logger.info("Clusters are up to date.");
    return cache.listClusters();
  }

  const digestsBySession = new Map(cache.listDigests().map((d) => [d.sessionId, d]));
  const engine = createEngine(options);
  const canonicalMap = await canonicalizeCandidates(engine, candidates, digestsBySession, Number(options.maxTokens || 0));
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
  logger.info(`Built ${clusters.length} clusters.`);
  return clusters;
}

async function runEndToEnd(options: any) {
  const logger = createLogger({ verbose: options.verbose });
  let clusters = await buildClusters(options);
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
    logger.info("No selections made.");
    return;
  }

  const codexHome = resolveCodexHome(options.codexHome);
  const paths = getCodexPaths(codexHome);
  const repoSkillsDir = path.join(process.cwd(), ".codex", "skills");
  const cache = getCache(codexHome);
  cache.writeUiState({ decisions, savedAt: new Date().toISOString() });

  const evaluationResults: any[] = [];

  for (const decision of decisions) {
    if (decision.outputType === "skip") continue;
    const cluster = clusters.find((c) => c.clusterId === decision.clusterId);
    if (!cluster) continue;

    if (options.dryRun) {
      logger.info(`[dry-run] Would generate ${decision.outputType}: ${decision.name}`);
      continue;
    }

    const conflict = options.conflict as "skip" | "rename" | "overwrite" | "merge";

    if (decision.outputType === "skill") {
      let baseDir: string | null = null;
      if (decision.install === "repo") baseDir = repoSkillsDir;
      if (decision.install === "user") baseDir = paths.userSkillsDir;
      if (decision.install === "none") baseDir = options.out ? path.join(options.out, "skills") : null;
      if (!baseDir) {
        logger.info(`Skipping skill generation for ${decision.name} (install=none, no --out)`);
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
        logger.warn(`Skipped skill (exists): ${decision.name}`);
      } else {
        logger.info(`Generated skill at ${result.dir}`);
      }
    }

    if (decision.outputType === "prompt") {
      let baseDir: string | null = null;
      if (decision.install === "user") baseDir = paths.userPromptsDir;
      if (decision.install === "none") baseDir = options.out ? path.join(options.out, "prompts") : null;
      if (!baseDir) {
        logger.info(`Skipping prompt generation for ${decision.name} (install=none, no --out)`);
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
        logger.warn(`Skipped prompt (exists): ${decision.name}`);
      } else {
        logger.info(`Generated prompt at ${result.path}`);
      }
    }

    if (options.evaluate && decision.outputType === "skill") {
      try {
        const engine = createEngine(options);
        const evalResult = await evaluateSkill(engine, cluster, decision.name);
        evaluationResults.push(evalResult);
        logger.info(`Evaluation for ${decision.name}: ${evalResult.result}`);
      } catch (err) {
        logger.warn(`Evaluation failed for ${decision.name}: ${String(err)}`);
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
  logger.info(`Wrote report to ${reportPath}`);

  logger.info("Done. Restart Codex to load new skills/prompts.");
}

cli.command("doctor", "Run self-checks").action(async (options) => {
  const codexHome = resolveCodexHome(options.codexHome);
  await runSelfCheck(codexHome);
});

cli.command("scan", "Scan sessions and update manifest")
  .option("--list", "List new/changed files")
  .action(runScan);

cli.command("candidates", "Extract candidates from cached digests")
  .option("--out <path>", "Write JSON report to this path")
  .action(async (options) => {
    const candidates = await buildCandidates(options);
    const logger = createLogger({ verbose: options.verbose });
    logger.info(`Candidates: ${candidates.length}`);
    summarizeCandidates(candidates, 10).forEach((line) => logger.info(line));
    if (options.out) {
      writeReport(options.out, candidates);
      logger.info(`Wrote report to ${options.out}`);
    }
  });

cli.command("clusters", "Build clusters from canonicalized candidates")
  .option("--out <path>", "Write JSON report to this path")
  .action(async (options) => {
    const clusters = await buildClusters(options);
    const logger = createLogger({ verbose: options.verbose });
    logger.info(`Clusters: ${clusters.length}`);
    summarizeClusters(clusters, 10).forEach((line) => logger.info(line));
    if (options.out) {
      writeReport(options.out, clusters);
      logger.info(`Wrote report to ${options.out}`);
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
    const logger = createLogger({ verbose: options.verbose });
    logger.info(`Recorded feedback for ${skill}: ${isHelpful ? "helpful" : "not helpful"}`);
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
    const logger = createLogger({ verbose: options.verbose });
    logger.info(`Wrote diagnostics to ${outPath}`);
  });

cli.help();
cli.version(VERSION);
cli.parse();
