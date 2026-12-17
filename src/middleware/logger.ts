import { NextFunction, Request, Response } from "express";

export function requestLogPath(url: string): string {
  const path = url.split("?")[0];
  return /^\/v1\/candidate(?:\/|%2f|$)/i.test(path) ? "/v1/candidate/:id" : path;
}

export function logger(req: Request, res: Response, next: NextFunction): void {
  const startedAt = Date.now();

  res.on("finish", () => {
    const durationMs = Date.now() - startedAt;
    const endpoint = requestLogPath(req.originalUrl);
    console.log(
      JSON.stringify({
        requestId: res.locals.requestId,
        method: req.method,
        path: endpoint,
        endpoint,
        ...(endpoint === "/v1/resume/inject" && req.file
          ? { fileName: req.file.originalname }
          : {}),
        statusCode: res.statusCode,
        durationMs,
        ...(res.locals.componentTimings ? { componentTimings: res.locals.componentTimings } : {}),
        ...(res.locals.ingestionTimings || {})
      })
    );
  });

  next();
}
