import fs from "fs";
import path from "path";
import multer from "multer";
import { randomUUID } from "crypto";
import { env } from "./env";

const uploadsDirectory = path.resolve(process.cwd(), "uploads");

if (!fs.existsSync(uploadsDirectory)) {
  fs.mkdirSync(uploadsDirectory, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (_req, _file, callback) => {
    callback(null, uploadsDirectory);
  },
  filename: (_req, file, callback) => {
    callback(null, `${randomUUID()}.pdf`);
  }
});

export const upload = multer({
  storage,
  limits: {
    fileSize: env.maxUploadSizeMb * 1024 * 1024
  },
  fileFilter: (_req, file, callback) => {
    const hasPdfExtension = path.extname(file.originalname).toLowerCase() === ".pdf";
    const hasPdfMimeType = file.mimetype === "application/pdf";

    if (!hasPdfExtension || !hasPdfMimeType) {
      callback(
        Object.assign(new Error("Only PDF files are allowed"), {
          statusCode: 415,
          errorCode: "INVALID_FILE_TYPE"
        })
      );
      return;
    }

    callback(null, true);
  }
});
