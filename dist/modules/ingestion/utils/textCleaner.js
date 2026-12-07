"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.cleanResumeText = cleanResumeText;
function cleanResumeText(rawText) {
    return rawText
        .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
        .replace(/\r\n?/g, "\n")
        .replace(/[ \t]+/g, " ")
        .replace(/ *\n */g, "\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
}
