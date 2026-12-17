"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.requestedSkillMentions = requestedSkillMentions;
exports.findSkillMentions = findSkillMentions;
const skills_1 = require("../../../config/skills");
function skillPattern(skill) {
    const escaped = skill.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
    return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "giu");
}
function requestedSkillMentions(query) {
    if (/\b(?:or|without|excluding|exclude|except|not|no)\b/i.test(query))
        return [];
    const matches = skills_1.SKILLS.flatMap((skill) => Array.from(query.matchAll(skillPattern(skill)), (match) => ({
        skill, start: match.index, end: match.index + match[0].length
    }))).sort((a, b) => (b.end - b.start) - (a.end - a.start));
    const selected = [];
    for (const match of matches) {
        if (!selected.some((other) => match.start < other.end && match.end > other.start)) {
            selected.push(match);
        }
    }
    const skills = [...new Set(selected.sort((a, b) => a.start - b.start).map((match) => match.skill))];
    return skills.length >= 2 ? skills : [];
}
function findSkillMentions(text, requestedSkills) {
    return requestedSkills.filter((skill) => skillPattern(skill).test(text));
}
