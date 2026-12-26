import "dotenv/config";
import { z } from "zod";

const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(5000),
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  CLIENT_URL: z.string().min(1, "CLIENT_URL is required").default("http://localhost:3000"),
  API_BASE_URL: z.string().optional(),
  DB_URI: z.string().min(1, "DB_URI is required"),
  DB_NAME: z.string().optional(),
  BETTER_AUTH_URL: z.string().optional(),
  JWKS_URL: z.string().optional(),
  JWT_SECRET_KEY: z.string().optional(),
  STRIPE_SECRET_KEY: z.string().min(1, "STRIPE_SECRET_KEY is required"),
  STRIPE_PUBLISHABLE_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
  GEMINI_API_KEY: z.string().min(1, "GEMINI_API_KEY is required"),
  GEMINI_MODEL: z.string().default("gemini-3.5-flash-lite"),
  ADMIN_NAME: z.string().default("CaterPro Admin"),
  ADMIN_EMAIL: z.string().email().optional(),
  ADMIN_PASSWORD: z.string().min(6).optional(),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error("Invalid environment variables:", parsed.error.flatten().fieldErrors);
  process.exit(1);
}

const raw = parsed.data;

const clientOrigins = raw.CLIENT_URL.split(",")
  .map((origin) => origin.trim().replace(/\/+$/, ""))
  .filter(Boolean);

const primaryClientUrl = clientOrigins[0] ?? "http://localhost:3000";
const authBaseUrl = (raw.BETTER_AUTH_URL ?? primaryClientUrl).replace(/\/+$/, "");

export const env = {
  ...raw,
  isProduction: raw.NODE_ENV === "production",
  clientOrigins,
  primaryClientUrl,
  authBaseUrl,
  jwksUrl: raw.JWKS_URL ?? `${authBaseUrl}/api/auth/jwks`,
  apiBaseUrl: (raw.API_BASE_URL ?? `http://localhost:${raw.PORT}`).replace(/\/+$/, ""),
};
