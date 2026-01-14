import path from "node:path";
import fs from "node:fs";
import { readJson, writeJsonAtomic, listJsonFiles } from "../shared/fs.js";
import type { Manifest, CacheMeta, CandidatesIndex, ClustersIndex } from "./types.js";
import type { SessionDigest, Candidate, Cluster } from "../shared/schema.js";
import { SessionDigestSchema, CandidateSchema, ClusterSchema } from "../shared/schema.js";
import { validateOrThrow } from "../shared/validate.js";
import type { CacheBackend } from "./backend.js";

export type FeedbackStore = {
  schemaVersion: 1;
  updatedAt: string;
  entries: Record<string, { helpful: boolean; note?: string; lastUsed?: string }>;
};

export type EvaluationStore = {
  schemaVersion: 1;
  updatedAt: string;
  results: any[];
};

export class FileCache implements CacheBackend {
  private readonly root: string;
  private readonly metaPath: string;
  private readonly manifestPath: string;
  private readonly digestsDir: string;
  private readonly candidatesDir: string;
  private readonly clustersDir: string;
  private readonly uiStatePath: string;
  private readonly feedbackPath: string;
  private readonly evaluationsPath: string;

  constructor(root: string) {
    this.root = root;
    this.metaPath = path.join(root, "meta.json");
    this.manifestPath = path.join(root, "manifest.json");
    this.digestsDir = path.join(root, "digests");
    this.candidatesDir = path.join(root, "candidates");
    this.clustersDir = path.join(root, "clusters");
    this.uiStatePath = path.join(root, "ui-state.json");
    this.feedbackPath = path.join(root, "feedback.json");
    this.evaluationsPath = path.join(root, "evaluations.json");
  }

  init(generatorVersion: string): void {
    fs.mkdirSync(this.root, { recursive: true });
    fs.mkdirSync(this.digestsDir, { recursive: true });
    fs.mkdirSync(this.candidatesDir, { recursive: true });
    fs.mkdirSync(this.clustersDir, { recursive: true });
    if (!fs.existsSync(this.metaPath)) {
      const meta: CacheMeta = {
        schemaVersion: 1,
        createdAt: new Date().toISOString(),
        generatorVersion
      };
      writeJsonAtomic(this.metaPath, meta);
    }
  }

  readManifest(): Manifest | null {
    return readJson<Manifest>(this.manifestPath);
  }

  writeManifest(manifest: Manifest): void {
    writeJsonAtomic(this.manifestPath, manifest);
  }

  digestPath(key: string): string {
    return path.join(this.digestsDir, `${key}.json`);
  }

  candidatePath(id: string): string {
    return path.join(this.candidatesDir, `${id}.json`);
  }

  clusterPath(id: string): string {
    return path.join(this.clustersDir, `${id}.json`);
  }

  writeDigest(key: string, digest: SessionDigest): void {
    validateOrThrow(SessionDigestSchema, digest, "SessionDigest");
    writeJsonAtomic(this.digestPath(key), digest);
  }

  readDigest(key: string): SessionDigest | null {
    const data = readJson<SessionDigest>(this.digestPath(key));
    if (!data) return null;
    validateOrThrow(SessionDigestSchema, data, "SessionDigest");
    return data;
  }

  listDigestKeys(): string[] {
    return listJsonFiles(this.digestsDir).map((file) => path.basename(file, ".json"));
  }

  listDigests(): SessionDigest[] {
    return listJsonFiles(this.digestsDir)
      .map((file) => {
        const data = readJson<SessionDigest>(file);
        if (!data) return null;
        try {
          validateOrThrow(SessionDigestSchema, data, "SessionDigest");
          return data;
        } catch {
          return null;
        }
      })
      .filter(Boolean) as SessionDigest[];
  }

  writeCandidate(candidate: Candidate): void {
    validateOrThrow(CandidateSchema, candidate, "Candidate");
    writeJsonAtomic(this.candidatePath(candidate.candidateId), candidate);
  }

  readCandidate(id: string): Candidate | null {
    const data = readJson<Candidate>(this.candidatePath(id));
    if (!data) return null;
    validateOrThrow(CandidateSchema, data, "Candidate");
    return data;
  }

  listCandidates(): Candidate[] {
    return listJsonFiles(this.candidatesDir)
      .filter((file) => path.basename(file) !== "index.json")
      .map((file) => {
        const data = readJson<Candidate>(file);
        if (!data) return null;
        try {
          validateOrThrow(CandidateSchema, data, "Candidate");
          return data;
        } catch {
          return null;
        }
      })
      .filter(Boolean) as Candidate[];
  }

  writeCandidatesIndex(index: CandidatesIndex): void {
    writeJsonAtomic(path.join(this.candidatesDir, "index.json"), index);
  }

  readCandidatesIndex(): CandidatesIndex | null {
    return readJson<CandidatesIndex>(path.join(this.candidatesDir, "index.json"));
  }

  writeCluster(cluster: Cluster): void {
    validateOrThrow(ClusterSchema, cluster, "Cluster");
    writeJsonAtomic(this.clusterPath(cluster.clusterId), cluster);
  }

  readCluster(id: string): Cluster | null {
    const data = readJson<Cluster>(this.clusterPath(id));
    if (!data) return null;
    validateOrThrow(ClusterSchema, data, "Cluster");
    return data;
  }

  listClusters(): Cluster[] {
    return listJsonFiles(this.clustersDir)
      .filter((file) => path.basename(file) !== "index.json")
      .map((file) => {
        const data = readJson<Cluster>(file);
        if (!data) return null;
        try {
          validateOrThrow(ClusterSchema, data, "Cluster");
          return data;
        } catch {
          return null;
        }
      })
      .filter(Boolean) as Cluster[];
  }

  writeClustersIndex(index: ClustersIndex): void {
    writeJsonAtomic(path.join(this.clustersDir, "index.json"), index);
  }

  readClustersIndex(): ClustersIndex | null {
    return readJson<ClustersIndex>(path.join(this.clustersDir, "index.json"));
  }

  readUiState<T>(): T | null {
    return readJson<T>(this.uiStatePath);
  }

  writeUiState(state: unknown): void {
    writeJsonAtomic(this.uiStatePath, state);
  }

  readFeedback(): FeedbackStore {
    return (
      readJson<FeedbackStore>(this.feedbackPath) || {
        schemaVersion: 1,
        updatedAt: new Date().toISOString(),
        entries: {}
      }
    );
  }

  writeFeedback(store: FeedbackStore): void {
    writeJsonAtomic(this.feedbackPath, store);
  }

  readEvaluations(): EvaluationStore {
    return (
      readJson<EvaluationStore>(this.evaluationsPath) || {
        schemaVersion: 1,
        updatedAt: new Date().toISOString(),
        results: []
      }
    );
  }

  writeEvaluations(store: EvaluationStore): void {
    writeJsonAtomic(this.evaluationsPath, store);
  }
}
