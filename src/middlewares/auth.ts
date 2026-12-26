import type { NextFunction, Request, Response } from "express";
import mongoose from "mongoose";
import { env } from "../config/env";
import { User, type UserRole } from "../models/User";
import { ApiError } from "../utils/ApiError";

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  image?: string;
  role: UserRole;
  isActive: boolean;
  businessName?: string;
}

export interface AuthRequest extends Request {
  user?: AuthenticatedUser;
}

type JoseModule = typeof import("jose", { with: { "resolution-mode": "import" } });

let joseLoader: Promise<{
  jwks: ReturnType<JoseModule["createRemoteJWKSet"]>;
  jwtVerify: JoseModule["jwtVerify"];
}> | null = null;

function getJoseVerifier() {
  if (!joseLoader) {
    joseLoader = import("jose").then((mod) => ({
      jwks: mod.createRemoteJWKSet(new URL(env.jwksUrl)),
      jwtVerify: mod.jwtVerify,
    }));
  }
  return joseLoader;
}

function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return null;
  }
  const token = authHeader.slice(7).trim();
  return token || null;
}

async function resolveUserFromPayload(sub?: string, email?: string) {
  if (sub && mongoose.Types.ObjectId.isValid(sub)) {
    const byObjId = await User.findById(sub).lean();
    if (byObjId) return byObjId;
  }
  if (sub) {
    // Fallback in case BetterAuth stored a string _id or id field
    const byStringId = await User.collection.findOne({
      $or: [{ _id: sub as unknown as mongoose.Types.ObjectId }, { id: sub }],
    });
    if (byStringId) return byStringId as unknown as ReturnType<typeof User.findById> extends Promise<infer T> ? T : never;
  }
  if (email) {
    const byEmail = await User.findOne({ email: email.toLowerCase() }).lean();
    if (byEmail) return byEmail;
  }
  return null;
}

export async function requireAuth(
  req: AuthRequest,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const token = extractBearerToken(req);
    if (!token) {
      throw ApiError.unauthorized("Missing Bearer authentication token");
    }

    const { jwks, jwtVerify } = await getJoseVerifier();
    const { payload } = await jwtVerify(token, jwks, {
      clockTolerance: 30,
    });

    const sub = typeof payload.sub === "string" ? payload.sub : undefined;
    const email = typeof payload.email === "string" ? payload.email : undefined;

    if (!sub && !email) {
      throw ApiError.unauthorized("Invalid authentication token payload");
    }

    const dbUser = (await resolveUserFromPayload(sub, email)) as
      | {
          _id: unknown;
          email: string;
          name: string;
          image?: string;
          role?: UserRole;
          isActive?: boolean;
          businessName?: string;
        }
      | null;

    if (!dbUser) {
      throw ApiError.unauthorized("User account not found");
    }

    if (dbUser.isActive === false) {
      throw ApiError.forbidden("Your account has been deactivated. Please contact support.");
    }

    req.user = {
      id: String(dbUser._id),
      email: dbUser.email,
      name: dbUser.name,
      image: dbUser.image ?? "",
      role: (dbUser.role ?? "customer") as UserRole,
      isActive: true,
      businessName: dbUser.businessName ?? "",
    };

    next();
  } catch (err) {
    if (err instanceof ApiError) {
      next(err);
      return;
    }
    const message =
      err instanceof Error && err.name === "JWTExpired"
        ? "Authentication token has expired"
        : "Invalid or unverifiable authentication token";
    next(ApiError.unauthorized(message));
  }
}

export function authorize(...allowedRoles: UserRole[]) {
  return (req: AuthRequest, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(ApiError.unauthorized("Authentication required"));
      return;
    }
    if (!allowedRoles.includes(req.user.role)) {
      next(ApiError.forbidden("You do not have permission to access this resource"));
      return;
    }
    next();
  };
}
