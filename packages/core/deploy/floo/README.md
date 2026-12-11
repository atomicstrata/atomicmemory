# Deploy Core on Floo

[Floo](https://getfloo.com) runs production web apps with managed Postgres,
secrets, and logs, managed through its API and MCP server. This config runs
the Core container on Floo and gives it a Floo managed Postgres database
instead of the image's embedded Postgres.

## Setup

1. Copy `floo.app.toml` from this directory to the repository root.
2. Set the required environment variables as Floo secrets. `DATABASE_URL`
   is not in this list: Floo injects it (with `PGHOST`, `PGPORT`,
   `PGDATABASE`, `PGUSER`, and `PGPASSWORD`) from the managed Postgres
   declared in the config, with separate databases and credentials for
   dev and prod.

   ```bash
   floo env set PORT=17350 --app atomicmemory-core --env prod
   floo env set OPENAI_API_KEY=sk-... --app atomicmemory-core --env prod
   floo env set CORE_API_KEY="$(openssl rand -hex 32)" --app atomicmemory-core --env prod
   floo env set STORAGE_KEY_HMAC_SECRET="$(openssl rand -hex 32)" --app atomicmemory-core --env prod
   floo env set EMBEDDING_DIMENSIONS=1536 --app atomicmemory-core --env prod
   floo env set RAW_STORAGE_DEPLOYMENT_ENV=production --app atomicmemory-core --env prod
   ```

   Repeat with `--env dev` for the dev environment, using separate
   secrets and `RAW_STORAGE_DEPLOYMENT_ENV=local`.
3. Deploy. The first deploy provisions the managed Postgres and injects
   `DATABASE_URL`, so the container skips its embedded Postgres. Core runs
   its migrations on startup; the baseline migration enables the `vector`
   and `pgcrypto` extensions, which is why the config pins
   `engine = "neon"`, the Floo Postgres engine with pgvector support.

## Verify

```bash
curl "$APP_URL/v1/memories/health"
```

where `APP_URL` is the deployed app URL Floo reports. API clients then call
Core with `Authorization: Bearer $CORE_API_KEY`, as in the production Docker
example in [`../../README.md`](../../README.md).

See the [Floo Postgres docs](https://getfloo.com/docs/guides/postgres) for
database sizing, backups, and preview branches.
