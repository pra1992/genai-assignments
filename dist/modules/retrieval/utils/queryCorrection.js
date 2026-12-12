"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.allowedEdits = exports.queryTokens = void 0;
exports.tokensMatch = tokensMatch;
exports.correctQuery = correctQuery;
const skills_1 = require("../../../config/skills");
const TOKEN = /[\p{L}\p{N}]+/gu;
const queryTokens = (text) => text.toLocaleLowerCase().match(TOKEN) ?? [];
exports.queryTokens = queryTokens;
const VOCABULARY = Array.from(new Set(skills_1.SKILLS.flatMap((skill) => (0, exports.queryTokens)(skill))));
function withinEdits(a, b, max) {
    if (Math.abs(a.length - b.length) > max)
        return false;
    let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
    for (let i = 1; i <= a.length; i += 1) {
        const current = [i];
        for (let j = 1; j <= b.length; j += 1) {
            current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        }
        previous = current;
    }
    return previous[b.length] <= max;
}
const allowedEdits = (token) => token.length >= 8 ? 2 : token.length >= 4 ? 1 : 0;
exports.allowedEdits = allowedEdits;
/** Same token, or a close typo of it (e.g. "seleniun" ~ "selenium"). */
function tokensMatch(a, b) {
    return a === b || withinEdits(a, b, Math.min((0, exports.allowedEdits)(a), (0, exports.allowedEdits)(b)));
}
/** Replaces misspelled words with the closest known skill word; unknown words are kept. */
function correctQuery(query) {
    return query.replace(TOKEN, (word) => {
        const token = word.toLocaleLowerCase();
        if (VOCABULARY.includes(token))
            return word;
        const edits = (0, exports.allowedEdits)(token);
        if (edits === 0)
            return word;
        const match = VOCABULARY.find((candidate) => withinEdits(token, candidate, edits));
        return match ?? word;
    });
}
