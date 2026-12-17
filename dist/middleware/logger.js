"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.requestLogPath = requestLogPath;
exports.logger = logger;
function requestLogPath(url) {
    const path = url.split("?")[0];
    return /^\/v1\/candidate(?:\/|%2f|$)/i.test(path) ? "/v1/candidate/:id" : path;
}
function logger(req, res, next) {
    const startedAt = Date.now();
    res.on("finish", () => {
        const durationMs = Date.now() - startedAt;
        const endpoint = requestLogPath(req.originalUrl);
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
