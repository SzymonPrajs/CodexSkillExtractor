import path from "node:path";
import fs from "node:fs";
import { readJson, writeJsonAtomic, listJsonFiles, writeFileAtomic } from "../shared/fs.js";
import type { Manifest, CacheMeta, CandidatesIndex, ClustersIndex, SynopsesIndex, PacketsIndex, MiningIndex, PacketMiningResult, CandidateRefinement } from "./types.js";
import type { SessionDigest, SessionSynopsis, CorpusPacket, Candidate, HeuristicCandidate, Cluster } from "../shared/schema.js";
import { SessionDigestSchema, SessionSynopsisSchema, CorpusPacketSchema, CandidateSchema, HeuristicCandidateSchema, ClusterSchema } from "../shared/schema.js";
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
  private readonly synopsesDir: string;
  private readonly packetsDir: string;
  private readonly miningDir: string;
  private readonly miningPacketsDir: string;
  private readonly miningRefinementsDir: string;
  private readonly heuristicCandidatesDir: string;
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
    this.synopsesDir = path.join(root, "synopses");
    this.packetsDir = path.join(root, "packets");
    this.miningDir = path.join(root, "mining");
    this.miningPacketsDir = path.join(this.miningDir, "packets");
    this.miningRefinementsDir = path.join(this.miningDir, "refinements");
    this.heuristicCandidatesDir = path.join(root, "heuristic-candidates");
    this.candidatesDir = path.join(root, "candidates");
    this.clustersDir = path.join(root, "clusters");
    this.uiStatePath = path.join(root, "ui-state.json");
    this.feedbackPath = path.join(root, "feedback.json");
    this.evaluationsPath = path.join(root, "evaluations.json");
  }

  init(generatorVersion: string): void {
    fs.mkdirSync(this.root, { recursive: true });
    fs.mkdirSync(this.digestsDir, { recursive: true });
    fs.mkdirSync(this.synopsesDir, { recursive: true });
    fs.mkdirSync(this.packetsDir, { recursive: true });
    fs.mkdirSync(this.miningDir, { recursive: true });
    fs.mkdirSync(this.miningPacketsDir, { recursive: true });
    fs.mkdirSync(this.miningRefinementsDir, { recursive: true });
    fs.mkdirSync(this.heuristicCandidatesDir, { recursive: true });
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

  synopsisPath(key: string): string {
    return path.join(this.synopsesDir, `${key}.json`);
  }

  packetMetaPath(packetId: string): string {
    return path.join(this.packetsDir, `${packetId}.json`);
  }

  packetMiningPath(packetId: string): string {
    return path.join(this.miningPacketsDir, `${packetId}.json`);
  }

  candidateRefinementPath(candidateId: string): string {
    return path.join(this.miningRefinementsDir, `${candidateId}.json`);
  }

  heuristicCandidatePath(id: string): string {
    return path.join(this.heuristicCandidatesDir, `${id}.json`);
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

  writeSynopsis(key: string, synopsis: SessionSynopsis): void {
    validateOrThrow(SessionSynopsisSchema, synopsis, "SessionSynopsis");
    writeJsonAtomic(this.synopsisPath(key), synopsis);
  }

  readSynopsis(key: string): SessionSynopsis | null {
    const data = readJson<SessionSynopsis>(this.synopsisPath(key));
    if (!data) return null;
    validateOrThrow(SessionSynopsisSchema, data, "SessionSynopsis");
    return data;
  }

  listSynopsisKeys(): string[] {
    return listJsonFiles(this.synopsesDir).map((file) => path.basename(file, ".json"));
  }

  listSynopses(): SessionSynopsis[] {
    return listJsonFiles(this.synopsesDir)
      .filter((file) => path.basename(file) !== "index.json")
      .map((file) => {
        const data = readJson<SessionSynopsis>(file);
        if (!data) return null;
        try {
          validateOrThrow(SessionSynopsisSchema, data, "SessionSynopsis");
          return data;
        } catch {
          return null;
        }
      })
      .filter(Boolean) as SessionSynopsis[];
  }

  writeSynopsesIndex(index: SynopsesIndex): void {
    writeJsonAtomic(path.join(this.synopsesDir, "index.json"), index);
  }

  readSynopsesIndex(): SynopsesIndex | null {
    return readJson<SynopsesIndex>(path.join(this.synopsesDir, "index.json"));
  }

  writePacket(packet: CorpusPacket, contents: string): void {
    validateOrThrow(CorpusPacketSchema, packet, "CorpusPacket");
    writeJsonAtomic(this.packetMetaPath(packet.packetId), packet);
    writeFileAtomic(packet.path, contents);
  }

  readPacket(packetId: string): CorpusPacket | null {
    const data = readJson<CorpusPacket>(this.packetMetaPath(packetId));
    if (!data) return null;
    validateOrThrow(CorpusPacketSchema, data, "CorpusPacket");
    return data;
  }

  readPacketContents(packet: CorpusPacket): string | null {
    try {
      if (!fs.existsSync(packet.path)) return null;
      return fs.readFileSync(packet.path, "utf8");
    } catch {
      return null;
    }
  }

  listPackets(): CorpusPacket[] {
    return listJsonFiles(this.packetsDir)
      .filter((file) => path.basename(file) !== "index.json")
      .map((file) => {
        const data = readJson<CorpusPacket>(file);
        if (!data) return null;
        try {
          validateOrThrow(CorpusPacketSchema, data, "CorpusPacket");
          return data;
        } catch {
          return null;
        }
      })
      .filter(Boolean) as CorpusPacket[];
  }

  writePacketsIndex(index: PacketsIndex): void {
    writeJsonAtomic(path.join(this.packetsDir, "index.json"), index);
  }

  readPacketsIndex(): PacketsIndex | null {
    return readJson<PacketsIndex>(path.join(this.packetsDir, "index.json"));
  }

  writeMiningIndex(index: MiningIndex): void {
    writeJsonAtomic(path.join(this.miningDir, "index.json"), index);
  }

  readMiningIndex(): MiningIndex | null {
    return readJson<MiningIndex>(path.join(this.miningDir, "index.json"));
  }

  writePacketMiningResult(result: PacketMiningResult): void {
    writeJsonAtomic(this.packetMiningPath(result.packetId), result);
  }

  readPacketMiningResult(packetId: string): PacketMiningResult | null {
    return readJson<PacketMiningResult>(this.packetMiningPath(packetId));
  }

  writeCandidateRefinement(refinement: CandidateRefinement): void {
    writeJsonAtomic(this.candidateRefinementPath(refinement.candidateId), refinement);
  }

  readCandidateRefinement(candidateId: string): CandidateRefinement | null {
    return readJson<CandidateRefinement>(this.candidateRefinementPath(candidateId));
  }

  writeHeuristicCandidate(candidate: HeuristicCandidate): void {
    validateOrThrow(HeuristicCandidateSchema, candidate, "HeuristicCandidate");
    writeJsonAtomic(this.heuristicCandidatePath(candidate.candidateId), candidate);
  }

  readHeuristicCandidate(id: string): HeuristicCandidate | null {
    const data = readJson<HeuristicCandidate>(this.heuristicCandidatePath(id));
    if (!data) return null;
    validateOrThrow(HeuristicCandidateSchema, data, "HeuristicCandidate");
    return data;
  }

  listHeuristicCandidates(): HeuristicCandidate[] {
    const index = this.readHeuristicCandidatesIndex();
    if (index?.candidateIds?.length) {
      const candidates: HeuristicCandidate[] = [];
      for (const id of index.candidateIds) {
        const cand = this.readHeuristicCandidate(id);
        if (cand) candidates.push(cand);
      }
      return candidates;
    }

    return listJsonFiles(this.heuristicCandidatesDir)
      .filter((file) => path.basename(file) !== "index.json")
      .map((file) => {
        const data = readJson<HeuristicCandidate>(file);
        if (!data) return null;
        try {
          validateOrThrow(HeuristicCandidateSchema, data, "HeuristicCandidate");
          return data;
        } catch {
          return null;
        }
      })
      .filter(Boolean) as HeuristicCandidate[];
  }

  writeHeuristicCandidatesIndex(index: CandidatesIndex): void {
    writeJsonAtomic(path.join(this.heuristicCandidatesDir, "index.json"), index);
  }

  readHeuristicCandidatesIndex(): CandidatesIndex | null {
    return readJson<CandidatesIndex>(path.join(this.heuristicCandidatesDir, "index.json"));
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
    const miningIndex = this.readMiningIndex();
    if (miningIndex?.candidateIds?.length) {
      const candidates: Candidate[] = [];
      for (const id of miningIndex.candidateIds) {
        const cand = this.readCandidate(id);
        if (cand) candidates.push(cand);
      }
      return candidates;
    }

    const index = this.readCandidatesIndex();
    if (index?.candidateIds?.length) {
      const candidates: Candidate[] = [];
      for (const id of index.candidateIds) {
        const cand = this.readCandidate(id);
        if (cand) candidates.push(cand);
      }
      return candidates;
    }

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
    const index = this.readClustersIndex();
    if (index?.clusterIds?.length) {
      const clusters: Cluster[] = [];
      for (const id of index.clusterIds) {
        const cluster = this.readCluster(id);
        if (cluster) clusters.push(cluster);
      }
      return clusters;
    }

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
