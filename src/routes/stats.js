const express = require('express');
const mongoose = require('mongoose');
const User = require('../models/User');
const PhotoAnalysis = require('../models/PhotoAnalysis');

const router = express.Router();

// 公開唯讀統計（老師回饋：資料庫與頁面結合要看得見）：
// 只回連接狀態與總數，不回任何帳號名稱、作品內容或個人資料，
// 未登入也能看到資料庫正在運作；作品本身仍只有擁有者看得到。
router.get('/', async (req, res, next) => {
  try {
    if (mongoose.connection.readyState !== 1) {
      return res.json({ database: 'disconnected', userCount: null, workCount: null });
    }
    const [userCount, workCount] = await Promise.all([
      User.countDocuments(),
      PhotoAnalysis.countDocuments(),
    ]);
    return res.json({ database: 'connected', userCount, workCount });
  } catch (error) {
    return next(error);
  }
});

module.exports = router;
