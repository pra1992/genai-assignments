import fs from "fs";
import { PDFParse } from "pdf-parse";

export class ResumeParserService {
  async extractTextFromPdf(filePath: string): Promise<string> {
    const buffer = await fs.promises.readFile(filePath);
    const parser = new PDFParse({ data: new Uint8Array(buffer) });

    try {
      const result = await parser.getText();
      return result.text.trim();
    } finally {
      await parser.destroy();
    }
  }
}
