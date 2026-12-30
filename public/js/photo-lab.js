'use strict';

/* ============================================================
   圖片色票分析 × 時間光線預覽（老師核心功能）
   分析方法：瀏覽器本機運算，不上傳原圖到外部服務。
   1. Canvas 縮小取樣（最多約 2 萬個像素，略過透明像素）
   2. 中位切分（median cut）分群：反覆把顏色分布最廣的一群
      沿著差異最大的頻道從中位數切開，直到 8 群
   3. 每群平均色 = 色票顏色，該群像素數 / 總像素 = 佔比
   第二版相對轉換模型：先推估原圖光線（EXIF 拍攝時間優先，
   否則用影像色溫/亮度統計推估），預覽 = 原圖 ÷ 原圖光線 × 目標光線，
   黃昏原圖調黃昏幾乎不變、調中午能扣掉橘光還原白天感。
   判斷的是光線顏色推估，相機自動白平衡會削弱色偏，還原是模型近似。
   ============================================================ */
const PhotoLab = (() => {
  const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10 MB
  const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
  const ALLOWED_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp'];

  // 六個時間點的光線設定：光色、強度、環境（陰影補光）色
  const TIME_LIGHTS = [
    { key: 'dawn', name: '清晨', clock: '05:30', minutes: 330, light: '#ffb59a', intensity: 0.62, ambient: '#5a6a9a', desc: '天剛亮的粉橘微光，整體偏柔、陰影帶藍。' },
    { key: 'morning', name: '早晨', clock: '08:00', minutes: 480, light: '#ffe3b3', intensity: 0.92, ambient: '#8a9ab5', desc: '溫暖的晨光，顏色鮮明帶一點金黃。' },
    { key: 'noon', name: '中午', clock: '12:00', minutes: 720, light: '#ffffff', intensity: 1, ambient: '#9aa3b0', desc: '正午白光，最接近圖片原本的顏色。' },
    { key: 'afternoon', name: '午後', clock: '15:30', minutes: 930, light: '#ffe9c4', intensity: 0.98, ambient: '#93a0ae', desc: '午後陽光略帶暖意，對比柔和。' },
    { key: 'sunset', name: '夕陽', clock: '17:45', minutes: 1065, light: '#ff8f3c', intensity: 0.88, ambient: '#5f5a8c', desc: '夕陽橘紅光罩滿畫面，陰影偏紫藍。' },
    { key: 'night', name: '夜晚', clock: '20:30', minutes: 1230, light: '#93a7e8', intensity: 0.38, ambient: '#232840', desc: '月光與夜色，整體變暗並偏冷藍。' },
  ];

  const clamp255 = (v) => Math.max(0, Math.min(255, Math.round(v)));
  function hexToRgb(hex) {
    const h = String(hex).replace('#', '');
    return {
      r: parseInt(h.slice(0, 2), 16),
      g: parseInt(h.slice(2, 4), 16),
      b: parseInt(h.slice(4, 6), 16),
    };
  }
  function rgbToHex({ r, g, b }) {
    return '#' + [r, g, b].map((v) => clamp255(v).toString(16).padStart(2, '0')).join('');
  }
  function mixRgb(a, b, t) {
    return {
      r: a.r + (b.r - a.r) * t,
      g: a.g + (b.g - a.g) * t,
      b: a.b + (b.b - a.b) * t,
    };
  }

  // 滑桿位置（0~5，可為小數）→ 內插出的光線設定，讓拖動時連續變化
  function lightAt(position) {
    const pos = Math.max(0, Math.min(TIME_LIGHTS.length - 1, Number(position) || 0));
    const lower = Math.floor(pos);
    const upper = Math.min(TIME_LIGHTS.length - 1, lower + 1);
    const t = pos - lower;
    const a = TIME_LIGHTS[lower];
    const b = TIME_LIGHTS[upper];
    const minutes = Math.round(a.minutes + (b.minutes - a.minutes) * t);
    const clock = `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
    return {
      index: Math.round(pos),
      name: TIME_LIGHTS[Math.round(pos)].name,
      clock,
      desc: TIME_LIGHTS[Math.round(pos)].desc,
      light: mixRgb(hexToRgb(a.light), hexToRgb(b.light), t),
      ambient: mixRgb(hexToRgb(a.ambient), hexToRgb(b.ambient), t),
      intensity: a.intensity + (b.intensity - a.intensity) * t,
    };
  }

  // 某時間光線對每個頻道的增益與環境色混入量
  function lightGains(position) {
    const { light, ambient, intensity } = lightAt(position);
    const ambientMix = (1 - intensity) * 0.18;
    const gains = {};
    const offsets = {};
    ['r', 'g', 'b'].forEach((channel) => {
      gains[channel] = Math.max(0.05, (light[channel] / 255) * intensity);
      offsets[channel] = ambient[channel] * ambientMix;
    });
    return { gains, offsets };
  }

  // 相對轉換：先扣掉原圖光線還原成中性色，再套上目標光線。
  // 增益比值取 0.75 次方緩和，避免黃昏→中午時藍頻道放大過頭爆色；
  // 原圖時間 = 目標時間時比值為 1，顏色幾乎不變。
  const RELATIVE_STRENGTH = 0.75;
  function transformColor(rgb, sourcePosition, targetPosition) {
    const source = lightGains(sourcePosition);
    const target = lightGains(targetPosition);
    const out = {};
    ['r', 'g', 'b'].forEach((channel) => {
      const neutral = Math.max(0, (rgb[channel] - source.offsets[channel]) / source.gains[channel]);
      const ratio = Math.pow(target.gains[channel] / source.gains[channel], RELATIVE_STRENGTH);
      out[channel] = clamp255(
        rgb[channel] * ratio
        + (target.offsets[channel] - source.offsets[channel] * ratio),
      );
      // neutral 僅用於說明模型；實際用上式保持 source=target 時恆等
      void neutral;
    });
    return out;
  }

  // 相容舊呼叫：假設原圖為中午白光時套目標光線（第一版模型）
  function applyTimeLight(rgb, position) {
    return transformColor(rgb, 2, position);
  }

  // 每個色票在六個時間點的預覽色（存入資料庫用，依原圖光線相對轉換）
  function paletteByTime(palette, sourcePosition = 2) {
    return palette.map((swatch) => {
      const rgb = hexToRgb(swatch.hex);
      const byTime = {};
      TIME_LIGHTS.forEach((stop, index) => {
        byTime[stop.key] = rgbToHex(transformColor(rgb, sourcePosition, index));
      });
      return { hex: swatch.hex, ratio: swatch.ratio, byTime };
    });
  }

  /* ---------- 原圖光線推估 ---------- */
  // 拍攝時刻（小時，可小數）→ 六級時間索引
  function timeIndexFromHour(hour) {
    const h = ((Number(hour) % 24) + 24) % 24;
    if (h >= 4.5 && h < 6.75) return 0; // 清晨
    if (h >= 6.75 && h < 10) return 1; // 早晨
    if (h >= 10 && h < 14) return 2; // 中午
    if (h >= 14 && h < 16.75) return 3; // 午後
    if (h >= 16.75 && h < 19) return 4; // 夕陽
    return 5; // 夜晚
  }

  // 解析 JPEG EXIF 的 DateTimeOriginal（無則 DateTime），回傳 {hour, raw} 或 null。
  // 純前端解析 ArrayBuffer，不上傳任何資料。
  function parseExifDateTime(buffer) {
    try {
      const view = new DataView(buffer);
      if (view.byteLength < 4 || view.getUint16(0) !== 0xFFD8) return null;
      let offset = 2;
      while (offset + 4 <= view.byteLength) {
        const marker = view.getUint16(offset);
        if ((marker & 0xFF00) !== 0xFF00) return null;
        const length = view.getUint16(offset + 2);
        if (marker === 0xFFE1 && length >= 8
          && view.getUint32(offset + 4) === 0x45786966) { // 'Exif'
          return readExifTiff(view, offset + 10);
        }
        if (marker === 0xFFDA) return null; // 掃描資料開始，後面沒有 EXIF
        offset += 2 + length;
      }
      return null;
    } catch {
      return null;
    }
  }

  function readExifTiff(view, tiffStart) {
    const littleEndian = view.getUint16(tiffStart) === 0x4949; // 'II'
    const u16 = (at) => view.getUint16(at, littleEndian);
    const u32 = (at) => view.getUint32(at, littleEndian);
    if (u16(tiffStart + 2) !== 42) return null;
    const readAscii = (entryAt) => {
      const count = u32(entryAt + 4);
      const valueAt = count <= 4 ? entryAt + 8 : tiffStart + u32(entryAt + 8);
      let text = '';
      for (let i = 0; i < count && valueAt + i < view.byteLength; i += 1) {
        const code = view.getUint8(valueAt + i);
        if (code === 0) break;
        text += String.fromCharCode(code);
      }
      return text.trim();
    };
    const scanIfd = (ifdOffset, wanted) => {
      const found = {};
      if (!ifdOffset) return found;
      const base = tiffStart + ifdOffset;
      const entries = u16(base);
      for (let i = 0; i < entries; i += 1) {
        const entryAt = base + 2 + i * 12;
        const tag = u16(entryAt);
        if (wanted.includes(tag)) found[tag] = entryAt;
      }
      return found;
    };
    const ifd0 = scanIfd(u32(tiffStart + 4), [0x0132, 0x8769]);
    let raw = '';
    if (ifd0[0x8769]) {
      const exifIfd = scanIfd(u32(ifd0[0x8769] + 8), [0x9003]);
      if (exifIfd[0x9003]) raw = readAscii(exifIfd[0x9003]);
    }
    if (!raw && ifd0[0x0132]) raw = readAscii(ifd0[0x0132]);
    const match = raw.match(/(\d{4})[:\/-](\d{2})[:\/-](\d{2})[ T](\d{2}):(\d{2})/);
    if (!match) return null;
    const hour = Number(match[4]) + Number(match[5]) / 60;
    return { hour, raw };
  }

  // 影像統計推估：stats = { mean:{r,g,b}, topMean:{r,g,b} }
  // 用整體色溫（藍橘比，經相機白平衡削弱後約模型值的 0.55 倍）與亮度，
  // 與六種光線模型比對距離，選最接近者；信心程度依與第二名差距估計。
  const EXPECTED_BRIGHTNESS = [0.30, 0.44, 0.50, 0.47, 0.36, 0.15];
  function estimateSourceLight(stats) {
    const mean = stats && stats.mean ? stats.mean : { r: 128, g: 128, b: 128 };
    const top = stats && stats.topMean ? stats.topMean : mean;
    const chroma = (c) => ({
      rb: Math.log((c.r + 8) / (c.b + 8)),
      gb: Math.log((c.g + 8) / (c.b + 8)),
    });
    const observed = chroma(mean);
    const observedTop = chroma(top);
    const luminance = (0.299 * mean.r + 0.587 * mean.g + 0.114 * mean.b) / 255;
    const scored = TIME_LIGHTS.map((stop, index) => {
      const light = hexToRgb(stop.light);
      const model = chroma(light);
      const awb = 0.55; // 相機自動白平衡會削弱色偏
      let score = Math.hypot(observed.rb - model.rb * awb, observed.gb - model.gb * awb) * 1.6;
      score += Math.abs(luminance - EXPECTED_BRIGHTNESS[index]) * 1.4;
      // 上方區域（天空）白天偏藍、夕陽偏橘，輔助分辨
      if (index === 2 || index === 1 || index === 3) score += Math.max(0, observedTop.rb) * 0.5;
      if (index === 4) score += Math.max(0, -observedTop.rb) * 0.4;
      if (index === 5) score += Math.max(0, luminance - 0.28) * 2.5;
      return { index, score };
    }).sort((a, b) => a.score - b.score);
    const margin = scored[1].score - scored[0].score;
    const confidence = Math.max(35, Math.min(92, Math.round(55 + margin * 90)));
    return { index: scored[0].index, confidence, method: 'image' };
  }

  /* ---------- 中位切分（median cut）色票分析 ---------- */
  function channelRange(pixels) {
    let minR = 255; let maxR = 0; let minG = 255; let maxG = 0; let minB = 255; let maxB = 0;
    for (const p of pixels) {
      if (p.r < minR) minR = p.r; if (p.r > maxR) maxR = p.r;
      if (p.g < minG) minG = p.g; if (p.g > maxG) maxG = p.g;
      if (p.b < minB) minB = p.b; if (p.b > maxB) maxB = p.b;
    }
    const ranges = { r: maxR - minR, g: maxG - minG, b: maxB - minB };
    const channel = ranges.r >= ranges.g && ranges.r >= ranges.b ? 'r'
      : ranges.g >= ranges.b ? 'g' : 'b';
    return { channel, range: ranges[channel] };
  }

  // pixels: [{r,g,b}]；回傳 [{hex, ratio}]，依佔比由大到小，最多 maxColors 色
  function medianCutPalette(pixels, maxColors = 8) {
    if (!pixels || pixels.length === 0) return [];
    let boxes = [pixels];
    while (boxes.length < maxColors) {
      // 挑「顏色分布最廣 × 像素越多」的一群來切
      let targetIndex = -1;
      let targetScore = 0;
      let targetChannel = 'r';
      boxes.forEach((box, index) => {
        if (box.length < 2) return;
        const { channel, range } = channelRange(box);
        const score = range * Math.sqrt(box.length);
        if (range > 0 && score > targetScore) {
          targetScore = score;
          targetIndex = index;
          targetChannel = channel;
        }
      });
      if (targetIndex < 0) break;
      const box = boxes[targetIndex].slice().sort((a, b) => a[targetChannel] - b[targetChannel]);
      const mid = Math.floor(box.length / 2);
      boxes.splice(targetIndex, 1, box.slice(0, mid), box.slice(mid));
    }

    const total = pixels.length;
    let palette = boxes.map((box) => {
      const sum = box.reduce((acc, p) => ({ r: acc.r + p.r, g: acc.g + p.g, b: acc.b + p.b }),
        { r: 0, g: 0, b: 0 });
      return {
        rgb: { r: sum.r / box.length, g: sum.g / box.length, b: sum.b / box.length },
        count: box.length,
      };
    });

    // 合併太接近的顏色（例如大片天空被切成兩群近似色），讓色票更有代表性
    let merged = true;
    while (merged && palette.length > 1) {
      merged = false;
      outer: for (let i = 0; i < palette.length; i += 1) {
        for (let j = i + 1; j < palette.length; j += 1) {
          const a = palette[i].rgb;
          const b = palette[j].rgb;
          const distance = Math.hypot(a.r - b.r, a.g - b.g, a.b - b.b);
          if (distance < 26) {
            const count = palette[i].count + palette[j].count;
            palette[i] = {
              rgb: {
                r: (a.r * palette[i].count + b.r * palette[j].count) / count,
                g: (a.g * palette[i].count + b.g * palette[j].count) / count,
                b: (a.b * palette[i].count + b.b * palette[j].count) / count,
              },
              count,
            };
            palette.splice(j, 1);
            merged = true;
            break outer;
          }
        }
      }
    }

    // 佔比太小的邊界雜色群（<1.5%）併入最接近的顏色，避免色票出現無意義的碎色
    let tinyMerged = true;
    while (tinyMerged && palette.length > 1) {
      tinyMerged = false;
      const tinyIndex = palette.findIndex((entry) => entry.count / total < 0.015);
      if (tinyIndex >= 0) {
        let nearestIndex = -1;
        let nearestDistance = Infinity;
        palette.forEach((entry, index) => {
          if (index === tinyIndex) return;
          const a = palette[tinyIndex].rgb;
          const b = entry.rgb;
          const distance = Math.hypot(a.r - b.r, a.g - b.g, a.b - b.b);
          if (distance < nearestDistance) {
            nearestDistance = distance;
            nearestIndex = index;
          }
        });
        const tiny = palette[tinyIndex];
        const nearest = palette[nearestIndex];
        const count = tiny.count + nearest.count;
        palette[nearestIndex] = {
          rgb: {
            r: (nearest.rgb.r * nearest.count + tiny.rgb.r * tiny.count) / count,
            g: (nearest.rgb.g * nearest.count + tiny.rgb.g * tiny.count) / count,
            b: (nearest.rgb.b * nearest.count + tiny.rgb.b * tiny.count) / count,
          },
          count,
        };
        palette.splice(tinyIndex, 1);
        tinyMerged = true;
      }
    }

    palette.sort((a, b) => b.count - a.count);
    const result = palette.map((entry) => ({
      hex: rgbToHex(entry.rgb),
      ratio: Math.round((entry.count / total) * 1000) / 10,
    }));
    // 修正四捨五入，讓佔比總和剛好 100
    const sumRatio = result.reduce((acc, s) => acc + s.ratio, 0);
    if (result.length > 0) {
      result[0].ratio = Math.round((result[0].ratio + (100 - sumRatio)) * 10) / 10;
    }
    return result;
  }

  // 上傳檔案檢查：回傳錯誤訊息字串，合格回傳空字串
  function validateImageFile(file) {
    if (!file) return '沒有選到檔案，請再試一次。';
    const name = String(file.name || '').toLowerCase();
    const typeOk = ALLOWED_TYPES.includes(file.type)
      || ALLOWED_EXTENSIONS.some((ext) => name.endsWith(ext));
    if (!typeOk) return '只支援 JPG、PNG、WebP 圖片，請換一張試試。';
    if (file.size > MAX_FILE_SIZE) {
      return `圖片太大了（${(file.size / 1024 / 1024).toFixed(1)} MB），請選 10 MB 以內的圖片。`;
    }
    if (file.size === 0) return '這個檔案是空的，請換一張圖片。';
    return '';
  }

  return {
    TIME_LIGHTS,
    MAX_FILE_SIZE,
    hexToRgb,
    rgbToHex,
    lightAt,
    applyTimeLight,
    transformColor,
    paletteByTime,
    timeIndexFromHour,
    parseExifDateTime,
    estimateSourceLight,
    medianCutPalette,
    validateImageFile,
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = PhotoLab;

/* ============================================================
   介面接線（只在瀏覽器執行）
   ============================================================ */
if (typeof document !== 'undefined') {
  const $ = (id) => document.getElementById(id);

  const photoState = {
    user: null,
    csrfToken: '',
    current: null, // { imageName, imageType, imageSize, imageWidth, imageHeight, thumbnail, palette, savedId }
    sourceImage: null, // HTMLImageElement（原圖或歷史縮圖）
    timePosition: 2,
    sourcePosition: 2,
    sourceMethod: 'image',
    sourceConfidence: 0,
    previewQueued: false,
  };

  let toastTimer;
  function showToast(message) {
    const toast = $('appToast');
    if (!toast) return;
    $('toastBody').textContent = message;
    toast.classList.remove('d-none');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.add('d-none'), 5000);
  }

  async function api(path, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (options.body) headers['Content-Type'] = 'application/json';
    if (photoState.csrfToken && options.method && options.method !== 'GET') {
      headers['x-csrf-token'] = photoState.csrfToken;
    }
    const response = await fetch(path, {
      ...options,
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
    const data = await response.json().catch(() => ({}));
    if (data.csrfToken) photoState.csrfToken = data.csrfToken;
    if (!response.ok) {
      const error = new Error(data.error || '發生錯誤，請稍後再試。');
      error.status = response.status;
      throw error;
    }
    return data;
  }

  function setError(message) {
    const box = $('photoError');
    box.textContent = message || '';
    box.classList.toggle('d-none', !message);
  }

  function setSaveStatus(message, { showLogin = false } = {}) {
    $('photoSaveStatus').textContent = message;
    $('photoLoginButton').classList.toggle('d-none', !showLogin);
  }

  /* ---------- 圖片載入與分析 ---------- */
  function loadImageFromUrl(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('圖片讀取失敗，檔案可能已損壞，請換一張試試。'));
      img.src = url;
    });
  }

  // 從圖片取樣像素（縮到最長邊 160px、最多約 2 萬點，略過透明像素）
  function samplePixels(img) {
    const scale = Math.min(1, 160 / Math.max(img.naturalWidth, img.naturalHeight));
    const width = Math.max(1, Math.round(img.naturalWidth * scale));
    const height = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, width, height);
    const data = ctx.getImageData(0, 0, width, height).data;
    const totalPixels = width * height;
    const step = Math.max(1, Math.floor(totalPixels / 20000));
    const pixels = [];
    const sum = { r: 0, g: 0, b: 0 };
    const topSum = { r: 0, g: 0, b: 0 };
    let topCount = 0;
    for (let i = 0; i < totalPixels; i += step) {
      const offset = i * 4;
      if (data[offset + 3] < 128) continue; // 略過透明像素
      const pixel = { r: data[offset], g: data[offset + 1], b: data[offset + 2] };
      pixels.push(pixel);
      sum.r += pixel.r; sum.g += pixel.g; sum.b += pixel.b;
      if (Math.floor(i / width) < height / 3) {
        topSum.r += pixel.r; topSum.g += pixel.g; topSum.b += pixel.b;
        topCount += 1;
      }
    }
    const mean = pixels.length
      ? { r: sum.r / pixels.length, g: sum.g / pixels.length, b: sum.b / pixels.length }
      : { r: 128, g: 128, b: 128 };
    const topMean = topCount
      ? { r: topSum.r / topCount, g: topSum.g / topCount, b: topSum.b / topCount }
      : mean;
    return { pixels, stats: { mean, topMean } };
  }

  // 縮圖 data URL（最長邊 480px JPEG），存入資料庫供歷史重開
  function makeThumbnail(img) {
    const scale = Math.min(1, 480 / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.82);
  }

  // 調色後預覽圖縮圖：先同步重畫預覽 canvas，再壓到最長邊 480px JPEG，
  // 與原圖縮圖一起存入資料庫，保存使用者弄出來的圖片
  function makePreviewThumbnail() {
    renderPreview();
    const source = $('photoPreview');
    if (!source.width || !source.height) return '';
    const scale = Math.min(1, 480 / Math.max(source.width, source.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(source.width * scale));
    canvas.height = Math.max(1, Math.round(source.height * scale));
    canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.82);
  }

  async function analyzeImage(img, meta) {
    const { pixels, stats } = samplePixels(img);
    if (pixels.length === 0) {
      throw new Error('這張圖片幾乎全是透明的，分析不出顏色，請換一張試試。');
    }
    // 先判斷原圖光線：EXIF 拍攝時間優先，沒有就用影像色溫/亮度推估
    let estimate;
    if (meta.exifHour !== undefined && meta.exifHour !== null) {
      estimate = {
        index: PhotoLab.timeIndexFromHour(meta.exifHour),
        confidence: 90,
        method: 'exif',
      };
    } else if (meta.fixedSourceIndex !== undefined) {
      estimate = { index: meta.fixedSourceIndex, confidence: 100, method: 'sample' };
    } else {
      estimate = PhotoLab.estimateSourceLight(stats);
    }
    photoState.sourcePosition = estimate.index;
    photoState.sourceMethod = estimate.method;
    photoState.sourceConfidence = estimate.confidence;
    photoState.timePosition = estimate.index; // 滑桿從原圖時間開始，預覽≈原圖
    $('photoTimeRange').value = String(estimate.index);
    const palette = PhotoLab.paletteByTime(
      PhotoLab.medianCutPalette(pixels, 8), estimate.index,
    );
    photoState.current = {
      ...meta,
      imageWidth: img.naturalWidth,
      imageHeight: img.naturalHeight,
      thumbnail: makeThumbnail(img),
      palette,
      savedId: null,
    };
    photoState.sourceImage = img;
    $('photoOriginal').src = photoState.current.thumbnail;
    $('photoOriginal').alt = `原圖：${meta.imageName}`;
    $('photoFileInfo').textContent = `${meta.imageName}・${img.naturalWidth} × ${img.naturalHeight}px・分析出 ${palette.length} 個主要顏色`;
    $('photoWorkspace').classList.remove('d-none');
    renderSource();
    renderTime();
    showToast(`分析完成：${palette.length} 個主要顏色，拖時間滑桿看光線變化`);
    await saveCurrentAnalysis();
  }

  async function handleFile(file) {
    setError('');
    const problem = PhotoLab.validateImageFile(file);
    if (problem) {
      setError(problem);
      return;
    }
    const url = URL.createObjectURL(file);
    try {
      let exifHour = null;
      if (file.type === 'image/jpeg' || file.name.toLowerCase().match(/\.jpe?g$/)) {
        const exif = PhotoLab.parseExifDateTime(await file.arrayBuffer());
        if (exif) exifHour = exif.hour;
      }
      const img = await loadImageFromUrl(url);
      await analyzeImage(img, {
        imageName: file.name,
        imageType: ['image/jpeg', 'image/png', 'image/webp'].includes(file.type)
          ? file.type
          : (file.name.toLowerCase().endsWith('.png') ? 'image/png'
            : file.name.toLowerCase().endsWith('.webp') ? 'image/webp' : 'image/jpeg'),
        imageSize: file.size,
        exifHour,
      });
    } catch (error) {
      setError(error.message);
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  // 範例圖：程式繪製的風景（天空、太陽、山、海），沒帶圖片也能示範
  function drawSampleImage() {
    const canvas = document.createElement('canvas');
    canvas.width = 960;
    canvas.height = 640;
    const ctx = canvas.getContext('2d');
    const sky = ctx.createLinearGradient(0, 0, 0, 400);
    sky.addColorStop(0, '#2f6bff');
    sky.addColorStop(0.6, '#7ac7f0');
    sky.addColorStop(1, '#ffe3b3');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, 960, 400);
    ctx.fillStyle = '#ffd43b';
    ctx.beginPath();
    ctx.arc(740, 130, 62, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    [[180, 110, 70], [260, 95, 52], [520, 80, 44]].forEach(([x, y, r]) => {
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.arc(x + r * 0.9, y + 8, r * 0.7, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.fillStyle = '#3d6b4f';
    ctx.beginPath();
    ctx.moveTo(0, 400); ctx.lineTo(240, 210); ctx.lineTo(470, 400); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#2b4f3a';
    ctx.beginPath();
    ctx.moveTo(330, 400); ctx.lineTo(600, 180); ctx.lineTo(860, 400); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#f8f5ee';
    ctx.beginPath();
    ctx.moveTo(552, 228); ctx.lineTo(600, 180); ctx.lineTo(648, 228); ctx.lineTo(618, 214);
    ctx.lineTo(600, 232); ctx.lineTo(582, 214); ctx.closePath(); ctx.fill();
    const sea = ctx.createLinearGradient(0, 400, 0, 640);
    sea.addColorStop(0, '#1b7f9e');
    sea.addColorStop(1, '#0d4d66');
    ctx.fillStyle = sea;
    ctx.fillRect(0, 400, 960, 240);
    ctx.fillStyle = '#e8b08a';
    ctx.fillRect(0, 392, 960, 14);
    ctx.fillStyle = '#b03a48';
    ctx.beginPath();
    ctx.moveTo(150, 520); ctx.lineTo(250, 520); ctx.lineTo(228, 552); ctx.lineTo(172, 552);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(200, 512); ctx.lineTo(200, 448); ctx.lineTo(244, 512); ctx.closePath(); ctx.fill();
    return canvas;
  }

  async function handleSample() {
    setError('');
    const canvas = drawSampleImage();
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    const img = await loadImageFromUrl(canvas.toDataURL('image/png'));
    await analyzeImage(img, {
      imageName: '範例風景圖（程式繪製）.png',
      imageType: 'image/png',
      imageSize: blob ? blob.size : 1024,
      fixedSourceIndex: 1, // 範例圖是程式繪製的早晨風景
    });
  }

  /* ---------- 時間光線預覽 ---------- */
  function renderPreview() {
    const img = photoState.sourceImage;
    if (!img) return;
    const canvas = $('photoPreview');
    const scale = Math.min(1, 900 / Math.max(img.naturalWidth, img.naturalHeight));
    const width = Math.max(1, Math.round(img.naturalWidth * scale));
    const height = Math.max(1, Math.round(img.naturalHeight * scale));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, width, height);
    // 相對轉換對照表：原圖光線 → 目標光線，逐像素查表，拖滑桿也順暢
    const lut = ['r', 'g', 'b'].map((channel) => {
      const table = new Uint8ClampedArray(256);
      for (let v = 0; v < 256; v += 1) {
        const rgb = { r: v, g: v, b: v };
        table[v] = PhotoLab.transformColor(
          rgb, photoState.sourcePosition, photoState.timePosition,
        )[channel];
      }
      return table;
    });
    const imageData = ctx.getImageData(0, 0, width, height);
    const data = imageData.data;
    for (let i = 0; i < data.length; i += 4) {
      data[i] = lut[0][data[i]];
      data[i + 1] = lut[1][data[i + 1]];
      data[i + 2] = lut[2][data[i + 2]];
    }
    ctx.putImageData(imageData, 0, 0);
  }

  function renderPalette() {
    const grid = $('photoPalette');
    grid.innerHTML = '';
    if (!photoState.current) return;
    photoState.current.palette.forEach((swatch) => {
      const nowHex = PhotoLab.rgbToHex(
        PhotoLab.transformColor(PhotoLab.hexToRgb(swatch.hex), photoState.sourcePosition, photoState.timePosition),
      );
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'photo-swatch action-button';
      card.title = '點我複製目前光線下的色碼';
      const block = document.createElement('span');
      block.className = 'photo-swatch-block';
      block.style.background = nowHex;
      const hex = document.createElement('strong');
      hex.textContent = nowHex.toUpperCase();
      const meta = document.createElement('span');
      meta.className = 'photo-swatch-meta';
      meta.textContent = `原色 ${swatch.hex.toUpperCase()}・佔 ${swatch.ratio}%`;
      const bar = document.createElement('span');
      bar.className = 'photo-swatch-bar';
      const fill = document.createElement('span');
      fill.style.width = `${Math.max(2, swatch.ratio)}%`;
      fill.style.background = nowHex;
      bar.appendChild(fill);
      card.append(block, hex, meta, bar);
      card.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(nowHex.toUpperCase());
          showToast(`已複製色碼 ${nowHex.toUpperCase()}`);
        } catch {
          showToast(`複製失敗，請手動複製 ${nowHex.toUpperCase()}`);
        }
      });
      grid.appendChild(card);
    });
  }

  const SOURCE_METHOD_TEXT = {
    exif: '依 EXIF 拍攝時間',
    image: '依影像色溫推估',
    manual: '你手動選的',
    sample: '範例圖固定為早晨',
  };
  function renderSource() {
    const info = PhotoLab.lightAt(photoState.sourcePosition);
    const method = SOURCE_METHOD_TEXT[photoState.sourceMethod] || '';
    const confidence = photoState.sourceMethod === 'manual'
      ? '' : `・信心程度約 ${photoState.sourceConfidence}%`;
    $('photoSourceInfo').textContent =
      `推估原圖光線：${info.name} ${info.clock}（${method}${confidence}）。判斷不準時點下面按鈕修正，預覽會即時重算。`;
    document.querySelectorAll('.photo-source-tick').forEach((tick, index) => {
      tick.classList.toggle('active', index === Math.round(photoState.sourcePosition));
      tick.setAttribute('aria-pressed', String(index === Math.round(photoState.sourcePosition)));
    });
  }

  function renderTime() {
    const info = PhotoLab.lightAt(photoState.timePosition);
    $('photoTimeName').textContent = `${info.name} ${info.clock}`;
    $('photoTimeDesc').textContent = info.desc;
    $('photoPreviewLabel').textContent = `預覽：${info.name}光線下`;
    document.querySelectorAll('.photo-time-tick').forEach((tick, index) => {
      tick.classList.toggle('active', index === info.index);
      tick.setAttribute('aria-pressed', String(index === info.index));
    });
    if (!photoState.previewQueued) {
      photoState.previewQueued = true;
      requestAnimationFrame(() => {
        photoState.previewQueued = false;
        renderPreview();
        renderPalette();
      });
    }
  }

  /* ---------- 存入資料庫與歷史 ---------- */
  async function saveCurrentAnalysis() {
    const current = photoState.current;
    if (!current) return false;
    if (!photoState.user) {
      setSaveStatus('分析完成。登入後原圖、調色後預覽圖與色票會存進你的帳號，之後可在「我的作品」重新開啟。', { showLogin: true });
      return false;
    }
    const info = PhotoLab.lightAt(photoState.timePosition);
    setSaveStatus('正在把作品存入資料庫…');
    try {
      if (!photoState.csrfToken) await api('/api/csrf-token');
      if (current.savedId) {
        // 已存過：更新目前時間的調色後預覽圖與滑桿位置
        await api(`/api/photo-analyses/${current.savedId}/time`, {
          method: 'PATCH',
          body: {
            lastTimeIndex: Math.round(photoState.timePosition),
            previewThumbnail: makePreviewThumbnail(),
            sourceTimeIndex: Math.round(photoState.sourcePosition),
            sourceMethod: photoState.sourceMethod,
            sourceConfidence: photoState.sourceConfidence,
          },
        });
        setSaveStatus(`✅ 已更新「我的作品」：保存了${info.name}光線下的預覽圖與色票。`);
      } else {
        const data = await api('/api/photo-analyses', {
          method: 'POST',
          body: {
            imageName: current.imageName,
            imageType: current.imageType,
            imageSize: current.imageSize,
            imageWidth: current.imageWidth,
            imageHeight: current.imageHeight,
            thumbnail: current.thumbnail,
            previewThumbnail: makePreviewThumbnail(),
            palette: current.palette,
            method: 'median-cut',
            lastTimeIndex: Math.round(photoState.timePosition),
            sourceTimeIndex: Math.round(photoState.sourcePosition),
            sourceMethod: photoState.sourceMethod,
            sourceConfidence: photoState.sourceConfidence,
          },
        });
        current.savedId = data.analysis.id;
        setSaveStatus(`✅ 已存入「我的作品」：原圖、${info.name}預覽圖與色票都在你的帳號裡。`);
      }
      await loadHistory();
      return true;
    } catch (error) {
      if (error.status === 503) {
        setSaveStatus('分析照常可用；資料庫目前未連接，這件作品還沒存入。啟動 MongoDB 後再按「儲存到我的作品」。');
      } else if (error.status === 401) {
        photoState.user = null;
        setSaveStatus('登入後作品會存進你的帳號。', { showLogin: true });
      } else {
        setSaveStatus(`存入資料庫失敗：${error.message}（分析本身不受影響）`);
      }
      return false;
    }
  }

  async function loadHistory() {
    const list = $('photoHistoryList');
    const message = $('photoHistoryMessage');
    if (!photoState.user) {
      list.innerHTML = '';
      message.textContent = '登入後，你保存的原圖、調色後預覽圖與色票會出現在這裡，每個帳號只看得到自己的作品。';
      message.classList.remove('d-none');
      return;
    }
    try {
      const data = await api('/api/photo-analyses');
      list.innerHTML = '';
      if (data.analyses.length === 0) {
        message.textContent = '還沒有作品，上傳第一張圖片、調好時間光線後按「儲存到我的作品」試試。';
        message.classList.remove('d-none');
        return;
      }
      message.classList.add('d-none');
      data.analyses.forEach((analysis) => list.appendChild(historyCard(analysis)));
    } catch (error) {
      list.innerHTML = '';
      message.textContent = error.status === 503
        ? '資料庫目前未連接，「我的作品」暫時不能用；照片調色本身不受影響。'
        : `我的作品載入失敗：${error.message}`;
      message.classList.remove('d-none');
    }
  }

  function historyCard(analysis) {
    const col = document.createElement('div');
    col.className = 'col-md-6 col-xl-4';
    const card = document.createElement('article');
    card.className = 'card photo-history-card';
    // 卡片同時顯示調色後預覽圖（主）與原圖縮圖（小），一眼看出弄出來的效果
    const figures = document.createElement('div');
    figures.className = 'photo-history-figures';
    const previewFigure = document.createElement('figure');
    previewFigure.className = 'photo-history-figure photo-history-figure-main';
    const previewImg = document.createElement('img');
    previewImg.src = analysis.previewThumbnail || analysis.thumbnail;
    previewImg.alt = `調色後預覽圖：${analysis.imageName}`;
    previewImg.className = 'photo-history-thumb';
    const previewCaption = document.createElement('figcaption');
    previewCaption.textContent = '調色後';
    previewFigure.append(previewImg, previewCaption);
    figures.appendChild(previewFigure);
    if (analysis.thumbnail && analysis.previewThumbnail) {
      const originalFigure = document.createElement('figure');
      originalFigure.className = 'photo-history-figure';
      const originalImg = document.createElement('img');
      originalImg.src = analysis.thumbnail;
      originalImg.alt = `原圖：${analysis.imageName}`;
      originalImg.className = 'photo-history-thumb';
      const originalCaption = document.createElement('figcaption');
      originalCaption.textContent = '原圖';
      originalFigure.append(originalImg, originalCaption);
      figures.appendChild(originalFigure);
    }
    if (previewImg.src) card.appendChild(figures);
    const strip = document.createElement('div');
    strip.className = 'photo-history-strip';
    analysis.palette.forEach((swatch) => {
      const seg = document.createElement('span');
      seg.style.background = swatch.hex;
      seg.style.flexGrow = String(Math.max(1, swatch.ratio));
      seg.title = `${swatch.hex.toUpperCase()}・${swatch.ratio}%`;
      strip.appendChild(seg);
    });
    const body = document.createElement('div');
    body.className = 'card-body';
    const title = document.createElement('h3');
    title.className = 'h6 fw-bold';
    title.textContent = analysis.imageName;
    const meta = document.createElement('p');
    meta.className = 'small text-muted';
    const when = new Date(analysis.createdAt);
    const sourceName = PhotoLab.TIME_LIGHTS[analysis.sourceTimeIndex ?? 2].name;
    const targetName = PhotoLab.TIME_LIGHTS[analysis.lastTimeIndex ?? 2].name;
    meta.textContent = `${analysis.palette.length} 色・原圖${sourceName}→${targetName}・${analysis.imageWidth} × ${analysis.imageHeight}px・${when.toLocaleString('zh-TW')}`;
    const actions = document.createElement('div');
    actions.className = 'd-flex flex-wrap gap-2';
    const openButton = document.createElement('button');
    openButton.type = 'button';
    openButton.className = 'btn btn-primary btn-sm action-button';
    openButton.textContent = '重新開啟';
    openButton.addEventListener('click', () => reopenAnalysis(analysis));
    const deleteButton = document.createElement('button');
    deleteButton.type = 'button';
    deleteButton.className = 'btn btn-outline-danger btn-sm action-button';
    deleteButton.textContent = '刪除';
    deleteButton.addEventListener('click', async () => {
      try {
        if (!photoState.csrfToken) await api('/api/csrf-token');
        await api(`/api/photo-analyses/${analysis.id}`, { method: 'DELETE' });
        showToast('作品已刪除');
        await loadHistory();
      } catch (error) {
        showToast(error.message);
      }
    });
    actions.append(openButton, deleteButton);
    body.append(title, meta, actions);
    card.append(strip, body);
    col.appendChild(card);
    return col;
  }

  async function reopenAnalysis(analysis) {
    setError('');
    try {
      const img = analysis.thumbnail
        ? await loadImageFromUrl(analysis.thumbnail)
        : null;
      if (!img) throw new Error('這筆紀錄沒有縮圖，無法重開預覽，請重新上傳原圖。');
      photoState.current = {
        imageName: analysis.imageName,
        imageType: analysis.imageType,
        imageSize: analysis.imageSize,
        imageWidth: analysis.imageWidth,
        imageHeight: analysis.imageHeight,
        thumbnail: analysis.thumbnail,
        palette: analysis.palette,
        savedId: analysis.id,
      };
      photoState.sourceImage = img;
      photoState.timePosition = analysis.lastTimeIndex ?? 2;
      photoState.sourcePosition = analysis.sourceTimeIndex ?? 2;
      photoState.sourceMethod = analysis.sourceMethod || 'image';
      photoState.sourceConfidence = analysis.sourceConfidence ?? 0;
      $('photoTimeRange').value = String(photoState.timePosition);
      $('photoOriginal').src = analysis.thumbnail;
      $('photoOriginal').alt = `原圖：${analysis.imageName}`;
      $('photoFileInfo').textContent = `${analysis.imageName}・${analysis.imageWidth} × ${analysis.imageHeight}px・${analysis.palette.length} 個主要顏色（我的作品，預覽用縮圖）`;
      $('photoWorkspace').classList.remove('d-none');
      setSaveStatus('✅ 這是你帳號裡保存的作品，拖滑桿可繼續看不同時間的光線，按儲存會更新預覽圖。');
      renderSource();
      renderTime();
      $('photoLab').scrollIntoView({ behavior: 'smooth', block: 'start' });
      showToast(`已重新開啟「${analysis.imageName}」的分析`);
    } catch (error) {
      setError(error.message);
    }
  }

  async function refreshSession() {
    try {
      const me = await api('/api/auth/me');
      photoState.user = me.user;
    } catch {
      photoState.user = null;
    }
    await loadHistory();
    if (photoState.user && photoState.current && !photoState.current.savedId) {
      await saveCurrentAnalysis();
    }
  }

  /* ---------- 事件接線 ---------- */
  function initPhotoLab() {
    const drop = $('photoDrop');
    const input = $('photoInput');
    if (!drop || !input) return;

    drop.addEventListener('click', () => input.click());
    drop.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        input.click();
      }
    });
    input.addEventListener('change', () => {
      if (input.files && input.files[0]) handleFile(input.files[0]);
      input.value = '';
    });
    ['dragenter', 'dragover'].forEach((name) => drop.addEventListener(name, (event) => {
      event.preventDefault();
      drop.classList.add('dragging');
    }));
    ['dragleave', 'drop'].forEach((name) => drop.addEventListener(name, (event) => {
      event.preventDefault();
      drop.classList.remove('dragging');
    }));
    drop.addEventListener('drop', (event) => {
      const file = event.dataTransfer && event.dataTransfer.files[0];
      if (file) handleFile(file);
    });
    // 整頁拖放時不要讓瀏覽器直接開啟圖片
    ['dragover', 'drop'].forEach((name) => document.addEventListener(name, (event) => {
      if (!drop.contains(event.target)) event.preventDefault();
    }));

    $('photoSampleButton').addEventListener('click', handleSample);

    const range = $('photoTimeRange');
    range.addEventListener('input', () => {
      photoState.timePosition = Number(range.value);
      renderTime();
    });
    range.addEventListener('change', async () => {
      const current = photoState.current;
      if (!current || !current.savedId || !photoState.user) return;
      try {
        if (!photoState.csrfToken) await api('/api/csrf-token');
        await api(`/api/photo-analyses/${current.savedId}/time`, {
          method: 'PATCH',
          body: {
            lastTimeIndex: Math.round(photoState.timePosition),
            previewThumbnail: makePreviewThumbnail(),
            sourceTimeIndex: Math.round(photoState.sourcePosition),
            sourceMethod: photoState.sourceMethod,
            sourceConfidence: photoState.sourceConfidence,
          },
        });
      } catch {
        // 記不住滑桿位置不影響使用，靜默略過
      }
    });
    document.querySelectorAll('.photo-time-tick').forEach((tick, index) => {
      tick.addEventListener('click', () => {
        photoState.timePosition = index;
        range.value = String(index);
        renderTime();
        range.dispatchEvent(new Event('change'));
      });
    });

    document.querySelectorAll('.photo-source-tick').forEach((tick, index) => {
      tick.addEventListener('click', async () => {
        photoState.sourcePosition = index;
        photoState.sourceMethod = 'manual';
        photoState.sourceConfidence = 100;
        if (photoState.current) {
          photoState.current.palette = PhotoLab.paletteByTime(
            photoState.current.palette.map(({ hex, ratio }) => ({ hex, ratio })), index,
          );
        }
        renderSource();
        renderTime();
        const current = photoState.current;
        if (current && current.savedId && photoState.user) {
          try {
            if (!photoState.csrfToken) await api('/api/csrf-token');
            await api(`/api/photo-analyses/${current.savedId}/time`, {
              method: 'PATCH',
              body: {
                lastTimeIndex: Math.round(photoState.timePosition),
                previewThumbnail: makePreviewThumbnail(),
                sourceTimeIndex: index,
                sourceMethod: 'manual',
                sourceConfidence: 100,
              },
            });
          } catch { /* 存不進去不影響預覽 */ }
        }
      });
    });

    $('photoSaveWork').addEventListener('click', async () => {
      if (!photoState.current) return;
      if (!photoState.user) {
        setSaveStatus('先登入或註冊帳號，作品就會存進你的帳號。', { showLogin: true });
        $('authButton').click();
        return;
      }
      if (await saveCurrentAnalysis()) showToast('作品已保存到你的帳號');
    });
    $('photoLoginButton').addEventListener('click', () => $('authButton').click());
    $('photoRefreshHistory').addEventListener('click', refreshSession);
    $('photoDownloadPreview').addEventListener('click', () => {
      const canvas = $('photoPreview');
      canvas.toBlob((blob) => {
        if (!blob) return;
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `光影預覽-${PhotoLab.lightAt(photoState.timePosition).name}.png`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
        showToast('預覽圖片已下載');
      }, 'image/png');
    });
    $('photoCopyCss').addEventListener('click', async () => {
      if (!photoState.current) return;
      const info = PhotoLab.lightAt(photoState.timePosition);
      const lines = photoState.current.palette.map((swatch, index) => {
        const hex = PhotoLab.rgbToHex(
          PhotoLab.transformColor(PhotoLab.hexToRgb(swatch.hex), photoState.sourcePosition, photoState.timePosition),
        );
        return `  --photo-color-${index + 1}: ${hex}; /* 佔 ${swatch.ratio}% */`;
      });
      const text = `:root {\n  /* ${info.name}光線下的色票 */\n${lines.join('\n')}\n}`;
      try {
        await navigator.clipboard.writeText(text);
        showToast(`已複製${info.name}色票的 CSS 變數`);
      } catch {
        showToast('複製失敗，請手動複製色碼');
      }
    });

    // app.js 登入狀態改變時通知這裡刷新歷史與補存
    document.addEventListener('palette-auth-changed', refreshSession);
    refreshSession();
  }

  document.addEventListener('DOMContentLoaded', initPhotoLab);
}
