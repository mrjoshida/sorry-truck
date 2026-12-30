# Multi-stage production container for Google Cloud Run Always-Free Tier
FROM node:22-alpine AS builder
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@10.12.1 --activate
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json tsconfig.server.json tsconfig.tests.json ./
COPY packages ./packages
COPY apps ./apps
COPY scripts ./scripts
COPY server ./server
RUN pnpm install --frozen-lockfile && pnpm build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=8080
RUN corepack enable && corepack prepare pnpm@10.12.1 --activate
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/assets/package.json ./packages/assets/package.json
COPY packages/shared/package.json ./packages/shared/package.json
COPY apps/hub/package.json ./apps/hub/package.json
COPY apps/small-earth/package.json ./apps/small-earth/package.json
COPY apps/hog-rash/package.json ./apps/hog-rash/package.json
RUN pnpm install --prod --frozen-lockfile
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/dist-server ./dist-server
EXPOSE 8080
CMD ["node", "dist-server/index.js"]
