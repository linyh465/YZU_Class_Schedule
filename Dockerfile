FROM node:22-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-fund
COPY --chown=node:node cloud ./cloud
COPY --chown=node:node shared ./shared
COPY --chown=node:node scripts ./scripts
COPY --chown=node:node public/data ./public/data
USER node
CMD ["node", "cloud/serveCatalog.js"]
