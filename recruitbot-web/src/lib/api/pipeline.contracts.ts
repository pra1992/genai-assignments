import { z } from "zod";

const resumeId = z.string().regex(/^[0-9a-f]{24}$/i);
const source = z.enum(["bm25", "vector"]);
const count = z.number().int().nonnegative();
const duration = z.number().finite().nonnegative();
const retrievalTimings = z.object({
  bm25Ms: duration,
  embeddingMs: duration,
  vectorMs: duration
});

export const candidatePoolSchema = z.object({
  mode: z.literal("candidate-pool"),
  count,
  candidates: z.array(z.object({
    resumeId,
    name: z.string().nullable(),
    role: z.string().nullable(),
    sources: z.array(source).optional(),
    bm25Score: z.number().finite(),
    vectorScore: z.number().finite(),
    matchedSkills: z.array(z.string()),
    snippet: z.string()
  })),
  timings: retrievalTimings
});

export const rerankSchema = z.object({
  results: z.array(z.object({
    resumeId,
    rank: z.number().int().positive(),
    relevanceScore: z.number().finite(),
    reason: z.string()
  })),
  model: z.string().min(1)
});

export const summarySchema = z.object({
  resumeId: z.string().trim().min(1),
  summary: z.string()
});

export const pipelineSchema = z.object({
  requestId: z.string().trim().min(1),
  query: z.string(),
  results: z.array(z.object({
    rank: z.number().int().positive(),
    resumeId,
    name: z.string(),
    role: z.string(),
    company: z.string(),
    totalExperience: z.number().finite(),
    skills: z.array(z.string()),
    sources: z.array(source),
    summary: z.string(),
    skillMentions: z.object({
      requested: z.array(z.string()),
      found: z.array(z.string()),
      textAvailable: z.boolean()
    }).optional()
  })),
  degraded: z.boolean(),
  vectorFallback: z.boolean(),
  bm25Fallback: z.boolean(),
  warnings: z.array(z.string()),
  timings: retrievalTimings.extend({ rerankMs: duration, summarizeMs: duration, totalMs: duration })
});

export const readinessSchema = z.discriminatedUnion("ready", [
  z.object({
    ready: z.literal(true),
    collection: z.string(),
    resumeCount: count,
    resumesWithEmbedding: count,
    embeddingModel: z.string(),
    embeddingDimension: z.number().int().positive()
  }),
  z.object({ ready: z.literal(false), reason: z.string().min(1) })
]);

const poolLimit = z.number().int().min(1).max(100);
const finalLimit = z.number().int().min(1).max(20);

export const candidatePoolRequestSchema = z.object({
  query: z.string().trim().min(1),
  topK: poolLimit
});

export const rerankRequestSchema = z.object({
  query: z.string().trim().min(1),
  candidates: z.array(z.object({
    resumeId,
    name: z.string().nullable(),
    role: z.string().nullable(),
    matchedSkills: z.array(z.string()),
    snippet: z.string().max(5000)
  })).min(1).max(50),
  topK: finalLimit
});

export const summaryRequestSchema = z.object({
  query: z.string().trim().min(1),
  candidate: z.object({
    resumeId: z.string().trim().min(1),
    name: z.string().nullable(),
    role: z.string().nullable(),
    matchedSkills: z.array(z.string()),
    snippet: z.string().trim().min(1)
  }),
  style: z.enum(["short", "detailed"])
});

export const pipelineOptionsSchema = z.object({
  bm25TopK: poolLimit,
  vectorTopK: poolLimit,
  rerankTopN: finalLimit,
  finalTopK: finalLimit,
  summarize: z.boolean(),
  summaryStyle: z.enum(["short", "detailed"])
}).refine((options) => options.finalTopK <= options.rerankTopN, {
  message: "Final result limit cannot exceed the re-ranking limit",
  path: ["finalTopK"]
});

export const defaultPipelineOptions = {
  bm25TopK: 20,
  vectorTopK: 20,
  rerankTopN: 10,
  finalTopK: 5,
  summarize: true,
  summaryStyle: "short"
} as const;

export type CandidatePoolResponse = z.infer<typeof candidatePoolSchema>;
export type RerankResponse = z.infer<typeof rerankSchema>;
export type SummaryResponse = z.infer<typeof summarySchema>;
export type PipelineResponse = z.infer<typeof pipelineSchema>;
export type CandidatePoolRequest = z.input<typeof candidatePoolRequestSchema>;
export type RerankRequest = z.input<typeof rerankRequestSchema>;
export type SummaryRequest = z.input<typeof summaryRequestSchema>;
export type PipelineOptions = z.input<typeof pipelineOptionsSchema>;
