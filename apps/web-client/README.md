# Web client

The web client is a small React application built with Vite, TanStack, Jotai, UnoCSS and Lingui. It displays the API's
typed liveness and readiness responses and the contract pages (`/contracts`), which require signing in at `/login`.
Each contract has pages for its location overview, contractual locations, FS251 certificates, tender upload and FS251
upload; the old `/ocr` address redirects there. FS251 extraction runs in core-server.
It has no separate API response model.

From the repository root, install dependencies with `pnpm install`. Start the API server separately, then run:

```sh
cp apps/web-client/.env.example apps/web-client/.env
pnpm --filter @erp-ocr/web-client dev
```

Vite listens on `127.0.0.1:5180`, sends `/api/v1/auth/me` and other `/api` calls to `API_TARGET`, and sends
other `/api/v1/auth` calls to `AUTH_TARGET`. These default to `http://127.0.0.1:3100` and
`http://127.0.0.1:3101`. Set either target to its service origin without `/api/v1`; set `VITE_PORT` to change
Vite's listen port. Restart Vite after changing environment files. Local `.env` files are ignored. The browser calls
`/api/v1` on its own origin. Production routing is provided by the deployment site, not this static client.

The main screen polls liveness every 30 seconds and readiness every 10 seconds through `@jig-software/trest-client`
and `@erp-ocr/contract`. Readiness treats the API's typed HTTP 503 response as a degraded dependency state. TanStack
Query owns these server responses; Jotai persists only theme and language preferences.

English and Traditional Chinese messages use Lingui source macros and PO catalogs. Update catalogs with
`pnpm --filter @erp-ocr/web-client extract:locales`; check them with the package's `typecheck` command. The UI has
persisted theme and language controls for light/dark themes and English/Traditional Chinese. See the
[translation workflow](docs/translations.md) and [API error presentation](docs/errors.md).

Run `pnpm --filter @erp-ocr/web-client typecheck`, `pnpm --filter @erp-ocr/web-client test` and
`pnpm --filter @erp-ocr/web-client build`. Repository-wide checks are listed in [Development](../../docs/development/development.md).
