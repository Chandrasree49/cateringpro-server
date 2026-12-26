import type { Response } from "express";

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

interface SendResponseOptions<T> {
  statusCode?: number;
  message: string;
  data?: T;
  meta?: PaginationMeta | Record<string, unknown>;
}

export function sendResponse<T>(res: Response, options: SendResponseOptions<T>): Response {
  const { statusCode = 200, message, data, meta } = options;
  return res.status(statusCode).json({
    success: true,
    message,
    ...(data !== undefined ? { data } : {}),
    ...(meta !== undefined ? { meta } : {}),
  });
}
