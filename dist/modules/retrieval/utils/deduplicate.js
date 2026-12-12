"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MAX_SNIPPET_LENGTH = void 0;
exports.toSnippet = toSnippet;
exports.mergeCandidates = mergeCandidates;
exports.MAX_SNIPPET_LENGTH = 500;
function toSnippet(text, maxLength = exports.MAX_SNIPPET_LENGTH) {
    if (typeof text !== "string")
        return undefined;
    const collapsed = text.replace(/\s+/g, " ").trim();
    if (!collapsed)
        return undefined;
    return collapsed.length > maxLength ? `${collapsed.slice(0, maxLength - 1).trimEnd()}…` : collapsed;
}
/**
 * Merges candidate lists into one pool keyed by resumeId. First-seen order is kept,
 * scores from every source are retained and source provenance is accumulated.
 */
function mergeCandidates(...lists) {
    const pool = new Map();
    for (const candidate of lists.flat()) {
        const existing = pool.get(candidate.resumeId);
        if (!existing) {
            pool.set(candidate.resumeId, { ...candidate, sources: [...candidate.sources] });
            continue;
        }
        for (const source of candidate.sources) {
            if (!existing.sources.includes(source))
                existing.sources.push(source);
        }
        existing.name = existing.name ?? candidate.name;
        existing.role = existing.role ?? candidate.role;
        existing.skills = existing.skills ?? candidate.skills;
        existing.matchedSkills = existing.matchedSkills ?? candidate.matchedSkills;
        existing.snippet = existing.snippet ?? candidate.snippet;
        existing.bm25Score = existing.bm25Score ?? candidate.bm25Score;
        existing.vectorScore = existing.vectorScore ?? candidate.vectorScore;
    }
    return [...pool.values()];
}
