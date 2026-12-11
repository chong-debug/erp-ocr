# Web client instructions

Read root `AGENTS.md` and its linked architecture, stack, conventions and development documentation.

- Use the existing React, Vite, TanStack Router/Query, Jotai, UnoCSS and Lingui stack.
- Call the API with `@jig-software/trest-client` and contracts from `@erp-ocr/contract`; do not duplicate paths,
  request types or response types. Shared document/value types belong to `@erp-ocr/schema`.
- Keep UI preferences in client state and API results in TanStack Query.
- Session handling lives in `src/lib/auth/client.ts`: the access token stays in memory (`tokenAtom`), is renewed from
  the HttpOnly refresh cookie and is sent as `Authorization: Bearer` by `authInterceptor`. Use `apiClient` or
  `coreServerClient` so requests carry it; do not store tokens in web storage.
- Preserve English and Traditional Chinese catalogs. When changing a screen, review it in both languages, both
  themes and a narrow viewport. Check healthy, degraded, loading and unreachable API states where applicable.
- The production web image serves static files; the site's reverse proxy routes API traffic separately.
- Follow root checks and run applicable frontend locale checks, tests and the production build.
