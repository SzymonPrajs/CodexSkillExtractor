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
