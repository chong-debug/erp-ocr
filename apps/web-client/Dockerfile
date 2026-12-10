# syntax=docker/dockerfile:1
#
# Build context is the REPO ROOT (the app depends on workspace libs):
#   docker build -f apps/web-client/Dockerfile \
#     --secret id=jig_token,env=JIG_SOFTWARE_GITEA_DEPLOYMENT_TOKEN \
#     --build-arg APP_VERSION=v1.0.0 --build-arg GIT_COMMIT=$(git rev-parse --short=7 HEAD) .
#
# The static bundle served by nginx. The image never proxies `/api`: the site's shared nginx sends `/api` to
# core-server and everything else here.
#
# `@jig-software/*` comes from the private Gitea registry. The token is a BuildKit SECRET, never a build arg: build
# args are readable in `docker history` by anyone who pulls the image.

# Node 26 as the servers, and nginx's stable branch; both float.
ARG NODE_IMAGE=node:26-alpine
ARG NGINX_IMAGE=nginx:stable-alpine

FROM ${NODE_IMAGE} AS base
# Node 25+ no longer bundles Corepack; keep this pnpm pin aligned with root packageManager.
RUN npm install --global pnpm@12.16.1
WORKDIR /repo

# ---------------------------------------------------------------------------
# deps: manifests only, so this layer is reused until a dependency changes.
# ---------------------------------------------------------------------------
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY apps/web-client/package.json apps/web-client/
COPY libs/contract/package.json libs/contract/
COPY libs/schema/package.json libs/schema/
RUN --mount=type=secret,id=jig_token,env=JIG_SOFTWARE_GITEA_DEPLOYMENT_TOKEN \
  --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
  printf '%s\n' '//gitea.jig.com.hk/api/packages/jig-software/npm/:_authToken=${JIG_SOFTWARE_GITEA_DEPLOYMENT_TOKEN}' > /root/.npmrc \
  && pnpm install --frozen-lockfile \
  && rm /root/.npmrc

# ---------------------------------------------------------------------------
# build: type-check and bundle, then stamp `/healthz` (a static site cannot stamp itself at run time).
# ---------------------------------------------------------------------------
FROM deps AS build
COPY tsconfig.base.json ./
COPY libs/contract/ libs/contract/
COPY libs/schema/ libs/schema/
COPY apps/web-client/ apps/web-client/
RUN pnpm --filter @erp-ocr/web-client build
ARG APP_VERSION=dev
ARG GIT_COMMIT=unknown
RUN printf '{"status":"ok","version":"%s","commit":"%s","builtAt":"%s"}\n' \
  "$APP_VERSION" "$GIT_COMMIT" "$(date -u +%FT%TZ)" > apps/web-client/dist/healthz

# ---------------------------------------------------------------------------
# runtime
# ---------------------------------------------------------------------------
FROM ${NGINX_IMAGE} AS runtime
COPY apps/web-client/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /repo/apps/web-client/dist /usr/share/nginx/html

# Last, so a new commit does not invalidate the layers above. Kept as ENV for scripts/release-image.sh's stamp check.
ARG APP_VERSION=dev
ARG GIT_COMMIT=unknown
ENV APP_VERSION=${APP_VERSION} \
  GIT_COMMIT=${GIT_COMMIT}

EXPOSE 80
