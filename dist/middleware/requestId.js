"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.requestId = requestId;
const uuid_1 = require("uuid");
function requestId(req, res, next) {
    const requestId = req.header("x-request-id") || (0, uuid_1.v4)();
    res.setHeader("x-request-id", requestId);
    res.locals.requestId = requestId;
    next();
}
