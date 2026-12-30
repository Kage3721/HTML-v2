const path = require('path');
const express = require('express');
const session = require('express-session');
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');
const mongoose = require('mongoose');
const authRoutes = require('./routes/auth');
const photoAnalysisRoutes = require('./routes/photoAnalyses');
const adminRoutes = require('./routes/admin');
const statsRoutes = require('./routes/stats');
const { issueCsrfToken } = require('./middleware/security');

function createApp() {
  const app = express();
  app.disable('x-powered-by');

  // Render 等雲端平台在反向代理後面跑：信任一層代理，
  // Express 才能正確判斷 HTTPS（production 的 secure Session Cookie 才會送出）、
  // Rate Limit 也才能拿到真實使用者 IP。本機攜帶版沒有代理，不啟用。
  if (process.env.NODE_ENV === 'production' || process.env.RENDER) {
    app.set('trust proxy', 1);
  }

  // Helmet 設定安全標頭；CSP 只允許本站資源及指定的資料格式
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        connectSrc: ["'self'"],
        fontSrc: ["'self'", 'data:'],
        objectSrc: ["'none'"],
        workerSrc: ["'self'"],
        manifestSrc: ["'self'"],
        baseUri: ["'self'"],
        frameAncestors: ["'none'"],
      },
    },
  }));

  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: false, limit: '100kb' }));

  app.use(session({
    secret: process.env.SESSION_SECRET || 'development-only-change-me-in-env',
    resave: false,
    saveUninitialized: true,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      maxAge: 1000 * 60 * 60 * 8,
    },
  }));

  const apiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 300,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: '請求太頻繁，請稍後再試。' },
  });
  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: '登入或註冊嘗試太頻繁，請 15 分鐘後再試。' },
  });

  app.use('/api', apiLimiter);
  app.get('/api/health', (req, res) => {
    const connected = mongoose.connection.readyState === 1;
    res.json({
      status: 'ok',
      database: connected ? 'connected' : 'disconnected',
      message: connected ? '伺服器與資料庫正常。' : '伺服器正常，但 MongoDB 尚未連線。',
    });
  });
  app.get('/api/csrf-token', (req, res) => res.json({ csrfToken: issueCsrfToken(req) }));
  app.use('/api/auth', authLimiter, authRoutes);
  app.use('/api/stats', statsRoutes);
  app.use('/api/photo-analyses', photoAnalysisRoutes);
  app.use('/api/admin', adminRoutes);

  // PWA 圖示：public/icons/ 有 PNG 檔時由靜態服務提供；
  // 若檔案不存在（例如只透過文字快照同步的倉庫），改由內嵌 base64 提供相同圖示。
  const { ICON_192_PNG_BASE64, ICON_512_PNG_BASE64 } = require('./iconData');
  const serveIcon = (base64) => (req, res) => {
    res.type('image/png').set('Cache-Control', 'public, max-age=86400')
      .send(Buffer.from(base64, 'base64'));
  };
  app.get('/icons/icon-192.png', serveIcon(ICON_192_PNG_BASE64));
  app.get('/icons/icon-512.png', serveIcon(ICON_512_PNG_BASE64));

  app.use(express.static(path.join(__dirname, '..', 'public'), {
    index: 'index.html',
    maxAge: '1h',
    setHeaders(res, filePath) {
      // .webmanifest 需正確 MIME；HTML/JS/CSS/manifest/sw 一律 no-cache 重新驗證，
      // 避免瀏覽器或舊 Service Worker 混到不同版本的外殼檔案（新 HTML 配舊 JS 會讓功能失效）
      if (filePath.endsWith('.webmanifest')) res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
      if (/\.(html|js|css|webmanifest)$/.test(filePath)) res.setHeader('Cache-Control', 'no-cache');
    },
  }));

  app.use('/api', (req, res) => res.status(404).json({ error: '找不到這個 API。' }));

  // 統一錯誤處理，避免把內部錯誤細節直接顯示給使用者
  app.use((error, req, res, next) => {
    console.error(error);
    if (res.headersSent) return next(error);
    if (error.name === 'ValidationError') {
      return res.status(400).json({ error: '資料格式不正確，請檢查輸入內容。' });
    }
    return res.status(500).json({ error: '伺服器發生錯誤，請稍後再試。' });
  });

  return app;
}

module.exports = { createApp };
