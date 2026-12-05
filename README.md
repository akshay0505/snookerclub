# Snooker Club Management System

Monorepo (pnpm workspaces):

| Folder          | What                                                                                         |
| --------------- | -------------------------------------------------------------------------------------------- |
| `clubmgmtapis/` | API: Node.js, TypeScript, Express 5, Zod, Drizzle ORM, Postgres, pino. Dockerfile lives here |
| `clubmgmtui/`   | Web app: Next.js 16 static export, Tailwind 4, TanStack Query, Radix UI                      |
| `docs/`         | Build plan (`README.md`, phase files) and `runbook.md`                                       |

Quick start, deploy, rollback and restore steps: [docs/runbook.md](docs/runbook.md).

```bash
pnpm install && pnpm db:up
pnpm lint && pnpm typecheck && pnpm test    # what CI runs (plus e2e and image build)
```

## Status

| Release        | State                                                                                                |
| -------------- | ---------------------------------------------------------------------------------------------------- |
| v0.1 (Phase 0) | Code complete and tested locally. Infrastructure (hosts, domains, Cloudflare, Sentry) not set up yet |

## Hosting choices (Phase 0 decision, to fill in)

| Item                 | Choice           | Region | Monthly cost |
| -------------------- | ---------------- | ------ | ------------ |
| Postgres, production |                  |        |              |
| Postgres, staging    |                  |        |              |
| API container host   |                  |        |              |
| Web                  | Cloudflare Pages | global | free tier    |
| Domain               |                  |        |              |

## Branches

`main` → production, `develop` → staging, feature branches → pull requests into `develop`.
