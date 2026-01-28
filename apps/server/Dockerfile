FROM node:22-alpine AS builder

WORKDIR /app

COPY package*.json ./
RUN npm install --no-audit --progress=false

COPY . .
RUN npm run build

FROM node:22-alpine

WORKDIR /app

COPY package*.json ./
RUN npm install --no-audit --progress=false --omit=dev

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/src/appsettings.json ./dist/

EXPOSE 8080

USER node

CMD ["node", "dist/server.js"]
