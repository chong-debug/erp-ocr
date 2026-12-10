# syntax=docker/dockerfile:1
#
# Build context is the REPO ROOT (the app depends on workspace libs):
#   docker build -f apps/migrator/Dockerfile \
#     --secret id=jig_token,env=JIG_SOFTWARE_GITEA_DEPLOYMENT_TOKEN \
#     --build-arg APP_VERSION=v1.0.0 --build-arg GIT_COMMIT=$(git rev-parse --short=7 HEAD) .
#
# `@jig-software/*` comes from the private Gitea registry. The token is a BuildKit SECRET, never a build arg: build
# args are readable in `docker history` by anyone who pulls the image.

# Node 26 (active LTS): patch releases and Alpine float.
ARG NODE_IMAGE=node:26-alpine

FROM ${NODE_IMAGE} AS base
# Node 25+ no longer bundles Corepack; keep this pnpm pin aligned with root packageManager.
RUN npm install --global pnpm@12.16.1
WORKDIR /repo

# ---------------------------------------------------------------------------
# deps: manifests only, so this layer is reused until a dependency changes.
# Every workspace manifest is copied, or the frozen lockfile does not match: add new apps/libs here.
# ---------------------------------------------------------------------------
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY apps/migrator/package.json apps/migrator/
COPY libs/db/package.json libs/db/
COPY libs/migrate/package.json libs/migrate/
COPY libs/schema/package.json libs/schema/
RUN --mount=type=secret,id=jig_token,env=JIG_SOFTWARE_GITEA_DEPLOYMENT_TOKEN \
  --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
  printf '%s\n' '//gitea.jig.com.hk/api/packages/jig-software/npm/:_authToken=${JIG_SOFTWARE_GITEA_DEPLOYMENT_TOKEN}' > /root/.npmrc \
  && pnpm install --frozen-lockfile \
  && rm /root/.npmrc

# ---------------------------------------------------------------------------
# build: bundle the app (workspace libs are inlined), then isolate production
# dependencies for the runtime stage.
# ---------------------------------------------------------------------------
FROM deps AS build
COPY tsconfig.base.json ./
COPY libs/ libs/
COPY apps/migrator/ apps/migrator/
RUN pnpm --filter @erp-ocr/migrator build
RUN --mount=type=secret,id=jig_token,env=JIG_SOFTWARE_GITEA_DEPLOYMENT_TOKEN \
  --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
  printf '%s\n' '//gitea.jig.com.hk/api/packages/jig-software/npm/:_authToken=${JIG_SOFTWARE_GITEA_DEPLOYMENT_TOKEN}' > /root/.npmrc \
  && \
  pnpm --filter @erp-ocr/migrator deploy --prod --legacy /out \
  && cp -r apps/migrator/dist /out/dist \
  && rm /root/.npmrc

# ---------------------------------------------------------------------------
# runtime
# ---------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS runtime
WORKDIR /app

COPY --from=build --chown=node:node /out/node_modules ./node_modules
COPY --from=build --chown=node:node /out/package.json ./package.json
COPY --from=build --chown=node:node /out/dist ./dist
# The config lives here; mount a config.json into it (read-only is enough: the migrator writes nothing but output).
RUN mkdir -p volumes && chown node:node volumes

# Last, so a new commit does not invalidate the install and build layers above. APP_VERSION is recorded with each
# migration it runs.
ARG APP_VERSION=dev
ARG GIT_COMMIT=unknown
ENV NODE_ENV=production \
  APP_VERSION=${APP_VERSION} \
  GIT_COMMIT=${GIT_COMMIT}

USER node
# A one-shot command, not a server: `start` by default (what compose runs before the servers); `docker compose run
# --rm migrator status|run [--dry-run]` gives another. `node` directly so it is PID 1 and receives SIGTERM.
ENTRYPOINT ["node", "dist/index.mjs"]
CMD ["start"]
