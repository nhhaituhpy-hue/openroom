# mediasoup prebuilt worker binaries are glibc-linked — use a Debian base,
# NOT alpine (musl libc is incompatible).
# The Linux x64 kernel-7 prebuild needs GLIBC 2.38 and CXXABI 1.3.15.
FROM node:22-trixie-slim@sha256:45721e27b64d8e502e2f73c1662ecc4ec1e21da6c750402cbff7b508b4e42298

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg \
    && rm -rf /var/lib/apt/lists/* \
    && /usr/bin/prlimit --as=1073741824 -- ffmpeg -version >/dev/null

COPY package*.json ./
RUN npm ci

COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev
# Exercise the installed native binary, not just the JS wrapper.
RUN node -e "require('mediasoup').createWorker().then(w => w.close())"

ENV NODE_ENV=production
EXPOSE 3000

CMD ["node", "dist/index.js"]