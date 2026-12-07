import { Router } from "express";
import multer from "multer";
import { ingestionController } from "../controllers/ingestionController";
import { upload } from "../../../config/multerConfig";

export const ingestionRoutes = Router();

const uploadBatch = upload.array("files", 10);

function handleBatchUpload(
  req: Parameters<typeof uploadBatch>[0],
  res: Parameters<typeof uploadBatch>[1],
  next: Parameters<typeof uploadBatch>[2]
): void {
  uploadBatch(req, res, (error: unknown) => {
    if (error instanceof multer.MulterError && error.code === "LIMIT_UNEXPECTED_FILE") {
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

ingestionRoutes.get("/resume/health", ingestionController.health);
ingestionRoutes.post(
  "/resume/upload",
  upload.single("file"),
  ingestionController.upload
);
ingestionRoutes.post(
  "/resume/extract",
  upload.single("file"),
  ingestionController.extract
);
ingestionRoutes.post("/resume/clean", ingestionController.clean);
ingestionRoutes.post("/resume/skills", ingestionController.detectSkills);
ingestionRoutes.post("/resume/parse", ingestionController.parse);
ingestionRoutes.post("/resume/llm-parse", ingestionController.llmParse);
ingestionRoutes.post("/resume/embed", ingestionController.embed);
ingestionRoutes.post("/resume/store", ingestionController.store);
ingestionRoutes.post(
  "/resume/inject",
  upload.single("file"),
  ingestionController.injectResume
);
ingestionRoutes.post(
  "/resume/inject/batch",
  handleBatchUpload,
  ingestionController.injectResumeBatch
);
