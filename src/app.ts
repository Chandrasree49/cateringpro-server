import express from "express";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import mongoose from "mongoose";
import { env } from "./config/env";
import { notFound } from "./middlewares/notFound";
import { errorHandler } from "./middlewares/errorHandler";
import { sendResponse } from "./utils/sendResponse";

const app = express();

app.set("trust proxy", 1);

app.use(
  helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" },
  }),
);

app.use(
  cors({
    origin(origin, callback) {
      // Allow non-browser tools (curl, webhooks, server-to-server)
      if (!origin) {
        callback(null, true);
        return;
      }
      const normalized = origin.replace(/\/+$/, "");
      if (env.clientOrigins.includes(normalized)) {
        callback(null, true);
        return;
      }
      callback(new Error(`CORS blocked for origin: ${origin}`));
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "X-Requested-With"],
  }),
);

if (!env.isProduction) {
  app.use(morgan("dev"));
}

// NOTE: Stripe webhook route (requiring raw body) will be mounted here before express.json()

app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ extended: true, limit: "2mb" }));

app.get("/", (_req, res) => {
  sendResponse(res, {
    message: "CaterPro API is running",
    data: {
      service: "caterpro-server",
      environment: env.NODE_ENV,
      timestamp: new Date().toISOString(),
    },
  });
});

app.get("/api/health", (_req, res) => {
  const dbStateMap: Record<number, string> = {
    0: "disconnected",
    1: "connected",
    2: "connecting",
    3: "disconnecting",
  };
  sendResponse(res, {
    message: "OK",
    data: {
      uptime: Math.round(process.uptime()),
      database: dbStateMap[mongoose.connection.readyState] ?? "unknown",
      timestamp: new Date().toISOString(),
    },
  });
});

// Domain API routes will be mounted here

app.use(notFound);
app.use(errorHandler);

export default app;
