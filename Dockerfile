# Build the API and the UI, ship neither toolchain.
FROM node:20-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json vite.config.ts index.html ./
COPY src ./src
COPY ui ./ui
COPY scripts/copy-migrations.js ./scripts/copy-migrations.js
RUN npm run build && npm run build:ui

FROM node:20-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
# The API serves the built UI, so production is one process on one port rather
# than a static host plus a CORS policy between them.
COPY --from=build /app/public ./public

USER node
EXPOSE 3000

# No shell wrapper, so the process is PID 1 and gets SIGTERM directly.
CMD ["node", "dist/index.js"]
