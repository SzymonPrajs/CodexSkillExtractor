import type { Manifest, CandidatesIndex, ClustersIndex } from "./types.js";
import type { SessionDigest, Candidate, Cluster } from "../shared/schema.js";

export interface CacheBackend {
  init(generatorVersion: string): void;
  readManifest(): Manifest | null;
  writeManifest(manifest: Manifest): void;

  writeDigest(key: string, digest: SessionDigest): void;
  readDigest(key: string): SessionDigest | null;
  listDigestKeys(): string[];
  listDigests(): SessionDigest[];

  writeCandidate(candidate: Candidate): void;
  readCandidate(id: string): Candidate | null;
  listCandidates(): Candidate[];
  writeCandidatesIndex(index: CandidatesIndex): void;
  readCandidatesIndex(): CandidatesIndex | null;

  writeCluster(cluster: Cluster): void;
  readCluster(id: string): Cluster | null;
  listClusters(): Cluster[];
  writeClustersIndex(index: ClustersIndex): void;
  readClustersIndex(): ClustersIndex | null;

  readUiState<T>(): T | null;
  writeUiState(state: unknown): void;
}
