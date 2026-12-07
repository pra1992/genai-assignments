"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.AlgorithmResumeParser = void 0;
const skills_1 = require("../../../config/skills");
const regex_1 = require("../utils/regex");
class AlgorithmResumeParser {
    parseResume(rawText) {
        const lines = rawText
            .replace(/\r\n?/g, "\n")
            .split("\n")
            .map((line) => line.replace(/\s+/g, " ").trim())
            .filter(Boolean);
        const name = this.findName(lines);
        const role = this.findRole(lines);
        const company = this.findCompany(lines);
        const education = this.findEducation(lines);
        const location = this.findLocation(lines);
        const experienceMatches = [
            ...rawText.matchAll(/(\d+(?:\.\d+)?)\+?\s*(?:years?|yrs)/gi)
        ];
        const totalExperience = experienceMatches.length > 0
            ? Math.max(...experienceMatches.map((match) => Number(match[1])))
            : null;
        const jobTitles = this.findJobTitles(lines);
        return {
            name,
            email: (0, regex_1.extractEmail)(rawText),
            phone: (0, regex_1.extractPhone)(rawText),
            location,
            company,
            role,
            education,
            totalExperience,
            relevantExperience: null,
            skills: this.detectSkills(rawText),
            jobTitles,
            experienceSummary: null
        };
    }
    findName(lines) {
        const header = lines[0];
        if (!header || /resume|curriculum|@|tel|phone/i.test(header)) {
            return null;
        }
        return /^[A-Z][A-Za-z]+(?:\s+[A-Z][A-Za-z.]*){1,4}$/.test(header)
            ? header
            : null;
    }
    findRole(lines) {
        const excluded = [
            "PROFESSIONAL SUMMARY",
            "PROFESSIONAL EXPERIENCE",
            "SKILLS",
            "EDUCATION",
            "ACHIEVEMENTS"
        ];
        const candidates = lines.filter((line) => /engineer|architect|developer|tester|analyst|manager|consultant|specialist|associate/i.test(line) &&
            !excluded.includes(line.toUpperCase()) &&
            !line.includes("•"));
        return candidates[0] ?? null;
    }
    findCompany(lines) {
        const experienceIndex = lines.findIndex((line) => line.toUpperCase() === "PROFESSIONAL EXPERIENCE");
        if (experienceIndex < 0)
            return null;
        for (let index = experienceIndex + 1; index < lines.length; index += 1) {
            const line = lines[index];
            if (line &&
                !/\d{2}\/\d{4}|project:|key responsibilities/i.test(line) &&
                !/engineer|architect|developer|tester|analyst|manager|consultant|specialist|associate/i.test(line)) {
                return line;
            }
        }
        return null;
    }
    findEducation(lines) {
        for (const line of lines) {
            if (/bachelor|master|b\.?tech|m\.?tech|mba|diploma/i.test(line)) {
                return line;
            }
        }
        return null;
    }
    findLocation(lines) {
        const emailIndex = lines.findIndex((line) => (0, regex_1.extractEmail)(line));
        if (emailIndex >= 0) {
            const locationMatch = lines[emailIndex].match(/\b[A-Z][A-Za-z]+(?:\s[A-Z][A-Za-z]+)*$/);
            if (locationMatch && !/@/.test(locationMatch[0]))
                return locationMatch[0];
        }
        return null;
    }
    findJobTitles(lines) {
        return Array.from(new Set(lines.filter((line) => /engineer|architect|developer|tester|analyst|manager|consultant|specialist|associate/i.test(line) &&
            !line.includes("•") &&
            !/experience|summary|responsibilities|skills/i.test(line))));
    }
    detectSkills(rawText) {
        const normalizedText = rawText.toLowerCase();
        const matched = skills_1.SKILLS.filter((skill) => normalizedText.includes(skill.toLowerCase()));
        return matched.filter((skill) => !matched.some((other) => other !== skill &&
            other.length > skill.length &&
            other.toLowerCase().includes(skill.toLowerCase())));
    }
}
exports.AlgorithmResumeParser = AlgorithmResumeParser;
