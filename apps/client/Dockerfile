FROM node:22-alpine AS moqtail-builder

RUN apk --no-cache add git

WORKDIR /moqtail

RUN git init . && \
    git remote add origin https://github.com/moqtail/moqtail.git && \
    git fetch --depth 1 origin 76f60929073a16ae737215548803e59aa2c9fdd7 && \
    git checkout 76f60929073a16ae737215548803e59aa2c9fdd7

WORKDIR /moqtail/libs/moqtail-ts
RUN npm install --no-audit --progress=false --ignore-scripts && \
    npx tsup

FROM node:22-alpine AS builder

WORKDIR /usr/src/moqtail-ts

COPY --from=moqtail-builder /moqtail/libs/moqtail-ts/package.json ./
COPY --from=moqtail-builder /moqtail/libs/moqtail-ts/dist ./dist

RUN npm install --no-audit --progress=false --omit=dev

WORKDIR /app

COPY package*.json ./

RUN sed -i 's|"moqtail-ts": "[^"]*"|"moqtail-ts": "file:/usr/src/moqtail-ts"|' package.json

RUN npm install --no-audit --progress=false

COPY . .

ARG VITE_GIT_COMMIT
ENV VITE_GIT_COMMIT=$VITE_GIT_COMMIT
RUN npx vite build

FROM nginx:alpine

COPY --from=builder /app/dist /usr/share/nginx/html

# Custom nginx config for SPA routing
RUN echo 'server { \
    listen 4173; \
    root /usr/share/nginx/html; \
    index index.html; \
    location / { \
        try_files $uri $uri/ /index.html; \
    } \
    location ~* \.(js|css|png|jpg|jpeg|gif|ico|svg|woff|woff2)$ { \
        expires 1y; \
        add_header Cache-Control "public, immutable"; \
    } \
}' > /etc/nginx/conf.d/default.conf

EXPOSE 4173

CMD ["nginx", "-g", "daemon off;"]
