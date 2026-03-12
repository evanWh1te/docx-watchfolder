FROM node:20-alpine

WORKDIR /app

# Copy package files and install production deps only
COPY package.json package-lock.json* ./
RUN npm ci --omit=dev && npm cache clean --force

# Copy application source
COPY src/ ./src/

ENV NODE_ENV=production

CMD ["node", "src/index.js"]
