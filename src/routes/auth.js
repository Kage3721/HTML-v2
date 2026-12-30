const express = require('express');
const bcrypt = require('bcryptjs');
const User = require('../models/User');
const { requireDatabase, verifyCsrf, issueCsrfToken } = require('../middleware/security');

const router = express.Router();

function publicUser(user) {
  return {
    id: user._id.toString(),
    username: user.username,
    role: user.role || 'user',
    createdAt: user.createdAt,
  };
}

const USERNAME_PATTERN = /^[\p{L}\p{N}_.-]+$/u;

function validateCredentials({ username, password }) {
  const name = typeof username === 'string' ? username.trim() : '';
  if (name.length < 2 || name.length > 40) return '使用者名稱需要 2 到 40 個字元。';
  if (!USERNAME_PATTERN.test(name)) {
    return '使用者名稱只能用中文、英文、數字、底線、點或連字號，不要有空格。';
  }
  if (!password || password.length < 8) return '密碼至少需要 8 個字元。';
  return '';
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// 不分大小寫找帳號；舊帳號沒有 usernameLower 時用正則比對 username
async function findByUsername(username) {
  const name = username.trim();
  return User.findOne({
    $or: [
      { usernameLower: name.toLowerCase() },
      { username: new RegExp(`^${escapeRegExp(name)}$`, 'i') },
    ],
  });
}

// 舊資料庫的 email 唯一索引會擋住沒有 email 的新帳號，
// 第一次註冊/登入時同步索引（改 sparse、補 usernameLower 唯一索引），不刪任何資料。
let indexSyncPromise = null;
function ensureUserIndexes() {
  if (!indexSyncPromise) {
    indexSyncPromise = (async () => {
      // 只處理需要的索引調整：拿掉舊的 email 非 sparse 唯一索引，補上新索引
      await User.collection.dropIndex('email_1').catch(() => {});
      await User.collection.createIndex({ usernameLower: 1 }, { unique: true, sparse: true });
      await User.collection.createIndex({ email: 1 }, { unique: true, sparse: true });
    })().catch((error) => {
      console.error('使用者索引同步失敗（不影響既有帳號登入）：', error.message);
      indexSyncPromise = null;
    });
  }
  return indexSyncPromise;
}

// 登入/註冊後更換 Session ID，降低 Session Fixation 風險
function establishSession(req, user) {
  return new Promise((resolve, reject) => {
    req.session.regenerate((error) => {
      if (error) return reject(error);
      req.session.userId = user._id.toString();
      req.session.username = user.username;
      req.session.csrfToken = undefined;
      const csrfToken = issueCsrfToken(req);
      req.session.save((saveError) => (saveError ? reject(saveError) : resolve(csrfToken)));
    });
  });
}

router.post('/register', requireDatabase, verifyCsrf, async (req, res, next) => {
  try {
    const { username = '', password = '' } = req.body || {};
    const message = validateCredentials({ username, password });
    if (message) return res.status(400).json({ error: message });
    await ensureUserIndexes();
    if (await findByUsername(username)) {
      return res.status(409).json({ error: '這個使用者名稱已經有人用了，換一個試試。' });
    }
    const passwordHash = await bcrypt.hash(password, 12);
    // 資料庫裡第一個註冊的帳號自動成為管理員，之後註冊的都是一般使用者
    const isFirstUser = (await User.countDocuments()) === 0;
    const user = await User.create({
      username: username.trim(),
      passwordHash,
      role: isFirstUser ? 'admin' : 'user',
    });
    const csrfToken = await establishSession(req, user);
    return res.status(201).json({ user: publicUser(user), csrfToken });
  } catch (error) {
    if (error && error.code === 11000) {
      return res.status(409).json({ error: '這個使用者名稱已經有人用了，換一個試試。' });
    }
    return next(error);
  }
});

router.post('/login', requireDatabase, verifyCsrf, async (req, res, next) => {
  try {
    const { username = '', password = '' } = req.body || {};
    const message = validateCredentials({ username, password });
    if (message) return res.status(400).json({ error: message });
    await ensureUserIndexes();
    const user = await findByUsername(username);
    // 不區分帳號不存在或密碼錯誤，避免洩漏帳號是否存在
    if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
      return res.status(401).json({ error: '使用者名稱或密碼不正確。' });
    }
    // 舊帳號補上 usernameLower，之後查詢更快、唯一性也完整
    if (!user.usernameLower) {
      user.usernameLower = user.username.trim().toLowerCase();
      await user.save().catch(() => {});
    }
    // 舊資料庫若還沒有管理員，最早建立的帳號在登入時自動升為管理員
    if (user.role !== 'admin' && !(await User.exists({ role: 'admin' }))) {
      const earliest = await User.findOne().sort({ createdAt: 1, _id: 1 }).select('_id');
      if (earliest && earliest._id.equals(user._id)) {
        user.role = 'admin';
        await user.save();
      }
    }
    const csrfToken = await establishSession(req, user);
    return res.json({ user: publicUser(user), csrfToken });
  } catch (error) { return next(error); }
});

router.post('/logout', verifyCsrf, (req, res) => {
  req.session.destroy(() => {
    res.clearCookie('connect.sid');
    res.json({ message: '已登出。' });
  });
});

router.get('/me', async (req, res, next) => {
  try {
    if (!req.session.userId) return res.json({ user: null, csrfToken: issueCsrfToken(req) });
    let user = { id: req.session.userId, username: req.session.username, role: 'user' };
    if (require('mongoose').connection.readyState === 1) {
      const found = await User.findById(req.session.userId);
      if (found) user = publicUser(found);
    }
    return res.json({ user, csrfToken: issueCsrfToken(req) });
  } catch (error) { return next(error); }
});

module.exports = router;
