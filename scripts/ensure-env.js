'use strict';
/* 攜帶版啟動用：確保 .env 存在，並把本機 MongoDB 的 port 同步進 MONGODB_URI。
   用法：node scripts/ensure-env.js <mongoPort>
   輸出：網站 PORT（給 start-website.bat 讀取） */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const root = path.join(__dirname, '..');
const envPath = path.join(root, '.env');
const mongoPort = Number(process.argv[2]) || 27017;
const localUri = `mongodb://127.0.0.1:${mongoPort}/light_shadow_palette_lab`;

let lines = [];
if (fs.existsSync(envPath)) {
  lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
}

function getValue(key) {
  const line = lines.find((l) => l.startsWith(`${key}=`));
  return line ? line.slice(key.length + 1).trim() : '';
}

function setValue(key, value) {
  const index = lines.findIndex((l) => l.startsWith(`${key}=`));
  if (index >= 0) lines[index] = `${key}=${value}`;
  else lines.push(`${key}=${value}`);
}

// 只同步本機 MongoDB 的 port；使用者若改成 Atlas 等外部連線字串，不覆蓋
const currentUri = getValue('MONGODB_URI');
if (!currentUri || /^mongodb:\/\/127\.0\.0\.1:\d+\//.test(currentUri)) {
  setValue('MONGODB_URI', localUri);
}
if (!getValue('PORT')) setValue('PORT', '3000');
const secret = getValue('SESSION_SECRET');
if (!secret || secret.includes('請換成')) {
  setValue('SESSION_SECRET', crypto.randomBytes(48).toString('base64'));
}
if (!getValue('NODE_ENV')) setValue('NODE_ENV', 'development');

fs.writeFileSync(envPath, `${lines.filter((l) => l.trim() !== '').join('\n')}\n`, 'utf8');
console.log(getValue('PORT') || '3000');
