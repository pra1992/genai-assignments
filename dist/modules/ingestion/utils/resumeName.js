"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isPlausibleResumeName = isPlausibleResumeName;
exports.resumeNameFromText = resumeNameFromText;
exports.resumeNameFromEmail = resumeNameFromEmail;
const NON_NAME_WORDS = new Set([
    "about", "achievements", "analyst", "architect", "assistant", "biodata",
    "candidate", "career", "certifications", "consultant", "contact",
    "curriculum", "cv", "designer", "developer", "education", "engineer",
    "experience", "fresher", "information", "manager", "minimalist",
    "naukri", "objective", "personal", "portfolio", "professional", "profile",
    "project", "projects", "resume", "skills", "software", "summary",
    "tester", "vitae", "work"
]);
function isPlausibleResumeName(value) {
    const parts = value.trim().split(/\s+/);
    return (parts.length <= 6 &&
        parts.every((part) => /^[\p{L}\p{M}]+(?:[.'\u2019-][\p{L}\p{M}]+)*\.?$/u.test(part) &&
            !NON_NAME_WORDS.has(part.toLocaleLowerCase().replace(/\.$/, ""))));
}
function resumeNameFromText(lines) {
    for (const line of lines.slice(0, 20)) {
        const labeled = line.match(/^(?:candidate\s+|full\s+)?name\s*:\s*(.+)$/i);
        if (labeled && isPlausibleResumeName(labeled[1]))
            return labeled[1].trim();
    }
    let seenCandidateLine = false;
    for (const raw of lines.slice(0, 15)) {
        if (/^(?:resume|curriculum vitae|cv)\s*:?$/i.test(raw))
            continue;
        if (/@|https?:\/\/|www\.|\d|^(?:email|phone|mobile|contact)\s*:/i.test(raw))
            continue;
        const line = raw;
        // After the first line, require 2+ words so headings/titles are not taken for names.
        const minWords = seenCandidateLine ? 2 : 1;
        seenCandidateLine = true;
        if (line.split(/\s+/).length >= minWords && isPlausibleResumeName(line)) {
            return line;
        }
    }
    return null;
}
function resumeNameFromEmail(email) {
    const local = email?.split("@")[0];
    if (!local)
        return null;
    const tokens = local
        .replace(/\d+/g, " ")
        .split(/[._\-+\s]+/)
        .filter((token) => token.length >= 2);
    if (tokens.length === 0 || tokens.length > 3)
        return null;
    const name = tokens
        .map((token) => token.charAt(0).toUpperCase() + token.slice(1).toLowerCase())
        .join(" ");
    return isPlausibleResumeName(name) ? name : null;
}
