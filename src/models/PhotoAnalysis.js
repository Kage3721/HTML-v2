const mongoose = require('mongoose');

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

// 一張色票：顏色、佔比（0~100）、以及它在各時間光線下的預覽色
const swatchSchema = new mongoose.Schema({
  hex: { type: String, required: true, match: HEX_COLOR },
  ratio: { type: Number, required: true, min: 0, max: 100 },
  // key 是時間代號（dawn/morning/noon/afternoon/sunset/night），value 是該光線下的色碼
  byTime: {
    type: Map,
    of: { type: String, match: HEX_COLOR },
    default: {},
  },
}, { _id: false });

// 圖片色票分析：上傳圖片後自動分析出的主要顏色與時間光線預覽，存入資料庫供歷史重開
const photoAnalysisSchema = new mongoose.Schema({
  owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  // 圖片資訊（不存原圖本體，只存分析結果與縮圖，控制資料庫體積）
  imageName: { type: String, required: true, trim: true, maxlength: 200 },
  imageType: { type: String, required: true, enum: ['image/jpeg', 'image/png', 'image/webp'] },
  imageSize: { type: Number, required: true, min: 1, max: 10 * 1024 * 1024 },
  imageWidth: { type: Number, required: true, min: 1, max: 20000 },
  imageHeight: { type: Number, required: true, min: 1, max: 20000 },
  // 縮圖 data URL（前端壓到最長邊 480px 的 JPEG），歷史清單與重開時顯示原圖對照用
  thumbnail: {
    type: String,
    default: '',
    maxlength: 400000,
    validate: [
      (v) => v === '' || /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(v),
      '縮圖格式不正確',
    ],
  },
  // 調色後預覽圖縮圖 data URL（前端由預覽 canvas 壓到最長邊 480px 的 JPEG），
  // 保存使用者在所選時間光線下「弄出來的圖片」，歷史卡片與重開時顯示
  previewThumbnail: {
    type: String,
    default: '',
    maxlength: 400000,
    validate: [
      (v) => v === '' || /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(v),
      '預覽圖格式不正確',
    ],
  },
  // 原始色票（5~8 色）與分析方法代號
  palette: {
    type: [swatchSchema],
    required: true,
    validate: [(v) => v.length >= 1 && v.length <= 8, '色票數量需介於 1 到 8'],
  },
  method: { type: String, default: 'median-cut', maxlength: 40 },
  // 使用者最後停留的時間滑桿位置（0~5），重開時回到同一個時間
  lastTimeIndex: { type: Number, default: 2, min: 0, max: 5 },
  // 第二版：原圖光線時間（0~5，推估或手動）、判斷方式與信心程度；舊作品無此欄位時預設中午
  sourceTimeIndex: { type: Number, default: 2, min: 0, max: 5 },
  sourceMethod: { type: String, enum: ['exif', 'image', 'manual', 'sample'], default: 'image' },
  sourceConfidence: { type: Number, default: 0, min: 0, max: 100 },
}, { timestamps: true });

module.exports = mongoose.models.PhotoAnalysis
  || mongoose.model('PhotoAnalysis', photoAnalysisSchema);
