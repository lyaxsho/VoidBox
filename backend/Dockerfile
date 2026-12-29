# Use official Node.js LTS image
FROM node:24-alpine

WORKDIR /app

# ffmpeg makes playable H.264 copies of HEVC phone videos (videoPreview.ts)
RUN apk add --no-cache ffmpeg

# Install all dependencies (including devDependencies for build)
COPY package.json package-lock.json ./
# Native modules such as bufferutil may need a local build on Alpine ARM64.
RUN apk add --no-cache --virtual .build-deps python3 make g++ \
    && npm ci \
    && apk del .build-deps

# Copy source and build
COPY . .
# On a server with little memory Node allows itself less than compiling takes (~480 MB). For this step only.
RUN NODE_OPTIONS=--max-old-space-size=768 npm run build

# Remove devDependencies after build
RUN npm prune --production

ENV NODE_ENV=production

EXPOSE 4000
CMD ["node", "dist/index.js"]
