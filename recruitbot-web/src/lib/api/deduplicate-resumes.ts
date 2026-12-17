type Source = "bm25" | "vector";
type ScoreObservations = { bm25: number[]; vector: number[] };
type ResumeRecord = {
  resumeId: string;
  sources?: Source[];
  bm25Score?: number;
  vectorScore?: number;
  scoreObservations?: ScoreObservations;
};

export function deduplicateResumes<T extends ResumeRecord>(records: T[]) {
  const unique: Array<T & { scoreObservations: ScoreObservations }> = [];
  const byId = new Map<string, T & { scoreObservations: ScoreObservations }>();
  for (const record of records) {
    const observations = record.scoreObservations ?? {
      bm25: record.bm25Score === undefined ? [] : [record.bm25Score],
      vector: record.vectorScore === undefined ? [] : [record.vectorScore]
    };
    const existing = byId.get(record.resumeId);
    if (existing) {
      if (existing.sources || record.sources) {
        existing.sources = [...new Set([...(existing.sources ?? []), ...(record.sources ?? [])])];
      }
      existing.scoreObservations.bm25.push(...observations.bm25);
      existing.scoreObservations.vector.push(...observations.vector);
    } else {
      const copy = {
        ...record,
        ...(record.sources ? { sources: [...record.sources] } : {}),
        scoreObservations: { bm25: [...observations.bm25], vector: [...observations.vector] }
      };
      byId.set(record.resumeId, copy);
      unique.push(copy);
    }
  }
  return { records: unique, removed: records.length - unique.length };
}
