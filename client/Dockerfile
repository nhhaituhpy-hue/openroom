# mediasoup prebuilt worker binaries are glibc-linked — use a Debian base for
# the build stage (npm install there downloads the worker for the client too,
# though the client itself is pure JS). Runtime is plain nginx (alpine is fine).
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm install
COPY . .
RUN npm run build

FROM nginx:alpine
COPY --from=build /app/dist /usr/share/nginx/html
# Optional live captions: populate client/public/asr via scripts/fetch-tinyasr-assets.mjs
# before building, or mount the fetched folder read-only at /usr/share/nginx/html/asr.
# Vite copies public files with the checkout mode, including a private umask
# (077 leaves them 0600 and the non-root nginx worker answers 403). Make every
# built file readable whatever the builder's umask.
RUN chmod -R a+rX /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80