"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ingestionRoutes = void 0;
const express_1 = require("express");
const multer_1 = __importDefault(require("multer"));
const ingestionController_1 = require("../controllers/ingestionController");
const multerConfig_1 = require("../../../config/multerConfig");
exports.ingestionRoutes = (0, express_1.Router)();
const uploadBatch = multerConfig_1.upload.array("files", 10);
function handleBatchUpload(req, res, next) {
    uploadBatch(req, res, (error) => {
        if (error instanceof multer_1.default.MulterError && error.code === "LIMIT_UNEXPECTED_FILE") {
            if (error.field === "files") {
                res.status(400).json({
                    success: false,
                    requestId: res.locals.requestId,
                    errorCode: "FILE_COUNT_EXCEEDED",
                    message: "A maximum of 10 PDF files can be uploaded per batch"
                });
                return;
            }
            res.status(400).json({
                success: false,
                requestId: res.locals.requestId,
                errorCode: "UNEXPECTED_FILE_FIELD",
                message: 'Use form-data key "files"'
            });
            return;
        }
        next(error);
    });
}
exports.ingestionRoutes.get("/resume/health", ingestionController_1.ingestionController.health);
exports.ingestionRoutes.post("/resume/upload", multerConfig_1.upload.single("file"), ingestionController_1.ingestionController.upload);
exports.ingestionRoutes.post("/resume/extract", multerConfig_1.upload.single("file"), ingestionController_1.ingestionController.extract);
exports.ingestionRoutes.post("/resume/clean", ingestionController_1.ingestionController.clean);
exports.ingestionRoutes.post("/resume/skills", ingestionController_1.ingestionController.detectSkills);
exports.ingestionRoutes.post("/resume/parse", ingestionController_1.ingestionController.parse);
exports.ingestionRoutes.post("/resume/llm-parse", ingestionController_1.ingestionController.llmParse);
exports.ingestionRoutes.post("/resume/embed", ingestionController_1.ingestionController.embed);
exports.ingestionRoutes.post("/resume/store", ingestionController_1.ingestionController.store);
exports.ingestionRoutes.post("/resume/inject", multerConfig_1.upload.single("file"), ingestionController_1.ingestionController.injectResume);
exports.ingestionRoutes.post("/resume/inject/batch", handleBatchUpload, ingestionController_1.ingestionController.injectResumeBatch);
