import { Type, Static } from "@sinclair/typebox";

export const SessionItem = Type.Union([
  Type.Object({
    kind: Type.Literal("user_prompt"),
    text: Type.String(),
    ts: Type.Optional(Type.String({ format: "date-time" }))
  }, { additionalProperties: false }),
  Type.Object({
    kind: Type.Literal("assistant_summary"),
    text: Type.String(),
    ts: Type.Optional(Type.String({ format: "date-time" }))
  }, { additionalProperties: false }),
  Type.Object({
    kind: Type.Literal("assistant_plan"),
    text: Type.String(),
    ts: Type.Optional(Type.String({ format: "date-time" }))
  }, { additionalProperties: false }),
  Type.Object({
    kind: Type.Literal("tool_call"),
    tool: Type.String(),
    command: Type.Optional(Type.String()),
    summary: Type.String(),
    ts: Type.Optional(Type.String({ format: "date-time" }))
  }, { additionalProperties: false })
]);

export const SessionDigestSchema = Type.Object({
  schemaVersion: Type.Literal(1),
  createdAt: Type.String({ format: "date-time" }),
  sessionId: Type.String(),
  date: Type.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" }),
  rolloutPath: Type.String(),
  workingDirectory: Type.Optional(Type.String()),
  items: Type.Array(SessionItem),
  totals: Type.Optional(Type.Object({
    inputTokens: Type.Optional(Type.Integer({ minimum: 0 })),
    cachedInputTokens: Type.Optional(Type.Integer({ minimum: 0 })),
    outputTokens: Type.Optional(Type.Integer({ minimum: 0 })),
    reasoningTokens: Type.Optional(Type.Integer({ minimum: 0 })),
    toolTokens: Type.Optional(Type.Integer({ minimum: 0 })),
    totalTokens: Type.Optional(Type.Integer({ minimum: 0 }))
  }, { additionalProperties: false })),
  stats: Type.Optional(Type.Object({
    userMessages: Type.Optional(Type.Integer({ minimum: 0 })),
    assistantMessages: Type.Optional(Type.Integer({ minimum: 0 })),
    assistantReasoning: Type.Optional(Type.Integer({ minimum: 0 })),
    toolCalls: Type.Optional(Type.Integer({ minimum: 0 })),
    toolOutputs: Type.Optional(Type.Integer({ minimum: 0 })),
    customToolCalls: Type.Optional(Type.Integer({ minimum: 0 })),
    customToolOutputs: Type.Optional(Type.Integer({ minimum: 0 })),
    images: Type.Optional(Type.Integer({ minimum: 0 })),
    inputTextParts: Type.Optional(Type.Integer({ minimum: 0 })),
    outputTextParts: Type.Optional(Type.Integer({ minimum: 0 }))
  }, { additionalProperties: false }))
}, { additionalProperties: false });

export type SessionDigest = Static<typeof SessionDigestSchema>;

export const EvidenceSchema = Type.Object({
  sessionId: Type.String(),
  rolloutPath: Type.String(),
  excerpt: Type.String(),
  position: Type.Integer({ minimum: 0 })
}, { additionalProperties: false });

export const CandidateSchema = Type.Object({
  schemaVersion: Type.Literal(1),
  createdAt: Type.String({ format: "date-time" }),
  candidateId: Type.String(),
  kindHint: Type.Union([
    Type.Literal("skill"),
    Type.Literal("prompt"),
    Type.Literal("unknown")
  ]),
  titleHint: Type.String(),
  evidence: Type.Array(EvidenceSchema, { minItems: 1 }),
  signals: Type.Object({
    repeatedLanguageScore: Type.Number({ minimum: 0 }),
    longBackAndForthScore: Type.Number({ minimum: 0 }),
    toolHeavyScore: Type.Number({ minimum: 0 }),
    userTaughtItScore: Type.Number({ minimum: 0 }),
    successSignalScore: Type.Number({ minimum: 0 })
  }, { additionalProperties: false })
}, { additionalProperties: false });

export type Candidate = Static<typeof CandidateSchema>;

export const ClusterCanonicalSchema = Type.Object({
  title: Type.String(),
  description: Type.String(),
  intent: Type.String(),
  triggerHints: Type.Optional(Type.Array(Type.String())),
  inputs: Type.Optional(Type.Array(Type.String())),
  outputs: Type.Optional(Type.Array(Type.String())),
  limitations: Type.Optional(Type.Array(Type.String()))
}, { additionalProperties: false });

export const ClusterSchema = Type.Object({
  schemaVersion: Type.Literal(1),
  createdAt: Type.String({ format: "date-time" }),
  clusterId: Type.String(),
  recommendedOutput: Type.Union([
    Type.Literal("skill"),
    Type.Literal("prompt"),
    Type.Literal("skip")
  ]),
  canonical: ClusterCanonicalSchema,
  memberCandidateIds: Type.Array(Type.String(), { minItems: 1 }),
  evidence: Type.Array(EvidenceSchema, { minItems: 1 }),
  stats: Type.Object({
    sessionCount: Type.Integer({ minimum: 0 }),
    memberCount: Type.Integer({ minimum: 0 })
  }, { additionalProperties: false }),
  scores: Type.Optional(Type.Object({
    confidence: Type.Optional(Type.Number({ minimum: 0, maximum: 1 })),
    value: Type.Optional(Type.Number({ minimum: 0 }))
  }, { additionalProperties: false }))
}, { additionalProperties: false });

export type Cluster = Static<typeof ClusterSchema>;

export const CanonicalResultSchema = Type.Object({
  classification: Type.Union([
    Type.Literal("skill"),
    Type.Literal("prompt"),
    Type.Literal("skip")
  ]),
  title: Type.String(),
  description: Type.String(),
  intent: Type.String(),
  triggerHints: Type.Optional(Type.Array(Type.String())),
  inputs: Type.Optional(Type.Array(Type.String())),
  outputs: Type.Optional(Type.Array(Type.String())),
  limitations: Type.Optional(Type.Array(Type.String()))
}, { additionalProperties: false });

export type CanonicalResult = Static<typeof CanonicalResultSchema>;
