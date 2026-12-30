const express = require('express');
const mongoose = require('mongoose');
const User = require('../models/User');
const PhotoAnalysis = require('../models/PhotoAnalysis');
const { requireDatabase, verifyCsrf, requireAdmin } = require('../middleware/security');

const router = express.Router();
// 管理員 API：需要資料庫 + 管理員身分，一般使用者一律 403。
// 密碼只存 bcrypt 雜湊，管理員也看不到任何人的原密碼（安全設計）。
router.use(requireDatabase);
router.use(requireAdmin);

// 所有帳號清單（含作品數），不回傳 passwordHash
router.get('/users', async (req, res, next) => {
  try {
    const users = await User.find().sort({ createdAt: 1 }).select('-passwordHash');
    const counts = await PhotoAnalysis.aggregate([
      { $group: { _id: '$owner', count: { $sum: 1 } } },
    ]);
    const countByOwner = new Map(counts.map((c) => [c._id.toString(), c.count]));
    res.json({
      users: users.map((user) => ({
        id: user._id.toString(),
        username: user.username,
        role: user.role || 'user',
        createdAt: user.createdAt,
        worksCount: countByOwner.get(user._id.toString()) || 0,
      })),
    });
  } catch (error) { next(error); }
});

// 刪除帳號（連同其所有作品）。不能刪除自己，也不能刪到沒有管理員。
router.delete('/users/:id', verifyCsrf, async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(404).json({ error: '找不到這個帳號。' });
    }
    if (req.params.id === req.session.userId) {
      return res.status(400).json({ error: '不能刪除自己目前登入的管理員帳號。' });
    }
    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ error: '找不到這個帳號。' });
    if (user.role === 'admin' && (await User.countDocuments({ role: 'admin' })) <= 1) {
      return res.status(400).json({ error: '這是最後一個管理員帳號，不能刪除。' });
    }
    const deletedWorks = await PhotoAnalysis.deleteMany({ owner: user._id });
    await user.deleteOne();
    return res.json({
      message: `已刪除帳號 ${user.username} 與其 ${deletedWorks.deletedCount} 件作品。`,
    });
  } catch (error) { return next(error); }
});

// 所有作品清單（含擁有者），供管理員檢視與刪除
router.get('/works', async (req, res, next) => {
  try {
    const works = await PhotoAnalysis.find()
      .sort({ createdAt: -1 })
      .limit(100)
      .populate('owner', 'username');
    res.json({
      works: works.map((work) => ({
        id: work._id.toString(),
        imageName: work.imageName,
        thumbnail: work.thumbnail || '',
        previewThumbnail: work.previewThumbnail || '',
        palette: (work.palette || []).map((swatch) => ({
          hex: swatch.hex,
          ratio: swatch.ratio,
        })),
        lastTimeIndex: work.lastTimeIndex,
        sourceTimeIndex: work.sourceTimeIndex ?? 2,
        sourceMethod: work.sourceMethod || 'image',
        createdAt: work.createdAt,
        owner: work.owner
          ? { id: work.owner._id.toString(), username: work.owner.username }
          : null,
      })),
    });
  } catch (error) { next(error); }
});

router.delete('/works/:id', verifyCsrf, async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(404).json({ error: '找不到這件作品。' });
    }
    const work = await PhotoAnalysis.findById(req.params.id);
    if (!work) return res.status(404).json({ error: '找不到這件作品。' });
    await work.deleteOne();
    return res.json({ message: '作品已刪除。' });
  } catch (error) { return next(error); }
});

module.exports = router;
