/**
 * 保存行為回歸測試（4.0.3）。
 * 背景：Kai 實測發現沒按保存就自動存入「我的作品」，且保存按鈕白字白底看不見。
 * 本測試確保：只有按「儲存到我的作品」才寫入資料庫（分析/拖滑桿/修正光線/登入
 * 都不自動保存）、未保存提示存在、保存按鈕文字常時可見。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const photoLab = readFileSync(new URL('../public/js/photo-lab.js', import.meta.url), 'utf8');
const styleCss = readFileSync(new URL('../public/css/style.css', import.meta.url), 'utf8');
const indexHtml = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');

// saveCurrentAnalysis 只能被保存按鈕呼叫（定義 1 處 + 按鈕呼叫 1 處）
const saveCalls = photoLab.match(/saveCurrentAnalysis\(\)/g) || [];
assert.equal(saveCalls.length, 2, 'saveCurrentAnalysis 只應有定義與保存按鈕呼叫兩處');
const clickBlock = photoLab.slice(photoLab.indexOf("$('photoSaveWork').addEventListener"));
assert.ok(clickBlock.includes('saveCurrentAnalysis()'), '保存按鈕呼叫 saveCurrentAnalysis');

// 寫入 API（POST 建立 / PATCH 更新）只出現在 saveCurrentAnalysis 內
const saveFnStart = photoLab.indexOf('async function saveCurrentAnalysis()');
const saveFnEnd = photoLab.indexOf('// 「我的作品」動態內容', saveFnStart);
const outsideSaveFn = photoLab.slice(0, saveFnStart) + photoLab.slice(saveFnEnd);
assert.ok(!outsideSaveFn.includes("method: 'POST'"), '保存函式外不可有 POST 寫入');
assert.ok(!outsideSaveFn.includes("method: 'PATCH'"), '保存函式外不可有 PATCH 寫入（滑桿/光線修正不自動更新）');
console.log('✓ only the save button writes to the database');

// 未保存提示狀態
for (const text of ['尚未保存', '有未保存的變更', '按「儲存到我的作品」才會']) {
  assert.ok(photoLab.includes(text), `photo-lab.js 應有未保存提示：${text}`);
}
assert.ok(!indexHtml.includes('登入並存入資料庫'), '登入按鈕不可宣稱登入即存入');
console.log('✓ unsaved-state prompts present');

// 保存按鈕文字常時可見：btn-success 必須有深色底 + 白字（不可白字透明底）
const btnSuccess = styleCss.match(/\.btn-success\s*\{([^}]*)\}/);
assert.ok(btnSuccess, 'style.css 應定義 .btn-success');
assert.ok(/color:\s*#fff/i.test(btnSuccess[1]), '.btn-success 文字為白色');
assert.ok(/background:\s*#[0-9a-f]{6}/i.test(btnSuccess[1]), '.btn-success 有實色背景');
assert.ok(indexHtml.includes('id="photoSaveWork"') && indexHtml.includes('儲存到我的作品'),
  '保存按鈕文字存在於 HTML');
console.log('✓ save button text always visible (solid background + white text)');

console.log('save-behavior tests passed');
