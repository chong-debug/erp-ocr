# Tech stack

Dependency declarations live in package manifests; shared versions live in the narrow default pnpm catalog.
The [dependency version table](../../dependency-versions.json) records supported majors. Initialization chooses concrete
versions within those majors. Do not add or swap libraries, or change supported majors, without the user's agreement.

| Area                      | Stack                                                                    |
| ------------------------- | ------------------------------------------------------------------------ |
| Workspace                 | pnpm, `apps/*`, `libs/*`                                                 |
| Language                  | TypeScript, strict checks                                                |
| Runtime                   | Node.js                                                                  |
| API                       | Koa, `@jig-software/koa-di`, trest contracts and server adapter          |
| Application plumbing      | `mini-di`, `config-di`, `logger-di`, `logger-winston`, `lifecycle`       |
| Scheduled/background jobs | Agenda with MongoDB backend                                              |
| JWT tokens                | `jose`                                                                   |
| Schemas                   | Zod, BSON, `@jig-software/zod-bson`                                      |
| Database                  | MongoDB driver, `@jig-software/mongo-di` and `mongo-orm`                 |
| Backend emission          | esbuild and SWC with legacy decorator metadata                           |
| Web                       | React, Vite, TanStack Router and Query, Jotai                            |
| Styling/translations      | UnoCSS, Lingui with extracted PO catalogs                                |
| Notifications             | Sonner for global toast notifications                                    |
| PDF text extraction       | `pdfjs-dist` (legacy Node build) in the core worker                      |
| Page images and local OCR | `@napi-rs/canvas` (pdf.js rendering), `sharp`, `tesseract.js`            |
| FS251 vision extraction   | AI SDK (`ai`) with `@openrouter/ai-sdk-provider`                         |
| Quality                   | ShellCheck, oxfmt, type-aware oxlint, Vitest, Node's tooling test runner |
| Docker formatting         | dockerfile-utils                                                         |
| Commits                   | commitizen and cz-emoji                                                  |
| Deployment target         | Docker, Compose, Gitea Actions                                           |

The catalog covers shared compiler/build/test tooling, Node/Koa types, Zod, BSON and MongoDB. Consumers keep explicit
`catalog:` dependencies. Shared tool selectors constrain only their major before initialization; the initializer
replaces catalog selectors with exact compatible versions in each derived project.
Keep peer compatibility ranges explicit and other runtime dependencies in consuming manifests.

Every package invoking TypeScript declares `typescript: catalog:`. Initialization materializes concrete versions
and generates a tested lockfile. Existing extraction resolutions remain the baseline until that step; updating the
major-version table alone must not silently upgrade an existing project's dependencies. See [dependency policy](dependencies.md).

TypeScript checks types and emits backend declarations. SWC must emit the legacy decorator metadata required by
DI, with one shared SWC configuration for production builds, development and tests. Plain esbuild emission cannot
substitute for this. Frontend browser and tooling configurations both explicitly enable strict checks.

Deployment uses `node:26-alpine`, CI's `node:26-bookworm`, `mongo:7` and `nginx:stable-alpine`.
These are agreed image tags, not new dependency choices. See [Development](development.md) for the checks currently
available.
