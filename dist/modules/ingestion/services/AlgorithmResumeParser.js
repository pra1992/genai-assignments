"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.AlgorithmResumeParser = void 0;
const skills_1 = require("../../../config/skills");
const regex_1 = require("../utils/regex");
const resumeName_1 = require("../utils/resumeName");
const resumeExperience_1 = require("../utils/resumeExperience");
const ROLE_WORDS = /engineer|architect|developer|tester|analyst|manager|consultant|specialist|associate|executive|officer|administrator|coordinator|designer|recruiter|accountant|intern\b|lead\b|director|supervisor|assistant|programmer|scientist|marketer|writer|editor|technician/i;
const BULLET = /^\s*[•●▪◦\-*–]/;
class AlgorithmResumeParser {
    parseResume(rawText) {
        const lines = rawText
            .replace(/\r\n?/g, "\n")
            .split("\n")
            .map((line) => line.replace(/\s+/g, " ").trim())
            .filter(Boolean);
        const name = (0, resumeName_1.resumeNameFromText)(lines);
        const role = this.findRole(lines);
        const company = this.findCompany(lines);
        const education = this.findEducation(lines);
        const location = this.findLocation(lines);
        const experienceMatches = [
            ...rawText.matchAll(/(\d+(?:\.\d+)?)\+?\s*(?:years?|yrs)/gi)
        ];
        const totalExperience = experienceMatches.length > 0
            ? Math.max(...experienceMatches.map((match) => Number(match[1])))
            : (0, resumeExperience_1.experienceFromDateRanges)(lines);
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
    findRole(lines) {
        const excluded = [
            "PROFESSIONAL SUMMARY",
            "PROFESSIONAL EXPERIENCE",
            "SKILLS",
            "EDUCATION",
            "ACHIEVEMENTS"
        ];
        const candidates = lines.filter((line) => ROLE_WORDS.test(line) &&
            !excluded.includes(line.toUpperCase()) &&
            !BULLET.test(line) &&
            !line.includes("•") &&
            line.length <= 120);
        const role = candidates[0] ?? this.roleBelowName(lines);
        return role ? role.replace(/\s+from\s+.*$/i, "").trim() || null : null;
    }
    // Short title-like line right under the name, e.g. "Test Engineer" or "Digital Marketer".
    roleBelowName(lines) {
        const nameIndex = lines.findIndex((line) => (0, resumeName_1.resumeNameFromText)([line]) !== null);
        const next = lines[nameIndex + 1];
        if (nameIndex >= 0 &&
            nameIndex < 5 &&
            next &&
            next.split(/\s+/).length <= 5 &&
            !/[@\d:|]|https?:|^(?:summary|profile|objective|skills|education|experience|contact|about)/i.test(next)) {
            return next;
        }
        return null;
    }
    findCompany(lines) {
        const experienceIndex = lines.findIndex((line) => /^(?:professional\s+|work\s+|employment\s+|career\s+)?(?:experience|history)\s*:?$|^work\s+history$|^employment(?:\s+history)?\s*:?$/i.test(line));
        const start = experienceIndex >= 0 ? experienceIndex + 1 : 0;
        for (let index = start; index < lines.length; index += 1) {
            const line = lines[index];
            if (experienceIndex >= 0 && /^(?:education|skills|projects?|certifications?|achievements)\s*:?$/i.test(line)) {
                break;
            }
            if (BULLET.test(line) || line.length > 100)
                continue;
            const withoutDates = line
                .replace(/\(?\b(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+)?(?:\d{1,2}\s*[/.-]\s*)?(?:19|20)\d{2}\b.*$/iu, "")
                .replace(/[|,\-\u2013\s]+$/u, "")
                .trim();
            if (!withoutDates || /project:|key responsibilities|responsibilities:/i.test(line))
                continue;
            if (ROLE_WORDS.test(withoutDates)) {
                const atMatch = withoutDates.match(/\s(?:at|@)\s+(.+)$/i) ??
                    withoutDates.match(/[|,]\s*([^|,]+)$/);
                if (atMatch && !ROLE_WORDS.test(atMatch[1]))
                    return atMatch[1].trim();
                continue;
            }
            if (experienceIndex < 0 && !/\b(?:pvt|ltd|inc|llc|technologies|solutions|systems|services|corp|limited|labs|software)\b/i.test(withoutDates)) {
                continue;
            }
            if (/[.:]$/.test(withoutDates) || withoutDates.split(/\s+/).length > 10)
                continue;
            return withoutDates;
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
