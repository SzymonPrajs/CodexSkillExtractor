export type ManifestEntry = {
  rolloutKey: string;
  rolloutPath: string;
  relPath: string;
  size: number;
  mtimeMs: number;
  date: string;
  sessionId: string;
};

export type Manifest = {
  schemaVersion: 1;
  createdAt: string;
  updatedAt: string;
  entries: Record<string, ManifestEntry>;
};

export type CacheMeta = {
  schemaVersion: 1;
  createdAt: string;
  generatorVersion: string;
};

export type CacheIndex = {
  schemaVersion: 1;
  createdAt: string;
  updatedAt: string;
  digestKeys: string[];
};

export type CandidatesIndex = {
  schemaVersion: 1;
  createdAt: string;
  updatedAt: string;
  digestKeysHash: string;
  candidateIds: string[];
};

export type ClustersIndex = {
  schemaVersion: 1;
  createdAt: string;
  updatedAt: string;
  candidateIdsHash: string;
  clusterIds: string[];
};

export type SynopsesIndex = {
  schemaVersion: 1;
  createdAt: string;
  updatedAt: string;
  digestKeysHash: string;
  optionsHash: string;
  synopsisKeys: string[];
};

export type PacketsIndex = {
  schemaVersion: 1;
  createdAt: string;
  updatedAt: string;
  synopsisKeysHash: string;
  optionsHash: string;
  packetIds: string[];
};

export type MiningIndex = {
  schemaVersion: 1;
  createdAt: string;
  updatedAt: string;
  packetIdsHash: string;
  candidateIds: string[];
  llm?: {
    calls: number;
    inputTokens: number;
    cachedInputTokens: number;
    outputTokens: number;
  };
};

export type PacketMiningResult = {
  schemaVersion: 1;
  createdAt: string;
  packetId: string;
  candidateIds: string[];
  llm?: {
    inputTokens: number;
    cachedInputTokens: number;
    outputTokens: number;
  };
};

export type CandidateRefinement = {
  schemaVersion: 1;
  createdAt: string;
  candidateId: string;
  inputHash: string;
  draft: unknown;
  llm?: {
    inputTokens: number;
    cachedInputTokens: number;
    outputTokens: number;
  };
};
