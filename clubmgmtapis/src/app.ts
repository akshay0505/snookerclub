import { createHash, randomUUID } from "node:crypto";
import cookieParser from "cookie-parser";
import cors from "cors";
import express, { Router } from "express";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import helmet from "helmet";
import type { Logger } from "pino";
import { pinoHttp } from "pino-http";
import type { Config } from "./config.js";
import type { Db } from "./db/client.js";
import { tooManyRequests } from "./lib/errors.js";
import { CSRF_HEADER, csrfGuard } from "./middleware/csrf.js";
import { errorHandler, notFoundHandler } from "./middleware/errors.js";
import { createGuards } from "./middleware/guards.js";
import { auditRoutes } from "./modules/audit/audit.routes.js";
import { createAuditService } from "./modules/audit/audit.service.js";
import { authRoutes } from "./modules/auth/auth.routes.js";
import { createAuthService } from "./modules/auth/auth.service.js";
import { createLoginLimiter, type LoginLimiter } from "./modules/auth/login-limiter.js";
import { createTokenService } from "./modules/auth/tokens.js";
import { healthRoutes } from "./modules/health/health.routes.js";
import { settingsRoutes } from "./modules/settings/settings.routes.js";
import { createSettingsService } from "./modules/settings/settings.service.js";
import { usersRoutes } from "./modules/users/users.routes.js";
import { billsRoutes } from "./modules/billing/bills.routes.js";
import { createBillingService } from "./modules/billing/billing.service.js";
import { catalogRoutes } from "./modules/catalog/catalog.routes.js";
import { createCatalogService } from "./modules/catalog/catalog.service.js";
import { createCustomersService, customersRoutes } from "./modules/customers/customers.js";
import { sessionsRoutes } from "./modules/sessions/sessions.routes.js";
import { counterTabsRoutes } from "./modules/counter-tabs/counter-tabs.routes.js";
import { stockRoutes } from "./modules/stock/stock.routes.js";
import { discountsRoutes } from "./modules/discounts/discounts.routes.js";
import { membershipRoutes } from "./modules/membership/membership.routes.js";
import { createMembershipService } from "./modules/membership/membership.service.js";
import { createAnalytics } from "./modules/dashboard/analytics.js";
import { createClosingService } from "./modules/dashboard/closing.js";
import { createCreditDashboard } from "./modules/dashboard/credit.js";
import { dashboardRoutes } from "./modules/dashboard/dashboard.routes.js";
import { createInsights } from "./modules/dashboard/insights.js";
import { createDiscountsService } from "./modules/discounts/discounts.service.js";
import { createStockService } from "./modules/stock/stock.service.js";
import { createCounterTabsService } from "./modules/counter-tabs/counter-tabs.service.js";
import { createSessionsService } from "./modules/sessions/sessions.service.js";
import { createUsersService } from "./modules/users/users.service.js";

const REQUEST_ID = /^[A-Za-z0-9._-]{8,64}$/;

export function buildApp(deps: {
  config: Config;
  db: Db;
  logger: Logger;
  limiter?: LoginLimiter;
  now?: () => Date;
}) {
  const { config, db, logger } = deps;
  /** The only clock the business logic uses. Tests replace it to move time forward. */
  const now = deps.now ?? (() => new Date());

  const tokens = createTokenService({
    accessSecret: config.JWT_ACCESS_SECRET,
    refreshSecret: config.JWT_REFRESH_SECRET,
    accessTtlMin: config.ACCESS_TOKEN_TTL_MIN,
    refreshTtlDays: config.REFRESH_TOKEN_TTL_DAYS,
  });
  const guards = createGuards({ db, tokens });
  const auth = createAuthService({ db, tokens, limiter: deps.limiter ?? createLoginLimiter() });
  const users = createUsersService({ db });
  const settings = createSettingsService({ db });
  const audit = createAuditService({ db });
  const catalog = createCatalogService({ db, now });
  const customers = createCustomersService({ db, now });
  const sessions = createSessionsService({ db, now });
  const billing = createBillingService({ db, now });
  const tabs = createCounterTabsService({ db, now });
  const stock = createStockService({ db, now });
  const discountsSvc = createDiscountsService({ db, now });
  const membership = createMembershipService({ db, now });
  const analytics = createAnalytics({ db });
  const creditDash = createCreditDashboard({ db });
  const insights = createInsights({ db, analytics });
  const closing = createClosingService({ db });

  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", config.TRUST_PROXY);

  app.use(
    pinoHttp({
      logger,
      genReqId: (req, res) => {
        const incoming = req.headers["x-request-id"];
        const id =
          typeof incoming === "string" && REQUEST_ID.test(incoming) ? incoming : randomUUID();
        res.setHeader("X-Request-Id", id);
        return id;
      },
      autoLogging: { ignore: (req) => req.url === "/healthz" },
      customLogLevel: (_req, res, err) =>
        err || res.statusCode >= 500 ? "error" : res.statusCode >= 400 ? "warn" : "info",
    }),
  );
  app.use(helmet({ crossOriginResourcePolicy: { policy: "same-site" } }));
  app.use(
    cors({
      origin: (origin, cb) => cb(null, !!origin && config.WEB_ORIGINS.includes(origin)),
      credentials: true,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
      allowedHeaders: ["Content-Type", CSRF_HEADER, "Idempotency-Key", "X-Request-Id"],
      exposedHeaders: ["X-Request-Id", "Retry-After"],
      maxAge: 600,
    }),
  );
  // Two limits. Every phone on the club Wi-Fi shares one public IP, so the per-IP ceiling is
  // high; the tighter limit is per signed-in session (keyed by a hash of the access cookie).
  // Login has its own much stricter lockout.
  const limited = (_req: express.Request, _res: express.Response, next: express.NextFunction) =>
    next(tooManyRequests("Too many requests. Please slow down"));
  app.use(
    rateLimit({
      windowMs: 60_000,
      limit: config.RATE_LIMIT_IP_PER_MIN,
      standardHeaders: "draft-8",
      legacyHeaders: false,
      identifier: "ip",
      handler: limited,
    }),
  );
  app.use(
    rateLimit({
      windowMs: 60_000,
      limit: config.RATE_LIMIT_PER_MIN,
      standardHeaders: false,
      legacyHeaders: false,
      identifier: "session",
      keyGenerator: (req) => {
        const token = /(?:^|;\s*)sc_at=([^;]+)/.exec(req.headers.cookie ?? "")?.[1];
        return token
          ? `s:${createHash("sha256").update(token).digest("base64url")}`
          : `ip:${ipKeyGenerator(req.ip ?? "")}`;
      },
      handler: limited,
    }),
  );
  app.use(csrfGuard(config.WEB_ORIGINS));
  app.use(express.json({ limit: "100kb" }));
  app.use(cookieParser());

  app.use(healthRoutes({ guards, db }));

  const api = Router();
  api.use(
    "/auth",
    authRoutes({
      guards,
      auth,
      cookies: { secure: config.COOKIE_SECURE, sameSite: config.COOKIE_SAMESITE },
    }),
  );
  api.use("/users", usersRoutes({ guards, users }));
  api.use("/settings", settingsRoutes({ guards, settings }));
  api.use("/audit-logs", auditRoutes({ guards, audit }));
  api.use(customersRoutes({ guards, customers }));
  api.use(catalogRoutes({ guards, catalog }));
  api.use(sessionsRoutes({ guards, sessions, billing }));
  api.use(billsRoutes({ guards, billing }));
  api.use("/counter-tabs", counterTabsRoutes({ guards, tabs }));
  api.use(stockRoutes({ guards, stock }));
  api.use(discountsRoutes({ guards, discounts: discountsSvc }));
  api.use(membershipRoutes({ guards, membership }));
  api.use(dashboardRoutes({ guards, db, now, analytics, credit: creditDash, insights, closing }));
  app.use("/api/v1", api);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
