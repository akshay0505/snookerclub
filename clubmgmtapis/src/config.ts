import { z } from "zod";

const WEAK_WORDS = ["changeme", "secret", "password", "example", "12345"];

const secret = z
  .string({ error: "is required" })
  .min(32, "must be at least 32 characters")
  .refine((v) => !WEAK_WORDS.some((w) => v.toLowerCase().includes(w)), "contains a weak word")
  .refine((v) => new Set(v).size >= 12, "is not random enough");

const bool = z.enum(["true", "false", "1", "0"]).transform((v) => v === "true" || v === "1");

const schema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().positive().default(4000),
    DB_URL: z
      .string({ error: "is required" })
      .regex(/^postgres(ql)?:\/\//, "must be a postgres:// connection string"),
    DB_POOL_MAX: z.coerce.number().int().min(1).max(50).default(5),
    JWT_ACCESS_SECRET: secret,
    JWT_REFRESH_SECRET: secret,
    ACCESS_TOKEN_TTL_MIN: z.coerce.number().int().min(1).max(60).default(15),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(60).default(7),
    WEB_ORIGINS: z
      .string({ error: "is required" })
      .transform((v) =>
        v
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
      )
      .pipe(
        z
          .array(z.url().refine((u) => !u.includes("*"), "wildcards are not allowed"))
          .min(1, "needs at least one origin"),
      ),
    COOKIE_SECURE: bool.default(true),
    /** lax: web and API share a site. none: they do not (e.g. API on *.run.app); needs Secure. */
    COOKIE_SAMESITE: z.enum(["lax", "none"]).default("lax"),
    TRUST_PROXY: z.coerce.number().int().min(0).max(5).default(0),
    /** Per signed-in session. */
    RATE_LIMIT_PER_MIN: z.coerce.number().int().min(10).default(300),
    /** Per IP address. High, because the whole club shares one Wi-Fi IP. */
    RATE_LIMIT_IP_PER_MIN: z.coerce.number().int().min(10).default(3000),
    LOG_LEVEL: z
      .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
      .default("info"),
  })
  .refine((c) => c.JWT_ACCESS_SECRET !== c.JWT_REFRESH_SECRET, {
    path: ["JWT_REFRESH_SECRET"],
    message: "must be different from JWT_ACCESS_SECRET",
  })
  .refine((c) => c.COOKIE_SAMESITE !== "none" || c.COOKIE_SECURE, {
    path: ["COOKIE_SAMESITE"],
    message: "none requires COOKIE_SECURE=true (browsers reject SameSite=None without Secure)",
  })
  .refine((c) => c.NODE_ENV !== "production" || c.COOKIE_SECURE, {
    path: ["COOKIE_SECURE"],
    message: "must be true in production",
  })
  .refine(
    (c) => c.NODE_ENV !== "production" || c.WEB_ORIGINS.every((o) => o.startsWith("https://")),
    {
      path: ["WEB_ORIGINS"],
      message: "must all be https in production",
    },
  );

export type Config = z.infer<typeof schema>;

export class ConfigError extends Error {}

/** Validates environment variables. Throws a readable error listing every problem. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const result = schema.safeParse(env);
  if (!result.success) {
    const lines = result.error.issues.map(
      (i) => `  - ${i.path.join(".") || "(root)"}: ${i.message}`,
    );
    throw new ConfigError(`Invalid configuration:\n${lines.join("\n")}`);
  }
  return result.data;
}
