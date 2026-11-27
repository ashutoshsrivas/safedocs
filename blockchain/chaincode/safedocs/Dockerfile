# syntax=docker/dockerfile:1
# SafeDocs chaincode, run as an external service (Fabric "chaincode as a service").

FROM node:22-alpine AS build
WORKDIR /build
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json tsconfig.test.json ./
COPY src ./src
COPY test ./test
RUN npm test && npm run build

FROM node:22-alpine AS runtime
ENV NODE_ENV=production \
    CHAINCODE_SERVER_ADDRESS=0.0.0.0:9999
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --from=build /build/dist ./dist
RUN chown -R node:node /app
USER node
EXPOSE 9999
# CHAINCODE_ID (the package id returned by `peer lifecycle chaincode install`) is injected at runtime.
CMD ["sh", "-c", "exec node_modules/.bin/fabric-chaincode-node server --chaincode-address=\"$CHAINCODE_SERVER_ADDRESS\" --chaincode-id=\"$CHAINCODE_ID\""]
