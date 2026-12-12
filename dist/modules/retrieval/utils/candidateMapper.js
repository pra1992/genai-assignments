"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.sanitizeRole = sanitizeRole;
exports.resolveCandidate = resolveCandidate;
const AlgorithmResumeParser_1 = require("../../ingestion/services/AlgorithmResumeParser");
const resumeName_1 = require("../../ingestion/utils/resumeName");
const resumeNameFromFileName_1 = require("../../ingestion/utils/resumeNameFromFileName");
const clean = (value) => typeof value === "string" && value.trim() ? value.trim() : null;
const EDUCATION = /\b(bachelor|master|b\.?\s?tech|m\.?\s?tech|b\.?e\.?|m\.?b\.?a|degree|diploma|university|college|school)\b/i;
const SENTENCE_HINT = /\b(years? of experience|experience in|seeking|looking for|responsible for|effective|passionate|help with|\bI am\b)\b/i;
/** Strips trailing date ranges such as "From 2018 November to April 2022". */
function stripDates(value) {
    return value
        .replace(/\s+(with|having)\s+\d.*$/i, "")
        .replace(/\s*[-–,(]?\s*\bfrom\b.*\b(19|20)\d{2}\b.*$/i, "")
        .replace(/\s*\(?\b(19|20)\d{2}\b.*$/, "")
        .trim();
}
/** Returns a title-like role, or null when the text looks like a sentence or education line. */
function sanitizeRole(value) {
    const text = clean(value);
    if (!text)
        return null;
    const role = stripDates(text);
    if (!role || role.length > 80)
        return null;
    if (!/^[\p{Lu}\p{N}]/u.test(role))
        return null;
    if (role.split(/\s+/).length > 10)
        return null;
    if (EDUCATION.test(role) || SENTENCE_HINT.test(role))
        return null;
    return role;
}
/**
 * Resumes ingested before the parser improvements may have null name/role.
 * Fill them from the other stored fields so search results are not null.
 */
function resolveCandidate(source) {
    const headText = clean(source.headText);
    const parsed = headText ? new AlgorithmResumeParser_1.AlgorithmResumeParser().parseResume(headText) : null;
    const name = clean(source.name) ??
        (source.fileName ? (0, resumeNameFromFileName_1.resumeNameFromFileName)(source.fileName) : null) ??
        (0, resumeName_1.resumeNameFromEmail)(source.email) ??
        parsed?.name ??
        null;
    const titles = Array.isArray(source.jobTitles)
        ? source.jobTitles.map(sanitizeRole).filter((title) => title !== null)
        : [];
    const role = sanitizeRole(source.role) ?? titles[0] ?? sanitizeRole(parsed?.role) ?? null;
    return { name, role };
}
