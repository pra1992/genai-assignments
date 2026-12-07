"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ResumeParserService = void 0;
const fs_1 = __importDefault(require("fs"));
const pdf_parse_1 = require("pdf-parse");
class ResumeParserService {
    async extractTextFromPdf(filePath) {
        const buffer = await fs_1.default.promises.readFile(filePath);
        const parser = new pdf_parse_1.PDFParse({ data: new Uint8Array(buffer) });
        try {
            const result = await parser.getText();
            return result.text.trim();
        }
        finally {
            await parser.destroy();
        }
    }
}
exports.ResumeParserService = ResumeParserService;
