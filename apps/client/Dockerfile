FROM node:alpine

WORKDIR /usr/src/app

# Copy moqtail-ts local dependency first (to ../../moqtail-ts relative to client)
COPY moqtail-ts ../../moqtail-ts
RUN cd ../../moqtail-ts && npm install && npm run build

# Copy package files and install dependencies
COPY apps/client/package*.json ./
RUN npm install --prefer-offline --no-audit --progress=false

# Copy source code and build
COPY apps/client/. .
RUN npm run build

EXPOSE 4173

# Start the application in preview mode, accessible from any host
CMD ["npm", "run", "preview", "--", "--host", "0.0.0.0"]