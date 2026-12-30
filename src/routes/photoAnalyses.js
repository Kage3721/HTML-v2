const express = require('express');
const mongoose = require('mongoose');
const PhotoAnalysis = require('../models/PhotoAnalysis');
const { requireDatabase, verifyCsrf, requireAuth } = require('../middleware/security');

const router = express.Router();
// 圖片分析紀錄需要資料庫與登入（歷史清單只看自己的）
router.use(requireDatabase);
router.use(requireAuth);

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
const TIME_KEYS = ['dawn', 'morning', 'noon', 'afternoon', 'sunset', 'night'];
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_IMAGE_SIZE = 10 * 1024 * 1024;

function serialize(analysis, { withThumbnail = true } = {}) {
  return {
    id: analysis._id.toString(),
    imageName: analysis.imageName,
    imageType: analysis.imageType,
    imageSize: analysis.imageSize,
    imageWidth: analysis.imageWidth,
    imageHeight: analysis.imageHeight,
    thumbnail: withThumbnail ? analysis.thumbnail : '',
    previewThumbnail: withThumbnail ? (analysis.previewThumbnail || '') : '',
    palette: (analysis.palette || []).map((swatch) => ({
      hex: swatch.hex,
      ratio: swatch.ratio,
      byTime: swatch.byTime ? Object.fromEntries(swatch.byTime) : {},
    })),
    method: analysis.method,
    lastTimeIndex: analysis.lastTimeIndex,
    sourceTimeIndex: analysis.sourceTimeIndex ?? 2,
    sourceMethod: analysis.sourceMethod || 'image',
    sourceConfidence: analysis.sourceConfidence ?? 0,
    createdAt: analysis.createdAt,
    updatedAt: analysis.updatedAt,
  };
}

// 後端再次驗證前端送來的分析結果，不信任瀏覽器輸入
function validateAnalysis(body) {
  if (!body || typeof body !== 'object') return '分析資料格式不正確。';
  if (!String(body.imageName || '').trim()) return '缺少圖片名稱。';
  if (String(body.imageName).length > 200) return '圖片名稱太長。';
  if (!IMAGE_TYPES.includes(body.imageType)) return '只支援 JPG、PNG、WebP 圖片。';
  const size = Number(body.imageSize);
  if (!Number.isFinite(size) || size < 1 || size > MAX_IMAGE_SIZE) return '圖片大小需在 10 MB 以內。';
  const width = Number(body.imageWidth);
  const height = Number(body.imageHeight);
  if (!Number.isFinite(width) || width < 1 || width > 20000
    || !Number.isFinite(height) || height < 1 || height > 20000) return '圖片尺寸不正確。';
  for (const field of ['thumbnail', 'previewThumbnail']) {
    if (body[field] !== undefined && body[field] !== '') {
      if (typeof body[field] !== 'string' || body[field].length > 400000
        || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(body[field])) {
        return field === 'thumbnail' ? '縮圖格式不正確。' : '預覽圖格式不正確。';
      }
    }
  }
  if (!Array.isArray(body.palette) || body.palette.length < 1 || body.palette.length > 8) {
    return '色票數量需介於 1 到 8。';
  }
  for (const swatch of body.palette) {
    if (!swatch || !HEX_COLOR.test(swatch.hex || '')) return '色票顏色格式不正確。';
    const ratio = Number(swatch.ratio);
    if (!Number.isFinite(ratio) || ratio < 0 || ratio > 100) return '色票比例不正確。';
    if (swatch.byTime !== undefined) {
      if (!swatch.byTime || typeof swatch.byTime !== 'object' || Array.isArray(swatch.byTime)) {
        return '時間預覽色格式不正確。';
      }
      for (const [key, value] of Object.entries(swatch.byTime)) {
        if (!TIME_KEYS.includes(key) || !HEX_COLOR.test(value || '')) {
          return '時間預覽色格式不正確。';
        }
      }
    }
  }
  if (body.lastTimeIndex !== undefined) {
    const index = Number(body.lastTimeIndex);
    if (!Number.isInteger(index) || index < 0 || index > 5) return '時間位置不正確。';
  }
  if (body.sourceTimeIndex !== undefined) {
    const index = Number(body.sourceTimeIndex);
    if (!Number.isInteger(index) || index < 0 || index > 5) return '原圖時間不正確。';
  }
  if (body.sourceMethod !== undefined
    && !['exif', 'image', 'manual', 'sample'].includes(body.sourceMethod)) {
    return '原圖判斷方式不正確。';
  }
  if (body.sourceConfidence !== undefined) {
    const confidence = Number(body.sourceConfidence);
    if (!Number.isFinite(confidence) || confidence < 0 || confidence > 100) {
      return '信心程度不正確。';
    }
  }
  return '';
}

function analysisFields(body) {
  return {
    imageName: String(body.imageName).trim().slice(0, 200),
    imageType: body.imageType,
    imageSize: Number(body.imageSize),
    imageWidth: Number(body.imageWidth),
    imageHeight: Number(body.imageHeight),
    thumbnail: typeof body.thumbnail === 'string' ? body.thumbnail : '',
    previewThumbnail: typeof body.previewThumbnail === 'string' ? body.previewThumbnail : '',
    palette: body.palette.map((swatch) => ({
      hex: swatch.hex.toLowerCase(),
      ratio: Math.round(Number(swatch.ratio) * 10) / 10,
      byTime: Object.fromEntries(
        Object.entries(swatch.byTime || {}).map(([key, value]) => [key, value.toLowerCase()]),
      ),
    })),
    method: String(body.method || 'median-cut').slice(0, 40),
    lastTimeIndex: Number.isInteger(Number(body.lastTimeIndex)) ? Number(body.lastTimeIndex) : 2,
    sourceTimeIndex: Number.isInteger(Number(body.sourceTimeIndex)) ? Number(body.sourceTimeIndex) : 2,
    sourceMethod: ['exif', 'image', 'manual', 'sample'].includes(body.sourceMethod)
      ? body.sourceMethod : 'image',
    sourceConfidence: Number.isFinite(Number(body.sourceConfidence))
      ? Math.max(0, Math.min(100, Number(body.sourceConfidence))) : 0,
  };
}

async function findOwned(req, res) {
  if (!mongoose.isValidObjectId(req.params.id)) {
    res.status(404).json({ error: '找不到這筆分析紀錄。' });
    return null;
  }
  // 查詢同時限定 owner，確保使用者只能存取自己的分析
  const analysis = await PhotoAnalysis.findOne({ _id: req.params.id, owner: req.session.userId });
  if (!analysis) res.status(404).json({ error: '找不到這筆分析紀錄。' });
  return analysis;
}

// 歷史清單：最近 50 筆（不回縮圖本體以外的重資料，縮圖本來就小，直接附上方便顯示）
router.get('/', async (req, res, next) => {
  try {
    const analyses = await PhotoAnalysis.find({ owner: req.session.userId })
      .sort({ createdAt: -1 })
      .limit(50);
    res.json({ analyses: analyses.map((a) => serialize(a)) });
  } catch (error) { next(error); }
});

// 新增一筆分析（前端上傳圖片分析完自動呼叫）
router.post('/', verifyCsrf, async (req, res, next) => {
  try {
    const message = validateAnalysis(req.body);
    if (message) return res.status(400).json({ error: message });
    const analysis = await PhotoAnalysis.create({
      owner: req.session.userId,
      ...analysisFields(req.body),
    });
    return res.status(201).json({ analysis: serialize(analysis) });
  } catch (error) { return next(error); }
});

router.get('/:id', async (req, res, next) => {
  try {
    const analysis = await findOwned(req, res);
    if (analysis) res.json({ analysis: serialize(analysis) });
  } catch (error) { next(error); }
});

// 更新最後停留的時間滑桿位置與該時間的調色後預覽圖，重開時回到同一個時間與畫面
router.patch('/:id/time', verifyCsrf, async (req, res, next) => {
  try {
    const index = Number(req.body?.lastTimeIndex);
    if (!Number.isInteger(index) || index < 0 || index > 5) {
      return res.status(400).json({ error: '時間位置不正確。' });
    }
    const preview = req.body?.previewThumbnail;
    if (preview !== undefined && preview !== ''
      && (typeof preview !== 'string' || preview.length > 400000
        || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(preview))) {
      return res.status(400).json({ error: '預覽圖格式不正確。' });
    }
    const analysis = await findOwned(req, res);
    if (!analysis) return undefined;
    analysis.lastTimeIndex = index;
    if (req.body?.sourceTimeIndex !== undefined) {
      const sourceIndex = Number(req.body.sourceTimeIndex);
      if (!Number.isInteger(sourceIndex) || sourceIndex < 0 || sourceIndex > 5) {
        return res.status(400).json({ error: '原圖時間不正確。' });
      }
      analysis.sourceTimeIndex = sourceIndex;
    }
    if (['exif', 'image', 'manual', 'sample'].includes(req.body?.sourceMethod)) {
      analysis.sourceMethod = req.body.sourceMethod;
    }
    if (req.body?.sourceConfidence !== undefined
      && Number.isFinite(Number(req.body.sourceConfidence))) {
      analysis.sourceConfidence = Math.max(0, Math.min(100, Number(req.body.sourceConfidence)));
    }
    if (typeof preview === 'string' && preview) analysis.previewThumbnail = preview;
    await analysis.save();
    return res.json({ analysis: serialize(analysis) });
  } catch (error) { return next(error); }
});

router.delete('/:id', verifyCsrf, async (req, res, next) => {
  try {
    const analysis = await findOwned(req, res);
    if (!analysis) return undefined;
    await analysis.deleteOne();
    return res.json({ message: '作品已刪除。' });
  } catch (error) { return next(error); }
});

module.exports = router;
