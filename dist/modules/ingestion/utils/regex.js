"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.EXPERIENCE_REGEX = exports.PHONE_REGEX = exports.EMAIL_REGEX = void 0;
exports.extractEmail = extractEmail;
exports.extractPhone = extractPhone;
exports.extractExperience = extractExperience;
exports.EMAIL_REGEX = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i;
exports.PHONE_REGEX = /(\+91[\-\s]?)?[0]?(91)?[789]\d{9}/;
exports.EXPERIENCE_REGEX = /(\d+(?:\.\d+)?)\+?\s*(?:years?|yrs)/i;
function extractEmail(text) {
    return text.match(exports.EMAIL_REGEX)?.[0] ?? null;
}
function extractPhone(text) {
    return text.match(exports.PHONE_REGEX)?.[0] ?? null;
}
function extractExperience(text) {
    const match = text.match(exports.EXPERIENCE_REGEX);
    return match ? Number(match[1]) : null;
}
