"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.LLMResumeParser = void 0;
const env_1 = require("../../../config/env");
const AlgorithmResumeParser_1 = require("./AlgorithmResumeParser");
class LLMResumeParser {
    async parseResume(rawText) {
        if (!env_1.env.groqApiKey) {
            throw new Error("LLM_PARSER_NOT_CONFIGURED");
        }
        const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
            method: "POST",
            headers: {
                Authorization: `Bearer ${env_1.env.groqApiKey}`,
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                model: env_1.env.groqModel,
                temperature: 0,
                response_format: { type: "json_object" },
                messages: [
                    {
                        role: "system",
                        content: "Extract resume fields only from the supplied resume text. Do not infer or invent information. Return a JSON object with name, email, phone, location, company, role, education, totalExperience, relevantExperience, skills, jobTitles, and experienceSummary. Use null for missing scalar values and empty arrays for missing list values."
                    },
                    {
                        role: "user",
                        content: rawText
                    }
                ]
            })
        });
        if (!response.ok) {
            throw new Error(`LLM_PROVIDER_ERROR_${response.status}`);
        }
        const result = (await response.json());
        const content = result.choices?.[0]?.message?.content;
        if (!content) {
            throw new Error("LLM_INVALID_RESPONSE");
        }
        let parsed;
        try {
            parsed = JSON.parse(content);
        }
        catch {
            throw new Error("LLM_INVALID_RESPONSE");
        }
        const validated = this.validate(parsed);
        return this.groundToSource(validated, rawText);
    }
    validate(value) {
        if (typeof value !== "object" || value === null || Array.isArray(value)) {
            throw new Error("LLM_INVALID_SCHEMA");
        }
        const record = value;
        const nullableString = (key) => {
            const field = record[key];
            if (field === undefined || field === null)
                return null;
            if (typeof field !== "string")
                throw new Error("LLM_INVALID_SCHEMA");
            return field;
        };
        const nullableNumber = (key) => {
            const field = record[key];
            if (field === undefined || field === null)
                return null;
            if (typeof field !== "number" || !Number.isFinite(field)) {
                throw new Error("LLM_INVALID_SCHEMA");
            }
            return field;
        };
        const stringArray = (key) => {
            const field = record[key];
            if (field === undefined || field === null)
                return [];
            if (!Array.isArray(field) ||
                !field.every((item) => typeof item === "string")) {
                throw new Error("LLM_INVALID_SCHEMA");
            }
            return field;
        };
        return {
            name: nullableString("name"),
            email: nullableString("email"),
            phone: nullableString("phone"),
            location: nullableString("location"),
            company: nullableString("company"),
            role: nullableString("role"),
            education: nullableString("education"),
            totalExperience: nullableNumber("totalExperience"),
            relevantExperience: nullableNumber("relevantExperience"),
            skills: stringArray("skills"),
            jobTitles: stringArray("jobTitles"),
            experienceSummary: nullableString("experienceSummary")
        };
    }
    groundToSource(parsed, rawText) {
        const normalize = (value) => value.toLowerCase().replace(/\s+/g, " ").trim();
        const source = normalize(rawText);
        const sourceString = (value) => value && source.includes(normalize(value)) ? value : null;
        const deterministic = new AlgorithmResumeParser_1.AlgorithmResumeParser().parseResume(rawText);
        const sourceNumber = (value) => value !== null &&
            value !== undefined &&
            new RegExp(`\\b${value}(?:\\.\\d+)?\\s*\\+?\\s*(?:years?|yrs)`, "i").test(rawText)
            ? value
            : null;
        return {
            name: sourceString(parsed.name) ?? deterministic.name ?? null,
            email: sourceString(parsed.email) ?? deterministic.email,
            phone: sourceString(parsed.phone) ?? deterministic.phone,
            location: sourceString(parsed.location) ?? deterministic.location,
            company: sourceString(parsed.company) ?? deterministic.company,
            role: sourceString(parsed.role) ?? deterministic.role,
            education: sourceString(parsed.education) ?? deterministic.education,
            totalExperience: sourceNumber(parsed.totalExperience) ?? deterministic.totalExperience ?? null,
            relevantExperience: sourceNumber(parsed.relevantExperience),
            skills: deterministic.skills,
            jobTitles: (parsed.jobTitles ?? []).filter((title) => source.includes(normalize(title))),
            experienceSummary: null
        };
    }
}
exports.LLMResumeParser = LLMResumeParser;
