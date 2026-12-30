require('dotenv').config();
const mongoose = require('mongoose');
const { createApp } = require('./src/app');

const port = Number(process.env.PORT || 3000);
const mongoUri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/light_shadow_palette_lab';

// Docker 啟動時 MongoDB 可能比 app 慢幾秒，先重試一段時間再放棄；
// 重試用完仍連不上時維持原本行為：前端照常提供，/api/health 回報 disconnected，
// 登入與專案 API 回傳 503，不使用假資料庫。
async function connectMongoWithRetry(maxAttempts = 12, delayMs = 2500) {
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      await mongoose.connect(mongoUri, { serverSelectionTimeoutMS: 5000 });
      console.log('MongoDB 已連線');
      return true;
    } catch (error) {
      if (attempt === maxAttempts) {
        console.error('MongoDB 連線失敗：', error.message);
        return false;
      }
      console.log(`MongoDB 尚未就緒，${delayMs / 1000} 秒後重試（第 ${attempt}/${maxAttempts} 次）…`);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  return false;
}

async function start() {
  // 不等待資料庫連線才開站：先提供前端，資料庫在背景重試連線
  connectMongoWithRetry();

  // 綁定 0.0.0.0，Docker 的 port mapping（3000:3000）才能從主機連進來
  createApp().listen(port, '0.0.0.0', () => {
    console.log(`光影調色實驗室已啟動：http://localhost:${port}`);
  });
}

start();
