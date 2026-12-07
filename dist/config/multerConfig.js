"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.upload = void 0;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const multer_1 = __importDefault(require("multer"));
const crypto_1 = require("crypto");
const env_1 = require("./env");
const uploadsDirectory = path_1.default.resolve(process.cwd(), "uploads");
if (!fs_1.default.existsSync(uploadsDirectory)) {
    fs_1.default.mkdirSync(uploadsDirectory, { recursive: true });
}
const storage = multer_1.default.diskStorage({
    destination: (_req, _file, callback) => {
        callback(null, uploadsDirectory);
    },
    filename: (_req, file, callback) => {
        callback(null, `${(0, crypto_1.randomUUID)()}.pdf`);
    }
});
exports.upload = (0, multer_1.default)({
    storage,
    limits: {
        fileSize: env_1.env.maxUploadSizeMb * 1024 * 1024
    },
    fileFilter: (_req, file, callback) => {
        const hasPdfExtension = path_1.default.extname(file.originalname).toLowerCase() === ".pdf";
        const hasPdfMimeType = file.mimetype === "application/pdf";
        if (!hasPdfExtension || !hasPdfMimeType) {
            callback(Object.assign(new Error("Only PDF files are allowed"), {
                statusCode: 415,
                errorCode: "INVALID_FILE_TYPE"
            }));
            return;
        }
        callback(null, true);
    }
});
