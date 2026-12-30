/**
 * Service Worker 更新流程回歸測試。
 * 背景：曾發生新 HTML 配舊 JS（SW stale-while-revalidate 先給舊 app.js），
 * 舊 JS 綁不到已移除的元素而中斷初始化，功能失效、要 Ctrl+F5 才恢復。
 * 本測試確保：程式外殼 network-first、新版立即接管、舊快取清除、版本號一致。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const swSource = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
const indexHtml = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const appJs = readFileSync(new URL('../public/js/app.js', import.meta.url), 'utf8');

// 版本一致：CACHE_NAME vN 必須與 index.html 的 ?v=N 相同，避免混版
const cacheVersion = swSource.match(/palette-lab-shell-v(\d+)/)[1];
assert.ok(indexHtml.includes(`css/style.css?v=${cacheVersion}`), 'CSS 版本號與 SW 快取版本一致');
assert.ok(indexHtml.includes(`js/app.js?v=${cacheVersion}`), 'JS 版本號與 SW 快取版本一致');
assert.ok(swSource.includes(`/js/app.js?v=${cacheVersion}`), 'SW 預快取清單含同版本 JS');
console.log(`✓ version consistency: shell v${cacheVersion}`);

// 頁面端：新版 SW 接管後自動重新整理一次（且首次安裝不重整）
assert.ok(appJs.includes("addEventListener('controllerchange'"), 'app.js 監聽 controllerchange');
assert.ok(appJs.includes('hadController'), '首次安裝不觸發自動重新整理');
assert.ok(appJs.includes('reloadingForUpdate'), '自動重新整理只做一次');
console.log('✓ controllerchange auto-reload once on update');

// 主站只保留照片調色＋帳號＋我的作品：舊球體/工具/作品牆區塊與綁定必須消失
for (const gone of ['sphereCanvas', 'id="lab"', 'id="material"', 'id="gradient"', 'id="recipe"',
  'id="examples"', 'id="projects"', 'id="wall"', '公開作品牆', '球體調色']) {
  assert.ok(!indexHtml.includes(gone), `index.html 不應再包含 ${gone}`);
}
for (const gone of ['drawSphere', 'mixAutoButton', 'loadWall', 'loadProjects', '/api/projects']) {
  assert.ok(!appJs.includes(gone), `app.js 不應再包含 ${gone}`);
}
for (const kept of ['id="photoLab"', 'id="photoSaveWork"', 'id="myWorks"', 'id="authButton"']) {
  assert.ok(indexHtml.includes(kept), `index.html 應保留 ${kept}`);
}
assert.ok(!/\son\w+=/.test(indexHtml), 'index.html 無 inline 事件處理器');
console.log('✓ main site keeps only photo colour tool, account and my works');

// ---- 以 vm 模擬 Service Worker 環境 ----
const handlers = {};
const cacheStore = new Map(); // url -> response
let skipWaitingCalled = false;
let claimCalled = false;
let networkDown = false;

class FakeRequest {
  constructor(url, options = {}) {
    this.url = new URL(url, 'http://localhost:3000').href;
    this.method = options.method || 'GET';
    this.mode = options.mode || 'cors';
    this.cache = options.cache;
  }
}
const fakeResponse = (body) => ({
  ok: true,
  body,
  clone() { return fakeResponse(body); },
});
const cacheApi = {
  async open() {
    return {
      async addAll(requests) {
        requests.forEach((req) => {
          assert.equal(req.cache, 'reload', '預快取必須繞過 HTTP 快取抓最新版');
          cacheStore.set(req.url, fakeResponse(`fresh:${req.url}`));
        });
      },
      async put(request, response) { cacheStore.set(request.url, response); },
    };
  },
  async keys() { return ['palette-lab-shell-v5', `palette-lab-shell-v${cacheVersion}`]; },
  async delete(key) { cacheStore.set(`deleted:${key}`, true); return true; },
  async match(request) {
    const url = typeof request === 'string'
      ? new URL(request, 'http://localhost:3000').href : request.url;
    return cacheStore.get(url);
  },
};
const sandbox = {
  console,
  URL,
  Request: FakeRequest,
  caches: cacheApi,
  fetch: async (request) => {
    if (networkDown) throw new Error('offline');
    return fakeResponse(`network:${request.url}`);
  },
  self: null,
};
sandbox.self = {
  location: { origin: 'http://localhost:3000' },
  addEventListener: (type, fn) => { handlers[type] = fn; },
  skipWaiting: async () => { skipWaitingCalled = true; },
  clients: { claim: async () => { claimCalled = true; } },
};
vm.createContext(sandbox);
vm.runInContext(swSource, sandbox);

const fireLifecycle = async (type) => {
  let promise;
  handlers[type]({ waitUntil: (p) => { promise = p; } });
  await promise;
};
await fireLifecycle('install');
assert.ok(skipWaitingCalled, 'install 後 skipWaiting 立即接管');
await fireLifecycle('activate');
assert.ok(claimCalled, 'activate 後 clients.claim');
assert.ok(cacheStore.get('deleted:palette-lab-shell-v5'), '舊版快取被清除');
console.log('✓ install skipWaiting; activate claims clients and deletes old caches');

const fireFetch = async (request) => {
  let responded;
  handlers.fetch({ request, respondWith: (p) => { responded = p; } });
  return responded ? responded : null;
};

// 快取裡有舊 JS 時，fetch 仍必須先走網路拿新版（本次 bug 的核心）
cacheStore.set(`http://localhost:3000/js/app.js?v=${cacheVersion}`, fakeResponse('STALE'));
const jsResponse = await fireFetch(new FakeRequest(`/js/app.js?v=${cacheVersion}`));
assert.ok(jsResponse.body.startsWith('network:'), 'app.js network-first，不先給舊快取');
const navResponse = await fireFetch(new FakeRequest('/', { mode: 'navigate' }));
assert.ok(navResponse.body.startsWith('network:'), '頁面導覽 network-first');
console.log('✓ shell code is network-first (no stale JS mixing)');

// 離線時回退快取，介面仍可開啟
networkDown = true;
// 本機框架必須與主站同時安裝，斷網後介面與動畫仍可使用。
const vendors = [
  'vendor/bootstrap.min.css',
  'vendor/bootstrap.bundle.min.js',
  'vendor/gsap.min.js',
  'vendor/ScrollTrigger.min.js',
  'vendor/vue.global.prod.js',
];
for (const path of vendors) {
  assert.ok(indexHtml.includes(`"${path}"`), `HTML 使用相對路徑載入 ${path}`);
  assert.ok(readFileSync(new URL(`../public/${path}`, import.meta.url)).length, `本機有 ${path}`);
  const response = await fireFetch(new FakeRequest(`/${path}`));
  assert.ok(response?.ok, `離線時可從快取載入 ${path}`);
}
assert.doesNotMatch(indexHtml, /<(?:script|link)\b[^>]*(?:src|href)=["'](?:https?:)?\/\//i);
console.log('✓ Bootstrap, GSAP, ScrollTrigger and VueJS loaded locally and available offline');

// VueJS 動態內容：本機 Vue、作品/色票走 Vue 資料流、無 inline 處理器
const vueDynamic = readFileSync(new URL('../public/js/vue-dynamic.js', import.meta.url), 'utf8');
const photoLabJs = readFileSync(new URL('../public/js/photo-lab.js', import.meta.url), 'utf8');
assert.ok(indexHtml.includes('js/vue-dynamic.js?v=' + cacheVersion), 'HTML 載入同版本 vue-dynamic.js');
assert.ok(swSource.includes('/vendor/vue.global.prod.js'), 'SW 預快取含本機 VueJS');
assert.ok(vueDynamic.includes('createApp') && vueDynamic.includes('PaletteVue'), 'Vue app 與資料流介面存在');
assert.ok(vueDynamic.includes('worksState.works.map'), '我的作品列表由 Vue 渲染');
assert.ok(photoLabJs.includes("api('/api/photo-analyses')"), '作品資料經 API 連結伺服器端資料庫');
assert.ok(photoLabJs.includes('window.PaletteVue.setWorks'), '保存/載入後列表更新走 Vue');
assert.ok(photoLabJs.includes('window.PaletteVue.setPalette'), '色票渲染走 Vue');
assert.ok(!/\son\w+=/.test(vueDynamic), 'vue-dynamic 無 inline 事件處理器');
console.log('✓ VueJS dynamic content renders works and palette from database API');

const offlineResponse = await fireFetch(new FakeRequest(`/js/app.js?v=${cacheVersion}`));
assert.ok(offlineResponse, '離線時回退快取 JS');
networkDown = false;

// API 不攔截
const apiResult = await fireFetch(new FakeRequest('/api/health'));
assert.equal(apiResult, null, 'API 請求不進 SW 快取邏輯');
console.log('✓ offline fallback works; API untouched');

console.log('All SW update tests passed.');
