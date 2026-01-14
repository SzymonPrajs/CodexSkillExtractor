import type { Manifest, ManifestEntry } from "../cache/types.js";

export type ManifestDiff = {
  newOrChanged: ManifestEntry[];
  unchanged: ManifestEntry[];
};

export function diffManifest(current: Manifest, previous: Manifest | null): ManifestDiff {
  if (!previous) {
    return {
      newOrChanged: Object.values(current.entries),
      unchanged: []
    };
  }
  const prevEntries = previous.entries;
  const newOrChanged: ManifestEntry[] = [];
  const unchanged: ManifestEntry[] = [];

  for (const entry of Object.values(current.entries)) {
    const prev = prevEntries[entry.rolloutPath];
    if (!prev || prev.rolloutKey !== entry.rolloutKey) {
      newOrChanged.push(entry);
    } else {
      unchanged.push(entry);
    }
  }

  return { newOrChanged, unchanged };
}
