"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.logger = logger;
function logger(req, res, next) {
    const startedAt = Date.now();
    res.on("finish", () => {
        const durationMs = Date.now() - startedAt;
        const endpoint = req.originalUrl.split("?")[0];
        console.log(JSON.stringify({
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
        }));
    });
    next();
}
