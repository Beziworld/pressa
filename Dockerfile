FROM node:26-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:26-slim
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4321 DATA_DIR=/data
COPY --from=build --chown=node:node /app /app
RUN mkdir /data /plugins /plugin-host && chown node:node /data /plugins
USER node
VOLUME /data
EXPOSE 4321
CMD ["node", "./dist/server/entry.mjs"]
