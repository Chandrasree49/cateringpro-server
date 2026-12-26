import type { NextFunction, Request, Response } from "express";
import { ZodError } from "zod";
import mongoose from "mongoose";
import { ApiError } from "../utils/ApiError";
import { env } from "../config/env";

interface MongoDuplicateError extends Error {
  code?: number;
  keyValue?: Record<string, unknown>;
}

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction,
): Response {
  let statusCode = 500;
  let message = "Internal server error";
  let details: unknown;

  if (err instanceof ApiError) {
    statusCode = err.statusCode;
    message = err.message;
    details = err.details;
  } else if (err instanceof ZodError) {
    statusCode = 400;
    message = "Validation failed";
    details = err.issues.map((issue) => ({
      field: issue.path.join("."),
      message: issue.message,
    }));
  } else if (err instanceof mongoose.Error.ValidationError) {
    statusCode = 400;
    message = "Database validation failed";
    details = Object.values(err.errors).map((e) => ({
      field: e.path,
      message: e.message,
    }));
  } else if (err instanceof mongoose.Error.CastError) {
    statusCode = 400;
    message = `Invalid ${err.path}: ${String(err.value)}`;
  } else if (
    typeof err === "object" &&
    err !== null &&
    (err as MongoDuplicateError).code === 11000
  ) {
    statusCode = 409;
    const keys = Object.keys((err as MongoDuplicateError).keyValue ?? {});
    message = keys.length
      ? `Duplicate value for ${keys.join(", ")}. It must be unique.`
      : "Duplicate record already exists.";
  } else if (err instanceof Error) {
    message = env.isProduction ? "Something went wrong" : err.message;
  }

  if (!env.isProduction && statusCode >= 500) {
    console.error("[Error]", err);
  }

  return res.status(statusCode).json({
    success: false,
    message,
    ...(details !== undefined ? { details } : {}),
    ...(!env.isProduction && err instanceof Error && statusCode >= 500
      ? { stack: err.stack }
      : {}),
  });
}
