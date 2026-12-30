# 光影調色實驗室 — Docker 映像
# 使用 Node.js LTS（22）Alpine 精簡版
FROM node:22-alpine

WORKDIR /app

ENV NODE_ENV=production \
    PORT=3000

# 先複製套件清單，讓 Docker 能快取 npm ci 這一層
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# 再複製應用程式原始碼（tests、node_modules、.env 等由 .dockerignore 排除）
COPY public ./public
COPY src ./src
COPY server.js ./server.js

# 以非 root 使用者執行，提升安全性
USER node

EXPOSE 3000

# 健康檢查：直接打自己的 /api/health，不依賴 curl
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "server.js"]
