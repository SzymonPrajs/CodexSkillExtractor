import type { Manifest, CandidatesIndex, ClustersIndex, SynopsesIndex, PacketsIndex, MiningIndex, PacketMiningResult, CandidateRefinement } from "./types.js";
import type { SessionDigest, SessionSynopsis, CorpusPacket, Candidate, HeuristicCandidate, Cluster } from "../shared/schema.js";

export interface CacheBackend {
  init(generatorVersion: string): void;
  readManifest(): Manifest | null;
  writeManifest(manifest: Manifest): void;

  writeDigest(key: string, digest: SessionDigest): void;
  readDigest(key: string): SessionDigest | null;
  listDigestKeys(): string[];
  listDigests(): SessionDigest[];

  writeSynopsis(key: string, synopsis: SessionSynopsis): void;
  readSynopsis(key: string): SessionSynopsis | null;
  listSynopsisKeys(): string[];
  listSynopses(): SessionSynopsis[];
  writeSynopsesIndex(index: SynopsesIndex): void;
  readSynopsesIndex(): SynopsesIndex | null;

  writePacket(packet: CorpusPacket, contents: string): void;
  readPacket(packetId: string): CorpusPacket | null;
  readPacketContents(packet: CorpusPacket): string | null;
  listPackets(): CorpusPacket[];
  writePacketsIndex(index: PacketsIndex): void;
  readPacketsIndex(): PacketsIndex | null;

  writeMiningIndex(index: MiningIndex): void;
  readMiningIndex(): MiningIndex | null;

  writePacketMiningResult(result: PacketMiningResult): void;
  readPacketMiningResult(packetId: string): PacketMiningResult | null;

  writeCandidateRefinement(refinement: CandidateRefinement): void;
  readCandidateRefinement(candidateId: string): CandidateRefinement | null;

  writeHeuristicCandidate(candidate: HeuristicCandidate): void;
  readHeuristicCandidate(id: string): HeuristicCandidate | null;
  listHeuristicCandidates(): HeuristicCandidate[];
  writeHeuristicCandidatesIndex(index: CandidatesIndex): void;
  readHeuristicCandidatesIndex(): CandidatesIndex | null;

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
