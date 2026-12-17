import { NextFunction, Request, Response } from "express";
import multer from "multer";
import { AppError } from "./AppError";
import { requestLogPath } from "./logger";

export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction
): void {
  let statusCode = 500;
  let errorCode = "INTERNAL_SERVER_ERROR";
  let message = "Internal server error";

  if (err instanceof AppError) {
    statusCode = err.statusCode;
    errorCode = err.errorCode;
    message = err.message;
  } else if (err instanceof multer.MulterError) {
    if (err.code === "LIMIT_FILE_SIZE") {
      statusCode = 413;
      errorCode = "FILE_TOO_LARGE";
      message = "Resume exceeds maximum upload size";
    } else if (err.code === "LIMIT_UNEXPECTED_FILE") {
      statusCode = 400;
      errorCode = "UNEXPECTED_FILE_FIELD";
      message = 'Use form-data key "file"';
    } else {
      statusCode = 400;
      errorCode = "INVALID_UPLOAD";
      message = "Invalid upload";
    }
  } else if (
    typeof err === "object" && err !== null &&
    "errorCode" in err && err.errorCode === "INVALID_FILE_TYPE"
  ) {
    statusCode = 415;
    errorCode = "INVALID_FILE_TYPE";
    message = "Only PDF files are allowed";
  } else if (
    typeof err === "object" && err !== null &&
    "type" in err && err.type === "entity.parse.failed"
  ) {
    statusCode = 400;
    errorCode = "INVALID_JSON";
    message = "Invalid JSON request body";
  } else if (
    typeof err === "object" && err !== null &&
    "type" in err && err.type === "entity.too.large"
  ) {
    statusCode = 413;
    errorCode = "REQUEST_TOO_LARGE";
    message = "Request body is too large";
  }

  if (statusCode >= 500) {
    console.error(JSON.stringify({
      requestId: res.locals.requestId,
      endpoint: requestLogPath(req.originalUrl),
      errorCode
    }));
  }

  res.status(statusCode).json({
    success: false,
    errorCode,
    message,
    requestId: res.locals.requestId
  });
}
