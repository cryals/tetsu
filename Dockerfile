FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY index.html *.tsx *.ts tsconfig.json *.css ./
COPY kit ./kit
COPY public ./public
COPY docs/assets ./docs/assets

RUN npm run build && npm prune --omit=dev

FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 DATA_DIR=/app/data
RUN mkdir data && chown node:node data
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json *.ts LICENSE ./
COPY docs/assets ./docs/assets
COPY kit/LICENSE ./kit/LICENSE
USER node
EXPOSE 3000
CMD ["node","server.ts"]
