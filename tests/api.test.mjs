/**
 * 開發測試專用：使用 mongodb-memory-server 啟動暫時 MongoDB。
 * 正式執行時 server.js 只會使用 .env 的 MONGODB_URI，不會使用這個測試資料庫。
 * 主站只保留：照片調色（色票分析＋時間光線預覽）＋帳號＋我的作品（資料庫）。
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { MongoMemoryServer } from 'mongodb-memory-server';

const require = createRequire(import.meta.url);
process.env.SESSION_SECRET = 'test-session-secret-for-api-tests-only';
process.env.NODE_ENV = 'test';

const mongoose = require('mongoose');
const { createApp } = require('../src/app');

const mongo = await MongoMemoryServer.create();
await mongoose.connect(mongo.getUri('light_shadow_palette_lab_test'));
const server = createApp().listen(0);
await new Promise((resolve) => server.once('listening', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

let cookie = '';
let csrfToken = '';

async function request(path, { method = 'GET', body, auth = true } = {}) {
  const headers = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (auth && cookie) headers.Cookie = cookie;
  if (auth && csrfToken && method !== 'GET') headers['x-csrf-token'] = csrfToken;
  const response = await fetch(`${base}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const setCookie = response.headers.get('set-cookie');
  if (setCookie && auth) cookie = setCookie.split(';')[0]; // 未登入請求的新 session 不可覆蓋登入 cookie
  const data = await response.json().catch(() => ({}));
  if (data.csrfToken) csrfToken = data.csrfToken;
  return { response, data };
}

try {
  let result = await request('/api/health', { auth: false });
  assert.equal(result.response.status, 200);
  assert.equal(result.data.database, 'connected');
  console.log('✓ health reports connected database');

  // 舊功能 API 已移除：球體專案／公開作品牆不再存在
  result = await request('/api/projects', { auth: false });
  assert.equal(result.response.status, 404);
  console.log('✓ legacy projects/wall API removed');

  result = await request('/api/csrf-token');
  assert.equal(result.response.status, 200);
  assert.ok(csrfToken);
  console.log('✓ CSRF token issued with session cookie');

  result = await request('/api/auth/register', {
    method: 'POST',
    body: { username: 'Kage', password: 'password123' },
  });
  assert.equal(result.response.status, 201);
  assert.equal(result.data.user.username, 'Kage');
  assert.ok(!('email' in result.data.user), 'register needs only username + password');
  assert.equal(result.data.user.role, 'admin', 'first registered account becomes admin');
  console.log('✓ register creates user and session; first account is admin');

  // 舊版帳號相容：手動補上舊 email 欄位、拿掉 usernameLower，模擬 Kai 既有管理員帳號
  const User = require('../src/models/User');
  await User.updateOne({ username: 'Kage' }, { $set: { email: 'legacy@example.com' }, $unset: { usernameLower: '' } });
  // 重複使用者名稱（不同大小寫）不能註冊
  {
    const savedCookie = cookie; const savedCsrf = csrfToken;
    cookie = ''; csrfToken = '';
    await request('/api/csrf-token');
    result = await request('/api/auth/register', {
      method: 'POST',
      body: { username: 'kage', password: 'password456' },
    });
    assert.equal(result.response.status, 409, 'duplicate username (different case) rejected');
    cookie = savedCookie; csrfToken = savedCsrf;
    console.log('✓ duplicate username in different case returns 409');
  }

  // ---- 圖片色票分析：演算法 ----
  const PhotoLab = require('../public/js/photo-lab.js');
  {
    // 合成像素：50% 紅、30% 藍、20% 綠，中位切分應找出 3 色且佔比接近
    const pixels = [];
    for (let i = 0; i < 500; i += 1) pixels.push({ r: 200 + (i % 20), g: 60, b: 50 });
    for (let i = 0; i < 300; i += 1) pixels.push({ r: 40, g: 90, b: 210 });
    for (let i = 0; i < 200; i += 1) pixels.push({ r: 60, g: 170, b: 80 });
    const palette = PhotoLab.medianCutPalette(pixels, 8);
    assert.equal(palette.length, 3);
    assert.ok(Math.abs(palette[0].ratio - 50) <= 1, `top ratio ${palette[0].ratio}`);
    assert.ok(Math.abs(palette.reduce((acc, s) => acc + s.ratio, 0) - 100) < 0.01);
    const top = PhotoLab.hexToRgb(palette[0].hex);
    assert.ok(top.r > 150 && top.r > top.g && top.r > top.b);
    console.log('✓ median-cut palette finds 3 colours with ratios', palette);

    // 時間光線：中午 = 原色、夕陽更暖、夜晚更暗
    const baseColor = { r: 120, g: 140, b: 180 };
    assert.deepEqual(PhotoLab.applyTimeLight(baseColor, 2), baseColor);
    const sunset = PhotoLab.applyTimeLight(baseColor, 4);
    assert.ok(sunset.r / Math.max(1, sunset.b) > baseColor.r / baseColor.b, 'sunset should be warmer');
    const night = PhotoLab.applyTimeLight(baseColor, 5);
    assert.ok(night.r + night.g + night.b < (baseColor.r + baseColor.g + baseColor.b) / 2, 'night should be darker');
    const byTime = PhotoLab.paletteByTime(palette);
    assert.equal(Object.keys(byTime[0].byTime).length, 6);
    console.log('✓ time-of-day light model: noon identity, sunset warmer, night darker');

    // 第二版相對轉換：黃昏→黃昏≈原色、黃昏→中午去橘、中午→夕陽變暖、夜晚→中午變亮去藍
    const duskColor = { r: 190, g: 120, b: 70 };
    const duskSame = PhotoLab.transformColor(duskColor, 4, 4);
    assert.ok(Math.abs(duskSame.r - duskColor.r) <= 2
      && Math.abs(duskSame.g - duskColor.g) <= 2
      && Math.abs(duskSame.b - duskColor.b) <= 2, `sunset->sunset identity ${JSON.stringify(duskSame)}`);
    const duskToNoon = PhotoLab.transformColor(duskColor, 4, 2);
    assert.ok(duskToNoon.b / duskToNoon.r > duskColor.b / duskColor.r, 'sunset->noon should remove orange cast');
    const noonToSunset = PhotoLab.transformColor(baseColor, 2, 4);
    assert.ok(noonToSunset.r / Math.max(1, noonToSunset.b) > baseColor.r / baseColor.b, 'noon->sunset warmer');
    const nightColor = { r: 40, g: 55, b: 95 };
    const nightToNoon = PhotoLab.transformColor(nightColor, 5, 2);
    assert.ok(nightToNoon.r + nightToNoon.g + nightToNoon.b
      > nightColor.r + nightColor.g + nightColor.b, 'night->noon brighter');
    assert.ok(nightToNoon.b / Math.max(1, nightToNoon.r) < nightColor.b / nightColor.r, 'night->noon less blue');
    // clamp 不爆：極端顏色轉換後仍在 0~255
    const extreme = PhotoLab.transformColor({ r: 255, g: 200, b: 255 }, 4, 2);
    assert.ok([extreme.r, extreme.g, extreme.b].every((v) => v >= 0 && v <= 255));
    console.log('✓ v2 relative transform: sunset identity, de-orange, warm, brighten, clamp');

    // EXIF 解析：合成含 DateTimeOriginal 17:45 的最小 JPEG
    {
      const dateText = '2026:12:30 17:45:00\0';
      const tiff = new DataView(new ArrayBuffer(8 + 2 + 12 + 4 + 2 + 12 + 4 + 20));
      let o = 0;
      const put16 = (v) => { tiff.setUint16(o, v, true); o += 2; };
      const put32 = (v) => { tiff.setUint32(o, v, true); o += 4; };
      put16(0x4949); put16(42); put32(8); // II, magic, IFD0 at 8
      put16(1); put16(0x8769); put16(4); put32(1); put32(26); put32(0); // ExifIFD at 26
      put16(1); put16(0x9003); put16(2); put32(20); put32(44); put32(0); // DateTimeOriginal
      for (const ch of dateText) { tiff.setUint8(o, ch.charCodeAt(0)); o += 1; }
      const app1Length = 2 + 6 + tiff.byteLength;
      const jpeg = new Uint8Array(2 + 2 + app1Length);
      const jv = new DataView(jpeg.buffer);
      jv.setUint16(0, 0xFFD8); jv.setUint16(2, 0xFFE1); jv.setUint16(4, app1Length);
      jpeg.set([0x45, 0x78, 0x69, 0x66, 0, 0], 6); // Exif\0\0
      jpeg.set(new Uint8Array(tiff.buffer), 12);
      const exif = PhotoLab.parseExifDateTime(jpeg.buffer);
      assert.ok(exif && Math.abs(exif.hour - 17.75) < 0.01, `exif hour ${exif && exif.hour}`);
      assert.equal(PhotoLab.timeIndexFromHour(exif.hour), 4, '17:45 -> sunset');
      assert.equal(PhotoLab.parseExifDateTime(new ArrayBuffer(10)), null);
      console.log('✓ EXIF DateTimeOriginal parsing and hour mapping');
    }

    // 影像推估方向：偏橘暗→夕陽、亮中性→中午/早晨、暗藍→夜晚
    const orange = PhotoLab.estimateSourceLight({
      mean: { r: 185, g: 115, b: 65 }, topMean: { r: 220, g: 130, b: 70 },
    });
    assert.equal(orange.index, 4, `orange image -> sunset, got ${orange.index}`);
    const bright = PhotoLab.estimateSourceLight({
      mean: { r: 165, g: 172, b: 180 }, topMean: { r: 110, g: 160, b: 220 },
    });
    assert.ok([1, 2, 3].includes(bright.index), `bright neutral -> daytime, got ${bright.index}`);
    const darkBlue = PhotoLab.estimateSourceLight({
      mean: { r: 32, g: 42, b: 72 }, topMean: { r: 25, g: 35, b: 70 },
    });
    assert.equal(darkBlue.index, 5, `dark blue -> night, got ${darkBlue.index}`);
    assert.ok(orange.confidence >= 35 && orange.confidence <= 92);
    console.log('✓ image-statistics source-light estimation direction');

    // 檔案檢查
    assert.equal(PhotoLab.validateImageFile({ name: 'a.jpg', type: 'image/jpeg', size: 1000 }), '');
    assert.ok(PhotoLab.validateImageFile({ name: 'a.gif', type: 'image/gif', size: 1000 }).includes('JPG'));
    assert.ok(PhotoLab.validateImageFile({ name: 'a.png', type: 'image/png', size: 11 * 1024 * 1024 }).includes('10 MB'));
    console.log('✓ upload file validation');
  }

  // ---- 我的作品：保存原圖縮圖＋調色後預覽圖＋色票，owner 隔離 ----
  {
    const palette = PhotoLab.paletteByTime([
      { hex: '#2f6bff', ratio: 55.5 },
      { hex: '#ffd43b', ratio: 44.5 },
    ]);
    const payload = {
      imageName: '測試風景.jpg',
      imageType: 'image/jpeg',
      imageSize: 123456,
      imageWidth: 1920,
      imageHeight: 1080,
      thumbnail: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQABAQABAAD',
      previewThumbnail: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQABAQABAAD',
      palette,
      method: 'median-cut',
      lastTimeIndex: 4,
      sourceTimeIndex: 4,
      sourceMethod: 'exif',
      sourceConfidence: 90,
    };
    result = await request('/api/photo-analyses', { method: 'POST', body: payload, auth: false });
    assert.equal(result.response.status, 401);
    console.log('✓ saving a work requires authentication');

    result = await request('/api/photo-analyses', {
      method: 'POST',
      body: { ...payload, palette: [{ hex: 'not-a-color', ratio: 100 }] },
    });
    assert.equal(result.response.status, 400);
    console.log('✓ work validation rejects bad palette');

    result = await request('/api/photo-analyses', {
      method: 'POST',
      body: { ...payload, previewThumbnail: 'not-a-data-url' },
    });
    assert.equal(result.response.status, 400);
    console.log('✓ work validation rejects bad preview image');

    result = await request('/api/photo-analyses', { method: 'POST', body: payload });
    assert.equal(result.response.status, 201);
    const analysisId = result.data.analysis.id;
    assert.equal(result.data.analysis.palette.length, 2);
    assert.equal(result.data.analysis.palette[0].byTime.sunset.startsWith('#'), true);
    assert.equal(result.data.analysis.thumbnail, payload.thumbnail);
    assert.equal(result.data.analysis.previewThumbnail, payload.previewThumbnail);
    assert.equal(result.data.analysis.sourceTimeIndex, 4, 'source time saved');
    assert.equal(result.data.analysis.sourceMethod, 'exif');
    assert.equal(result.data.analysis.sourceConfidence, 90);
    console.log('✓ work saved with original thumbnail, preview image and palette');

    result = await request('/api/photo-analyses');
    assert.equal(result.data.analyses.length, 1);
    assert.equal(result.data.analyses[0].imageName, '測試風景.jpg');
    assert.equal(result.data.analyses[0].previewThumbnail, payload.previewThumbnail);
    console.log('✓ my works list shows saved preview image');

    // 拖滑桿後更新時間與調色後預覽圖
    const sunsetPreview = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQABAQABAAD';
    result = await request(`/api/photo-analyses/${analysisId}/time`, {
      method: 'PATCH',
      body: {
        lastTimeIndex: 2, previewThumbnail: sunsetPreview,
        sourceTimeIndex: 4, sourceMethod: 'manual', sourceConfidence: 100,
      },
    });
    assert.equal(result.data.analysis.lastTimeIndex, 2);
    assert.equal(result.data.analysis.sourceTimeIndex, 4, 'source time kept on patch');
    assert.equal(result.data.analysis.sourceMethod, 'manual');
    assert.equal(result.data.analysis.previewThumbnail, sunsetPreview);
    result = await request(`/api/photo-analyses/${analysisId}`);
    assert.equal(result.data.analysis.lastTimeIndex, 2);
    assert.equal(result.data.analysis.sourceTimeIndex, 4, 'reopen restores source time');
    console.log('✓ reopen keeps last time position and preview image');

    // owner 隔離：第二個帳號看不到、讀不到、刪不掉 Kai 的作品
    const kaiCookie = cookie;
    const kaiCsrf = csrfToken;
    cookie = '';
    csrfToken = '';
    result = await request('/api/csrf-token');
    assert.equal(result.response.status, 200);
    result = await request('/api/auth/register', {
      method: 'POST',
      body: { username: 'Other', password: 'password123' },
    });
    assert.equal(result.response.status, 201);
    assert.equal(result.data.user.role, 'user', 'later accounts are normal users');
    // 一般使用者不能存取管理員 API
    result = await request('/api/admin/users');
    assert.equal(result.response.status, 403);
    result = await request('/api/admin/works');
    assert.equal(result.response.status, 403);
    console.log('✓ normal user gets 403 from admin API');
    result = await request('/api/photo-analyses');
    assert.equal(result.data.analyses.length, 0);
    result = await request(`/api/photo-analyses/${analysisId}`);
    assert.equal(result.response.status, 404);
    result = await request(`/api/photo-analyses/${analysisId}`, { method: 'DELETE' });
    assert.equal(result.response.status, 404);
    console.log('✓ owner isolation: other account cannot see or delete the work');

    // 回到 Kai（管理員）帳號：看所有帳號與作品、刪作品、刪帳號
    cookie = kaiCookie;
    csrfToken = kaiCsrf;
    result = await request('/api/admin/users');
    assert.equal(result.response.status, 200);
    assert.equal(result.data.users.length, 2);
    const kaiRow = result.data.users.find((u) => u.username === 'Kage');
    const otherRow = result.data.users.find((u) => u.username === 'Other');
    assert.equal(kaiRow.role, 'admin');
    assert.equal(kaiRow.worksCount, 1);
    assert.equal(otherRow.worksCount, 0);
    assert.ok(!('passwordHash' in kaiRow), 'admin API must not expose password hash');
    result = await request('/api/admin/works');
    assert.equal(result.data.works.length, 1);
    assert.equal(result.data.works[0].owner.username, 'Kage');
    assert.ok(!('email' in kaiRow) && !('email' in result.data.works[0].owner), 'admin API hides email');
    console.log('✓ admin lists all users (with works count) and all works');

    // 管理員不能刪除自己
    result = await request(`/api/admin/users/${kaiRow.id}`, { method: 'DELETE' });
    assert.equal(result.response.status, 400);
    // 管理員刪除一般帳號（連同其作品）
    result = await request(`/api/admin/users/${otherRow.id}`, { method: 'DELETE' });
    assert.equal(result.response.status, 200);
    result = await request('/api/admin/users');
    assert.equal(result.data.users.length, 1);
    console.log('✓ admin deletes a user account with its works; cannot delete self');
    result = await request(`/api/photo-analyses/${analysisId}`, { method: 'DELETE' });
    assert.equal(result.response.status, 200);
    result = await request('/api/photo-analyses');
    assert.equal(result.data.analyses.length, 0);
    console.log('✓ owner can delete own work');

    // 管理員刪除單件作品
    result = await request('/api/photo-analyses', { method: 'POST', body: payload });
    assert.equal(result.response.status, 201);
    const adminDeleteId = result.data.analysis.id;
    result = await request(`/api/admin/works/${adminDeleteId}`, { method: 'DELETE' });
    assert.equal(result.response.status, 200);
    result = await request('/api/admin/works');
    assert.equal(result.data.works.length, 0);
    console.log('✓ admin deletes a single work');

    // 登出後不能再存取我的作品；重新登入可以
    result = await request('/api/auth/logout', { method: 'POST', body: {} });
    assert.equal(result.response.status, 200);
    result = await request('/api/photo-analyses');
    assert.equal(result.response.status, 401);
    result = await request('/api/csrf-token');
    // 錯誤密碼 401（不區分帳號不存在/密碼錯誤）
    result = await request('/api/auth/login', {
      method: 'POST',
      body: { username: 'Kage', password: 'wrong-password' },
    });
    assert.equal(result.response.status, 401);
    // 舊帳號（含 email 欄位）用使用者名稱小寫登入，管理員身分保持
    result = await request('/api/auth/login', {
      method: 'POST',
      body: { username: 'kage', password: 'password123' },
    });
    assert.equal(result.response.status, 200);
    assert.equal(result.data.user.username, 'Kage');
    assert.equal(result.data.user.role, 'admin', 'legacy account keeps admin role');
    console.log('✓ legacy account logs in by username (case-insensitive), keeps admin');
    result = await request('/api/photo-analyses');
    assert.equal(result.response.status, 200);
    console.log('✓ logout blocks works access; login restores it');
  }

  console.log('\nAll API tests passed.');
} finally {
  await new Promise((resolve) => server.close(resolve));
  await mongoose.disconnect();
  await mongo.stop();
}
