# novice-web/Dockerfile — local-compose production image (Vercel is the
# primary web target; this image exists so `docker compose up` is playable).
# NEXT_PUBLIC_* values are BUILD-TIME inlined by Next.js — passed as build args.
FROM node:22-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
ARG NEXT_PUBLIC_ROOMS_URL
ARG NEXT_PUBLIC_TURF_ZONE_ID=00000000-0000-4000-8000-000000000001
ARG NEXT_PUBLIC_BRYANT_TURF_ZONE_ID=00000000-0000-4000-8000-000000000002
ENV NEXT_PUBLIC_ROOMS_URL=$NEXT_PUBLIC_ROOMS_URL \
    NEXT_PUBLIC_TURF_ZONE_ID=$NEXT_PUBLIC_TURF_ZONE_ID \
    NEXT_PUBLIC_BRYANT_TURF_ZONE_ID=$NEXT_PUBLIC_BRYANT_TURF_ZONE_ID
RUN npm run build
# runtime env (server-side BFF): FASTAPI_URL, INTERNAL_SECRET, TURF_ZONE_ID
EXPOSE 3000
CMD ["npm", "run", "start"]
