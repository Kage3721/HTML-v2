'use strict';
/* 攜帶版停止用：用 mongodb driver 對本機 mongod 送 shutdown 指令乾淨關閉，
   不要直接 taskkill，以免資料庫檔案損壞。關閉後就可以壓縮整個資料夾帶走。 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');

function readEnvValue(key) {
  try {
    const text = fs.readFileSync(path.join(root, '.env'), 'utf8');
    const line = text.split(/\r?\n/).find((l) => l.startsWith(`${key}=`));
    return line ? line.slice(key.length + 1).trim() : '';
  } catch {
    return '';
  }
}

async function main() {
  const uri = readEnvValue('MONGODB_URI') || 'mongodb://127.0.0.1:27017/light_shadow_palette_lab';
  let MongoClient;
  try {
    ({ MongoClient } = require('mongodb'));
  } catch {
    console.log('mongodb driver not installed yet; nothing to stop.');
    return;
  }
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 3000 });
  try {
    await client.connect();
    console.log('Sending shutdown command to MongoDB...');
    // shutdown 執行時連線會被伺服器切斷，丟出錯誤是正常現象
    await client.db('admin').command({ shutdown: 1, force: false });
    console.log('MongoDB stopped.');
  } catch (error) {
    if (/connection.*closed|ECONNRESET|socket/i.test(error.message)) {
      console.log('MongoDB stopped.');
    } else {
      console.log(`MongoDB is not running or already stopped (${error.message}).`);
    }
  } finally {
    await client.close().catch(() => {});
    try { fs.unlinkSync(path.join(root, 'data', 'mongod.port')); } catch { /* 不存在就算了 */ }
  }
}

main();
