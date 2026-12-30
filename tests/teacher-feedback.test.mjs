/**
 * 老師回饋修正回歸測試（4.0.4）。
 * 1) 滑鼠在預覽圖片上滾輪改時間（只在圖片區攔截、GSAP 平滑、不自動保存）。
 * 2) 資料庫動態內容一眼可見：公開統計 API 只回總數、Vue 渲染統計與作品、
 *    保存後捲到動態區塊即時更新。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { MongoMemoryServer } from 'mongodb-memory-server';

const require = createRequire(import.meta.url);
const photoLab = readFileSync(new URL('../public/js/photo-lab.js', import.meta.url), 'utf8');
const vueDynamic = readFileSync(new URL('../public/js/vue-dynamic.js', import.meta.url), 'utf8');
const indexHtml = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');

// 滾輪接線：圖片區 wheel、passive:false 才攔得住、preventDefault、GSAP 過渡
assert.ok(indexHtml.includes('id="photoCompareArea"'), '對照圖片區存在');
assert.ok(indexHtml.includes('滾動滑鼠滾輪就能改變時間光線'), '滾輪提示明顯可見');
assert.ok(photoLab.includes("compareArea.addEventListener('wheel'"), '滾輪事件接在圖片區');
assert.ok(photoLab.includes('{ passive: false }'), 'wheel 以 passive:false 註冊才能 preventDefault');
assert.ok(photoLab.includes('event.preventDefault()'), '圖片區內攔截頁面捲動');
assert.ok(photoLab.includes('window.gsap.to(proxy'), '滾輪改時間用 GSAP 平滑過渡');
assert.ok(photoLab.includes('updateSavePrompt()'), '滾輪改時間更新未保存提示（不自動保存）');
// 4.0.5 回歸：滾輪只能綁一次且必須在 init 作用域（range 變數在那裡定義）。
// 4.0.4 誤把綁定寫進 renderTime：每次 render 重複綁定，且引用不在作用域的
// range，實測滾輪觸發 ReferenceError、滑桿完全不動（接線測試卻全過）。
assert.equal(photoLab.split("addEventListener('wheel'").length - 1, 1,
  'wheel listener 只綁一次');
const renderTimeBody = photoLab.slice(
  photoLab.indexOf('function renderTime()'),
  photoLab.indexOf('/* ---------- 存入資料庫與歷史 ---------- */'),
);
assert.ok(!renderTimeBody.includes("addEventListener('wheel'"),
  'renderTime 內不可綁 wheel（會重複綁定且 range 不在作用域）');
assert.ok(photoLab.indexOf("addEventListener('wheel'")
  > photoLab.indexOf("const range = $('photoTimeRange')"),
  'wheel 綁定在 range 定義之後的 init 作用域');
console.log('✓ wheel-over-preview changes time with GSAP smoothing');

// 資料庫動態區塊：標題、統計容器、Vue 統計 app、保存後捲動與 toast
assert.ok(indexHtml.includes('資料庫動態內容（VueJS 連結 MongoDB）'), '動態區塊標題明確');
assert.ok(indexHtml.includes('id="dbStats"'), '統計容器存在');
assert.ok(vueDynamic.includes('statsApp') && vueDynamic.includes('setStats'), 'Vue 統計 app 存在');
assert.ok(photoLab.includes("api('/api/stats')"), '前端讀取公開統計 API');
assert.ok(photoLab.includes("$('myWorks').scrollIntoView"), '保存後捲到動態區塊');
assert.ok(photoLab.includes('已存入 MongoDB'), '保存 toast 明確提示存入 MongoDB');
console.log('✓ database dynamic section wired (Vue stats + save scroll/toast)');

// stats API：只回總數，不洩漏帳號名稱/作品內容
process.env.SESSION_SECRET = 'teacher-feedback-test-secret';
process.env.NODE_ENV = 'test';
const mongoose = require('mongoose');
const { createApp } = require('../src/app');
const User = require('../src/models/User');
const mongo = await MongoMemoryServer.create();
await mongoose.connect(mongo.getUri('stats_test'));
await User.create({ username: 'SecretName', passwordHash: 'x', role: 'admin' });
const server = createApp().listen(0);
await new Promise((resolve) => server.once('listening', resolve));
try {
  const base = `http://127.0.0.1:${server.address().port}`;
  const res = await fetch(`${base}/api/stats`);
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.database, 'connected');
  assert.equal(data.userCount, 1);
  assert.equal(data.workCount, 0);
  const raw = JSON.stringify(data);
  assert.ok(!raw.includes('SecretName'), 'stats 不洩漏帳號名稱');
  assert.deepEqual(Object.keys(data).sort(), ['database', 'userCount', 'workCount'],
    'stats 只回狀態與總數三個欄位');
  console.log('✓ /api/stats returns counts only, no personal data');
} finally {
  server.close();
  await mongoose.disconnect();
  await mongo.stop();
}
console.log('teacher-feedback tests passed');
