const crypto = require('crypto');
const mongoose = require('mongoose');

// 資料庫未連線時明確回傳 503，不使用假資料或瀏覽器儲存模擬資料庫
function requireDatabase(req, res, next) {
  if (mongoose.connection.readyState !== 1) {
    return res.status(503).json({ error: '資料庫尚未連線，請先啟動 MongoDB 並檢查 .env 的 MONGODB_URI。' });
  }
  return next();
}

function issueCsrfToken(req) {
  if (!req.session.csrfToken) req.session.csrfToken = crypto.randomBytes(32).toString('hex');
  return req.session.csrfToken;
}

// 所有會改變資料的 API 都必須帶 x-csrf-token，且需與 Session 內權杖相同
function verifyCsrf(req, res, next) {
  const sent = req.get('x-csrf-token') || '';
  const expected = req.session.csrfToken || '';
  const a = Buffer.from(sent);
  const b = Buffer.from(expected);
  if (!expected || a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(403).json({ error: 'CSRF 權杖無效，請重新整理頁面後再試。' });
  }
  return next();
}

function requireAuth(req, res, next) {
  if (!req.session.userId) return res.status(401).json({ error: '請先登入後再使用這個功能。' });
  return next();
}

// 管理員專用：每次都查資料庫確認 role，避免舊 Session 權限過期未更新
async function requireAdmin(req, res, next) {
  try {
    if (!req.session.userId) return res.status(401).json({ error: '請先登入後再使用這個功能。' });
    const User = require('../models/User');
    const user = await User.findById(req.session.userId).select('role');
    if (!user || user.role !== 'admin') {
      return res.status(403).json({ error: '只有管理員可以存取這個功能。' });
    }
    req.adminUser = user;
    return next();
  } catch (error) { return next(error); }
}

module.exports = { requireDatabase, issueCsrfToken, verifyCsrf, requireAuth, requireAdmin };
