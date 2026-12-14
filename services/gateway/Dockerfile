# --- WasteWise gateway (API + orchestration) ---
FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig*.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
# Scan images (STORAGE_DRIVER=local). Mount a volume here so they survive restarts.
ENV UPLOAD_DIR=/data/uploads
RUN mkdir -p /data/uploads && chown -R node:node /data
USER node
EXPOSE 4000
HEALTHCHECK --interval=20s --timeout=5s --retries=5 CMD wget -qO- http://localhost:4000/health || exit 1
CMD ["node", "dist/index.js"]
