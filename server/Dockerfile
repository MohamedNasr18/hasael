FROM node:24-bookworm-slim AS base
WORKDIR /app
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates openssl \
    && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./

FROM base AS dependencies
RUN --mount=type=cache,target=/root/.npm npm ci --include=dev --no-audit --no-fund
COPY prisma7.config.ts ./
COPY prisma/schema.prisma ./prisma/

FROM dependencies AS migration
COPY prisma/migrations ./prisma/migrations
USER node
# Deployment requires an explicit command override: npm run migrate:deploy
CMD ["./node_modules/.bin/prisma", "--help"]

FROM dependencies AS build
COPY nest-cli.json tsconfig.json tsconfig.build.json ./
COPY src ./src
# Let Prisma detect NodeNext from tsconfig and generate into the final source tree.
RUN npm run prisma:generate
RUN npm run build

FROM base AS runtime
ENV NODE_ENV=production \
    PORT=3000 \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
# Install Linux native modules and optional platform packages from the lockfile.
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev --include=optional --no-audit --no-fund
# Receipt rendering checks the full executable before launching headless Chromium.
RUN ./node_modules/.bin/playwright-core install --with-deps chromium \
    && apt-get install -y --no-install-recommends fonts-noto-core fonts-liberation \
    && rm -rf /var/lib/apt/lists/*

# Nest emits the generated client, both asset directories and the staging CLI.
COPY --from=build /app/dist ./dist
# The staging CLI compares these files with the database migration history.
COPY prisma/migrations ./prisma/migrations
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=6s --start-period=30s --retries=3 \
    CMD ["node", "-e", "fetch('http://127.0.0.1:3000/health/ready', {signal: AbortSignal.timeout(5000)}).then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]
CMD ["node", "dist/main"]
