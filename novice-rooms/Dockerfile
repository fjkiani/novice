# novice-rooms/Dockerfile — Colyseus authoritative rooms worker.
FROM node:22-slim

WORKDIR /app
COPY package.json ./
# tsx is a devDependency (start script runs it) — dev deps are required at runtime
RUN npm install

COPY src/ ./src/
COPY tsconfig.json ./

ENV PORT=2567
EXPOSE 2567
CMD ["npx", "tsx", "src/index.ts"]
