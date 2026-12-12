"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.requireResumeName = requireResumeName;
const AppError_1 = require("../../../middleware/AppError");
function requireResumeName(name) {
    if (typeof name !== "string" || !name.trim()) {
        throw new AppError_1.AppError(422, "RESUME_NAME_REQUIRED", "Resume name is required; review and provide a name");
    }
    return name.trim();
}
