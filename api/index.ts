import type { Request, Response } from "express";
import mongoose from "mongoose";
import { connectDatabase } from "../src/config/db";
import app from "../src/app";

let isConnecting: Promise<typeof mongoose> | null = null;

export default async function handler(req: Request, res: Response) {
  if (mongoose.connection.readyState !== 1) {
    if (!isConnecting) {
      isConnecting = connectDatabase().finally(() => {
        isConnecting = null;
      });
    }
    await isConnecting;
  }

  return app(req, res);
}
