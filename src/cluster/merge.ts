import type { Cluster } from "../shared/schema.js";

export function mergeClusters(base: Cluster, incoming: Cluster): Cluster {
  const evidence = [...base.evidence, ...incoming.evidence].slice(0, 5);
  return {
    ...base,
    memberCandidateIds: Array.from(new Set([...base.memberCandidateIds, ...incoming.memberCandidateIds])),
    evidence,
    stats: {
      sessionCount: base.stats.sessionCount + incoming.stats.sessionCount,
      memberCount: base.stats.memberCount + incoming.stats.memberCount
    }
  };
}
