"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.resumeNameFromFileName = resumeNameFromFileName;
const resumeName_1 = require("./resumeName");
function resumeNameFromFileName(fileName) {
    const baseName = fileName.replace(/\.pdf$/i, "");
    const naukri = baseName.match(/^Naukri_([^[]+?)\[\d+y_\d+m\](?:\s+(?:\d+|\(\d+\)))*$/i);
    const candidate = (naukri ? naukri[1] : baseName)
        .replace(/(?:\s*\(\d+\))+\s*$/, "")
        .replace(/[_]+/g, " ")
        .replace(/(?:[\s_-]+(?:updated|resume|cv|curriculum\s+vitae))+[\s_-]*$/i, "")
        .replace(/([a-z])([A-Z])/g, "$1 $2")
        .replace(/[_\s]+/g, " ")
        .trim();
    if (!(0, resumeName_1.isPlausibleResumeName)(candidate))
        return null;
    if (!naukri)
        return candidate;
    return candidate
        .split(" ")
        .map((part) => part.length <= 2 && part === part.toUpperCase()
        ? part
        : `${part[0].toUpperCase()}${part.slice(1).toLowerCase()}`)
        .join(" ");
}
