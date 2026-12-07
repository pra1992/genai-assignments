import { NextFunction, Request, Response } from "express";
import { v4 as uuidv4 } from "uuid";

export function requestId(req: Request, res: Response, next: NextFunction): void {
  const requestId = req.header("x-request-id") || uuidv4();
  res.setHeader("x-request-id", requestId);
  res.locals.requestId = requestId;
  next();
}
