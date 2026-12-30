/* ============================================================
   VueJS 動態內容（老師基本要求：VueJS 連結伺服器端資料庫）
   - 「我的作品」列表：Vue app 以 v-for 等價的 render 函式渲染
     GET /api/photo-analyses 從 MongoDB 回傳的作品資料，
     重新開啟／刪除經 Vue 事件回到 photo-lab.js 呼叫 RESTful API。
   - 色票列：Vue app 渲染分析出的色票，滑桿改變光線時即時更新。
   用 render 函式（h）而非模板字串編譯，維持 CSP script-src 'self'
   不需 unsafe-eval；Vue 本體為本機檔案 vendor/vue.global.prod.js，
   離線與攜帶版皆可運作。
   ============================================================ */
if (typeof document !== 'undefined' && typeof Vue !== 'undefined') {
  const { createApp, h, reactive } = Vue;

  /* ---------- 色票列 Vue app ---------- */
  const paletteState = reactive({ items: [] });
  let paletteCopyHandler = null;

  const paletteApp = createApp({
    setup() {
      return () => paletteState.items.map((item) => h('button', {
        type: 'button',
        class: 'photo-swatch action-button',
        title: '點我複製目前光線下的色碼',
        key: `${item.originalHex}-${item.ratio}`,
        onClick: () => { if (paletteCopyHandler) paletteCopyHandler(item.nowHex); },
      }, [
        h('span', { class: 'photo-swatch-block', style: { background: item.nowHex } }),
        h('strong', item.nowHex.toUpperCase()),
        h('span', { class: 'photo-swatch-meta' },
          `原色 ${item.originalHex.toUpperCase()}・佔 ${item.ratio}%`),
        h('span', { class: 'photo-swatch-bar' }, [
          h('span', {
            style: {
              width: `${Math.max(2, item.ratio)}%`,
              background: item.nowHex,
              display: 'block',
              height: '100%',
            },
          }),
        ]),
      ]));
    },
  });

  /* ---------- 我的作品 Vue app（資料來自伺服器端 MongoDB API） ---------- */
  const worksState = reactive({ works: [], timeLights: [] });
  let worksHandlers = { onOpen: null, onDelete: null };

  function workCard(analysis) {
    const sourceName = (worksState.timeLights[analysis.sourceTimeIndex ?? 2] || {}).name || '';
    const targetName = (worksState.timeLights[analysis.lastTimeIndex ?? 2] || {}).name || '';
    const when = new Date(analysis.createdAt).toLocaleString('zh-TW');
    const figures = [];
    const previewSrc = analysis.previewThumbnail || analysis.thumbnail;
    if (previewSrc) {
      figures.push(h('figure', { class: 'photo-history-figure photo-history-figure-main' }, [
        h('img', {
          src: previewSrc,
          alt: `調色後預覽圖：${analysis.imageName}`,
          class: 'photo-history-thumb',
        }),
        h('figcaption', '調色後'),
      ]));
      if (analysis.thumbnail && analysis.previewThumbnail) {
        figures.push(h('figure', { class: 'photo-history-figure' }, [
          h('img', {
            src: analysis.thumbnail,
            alt: `原圖：${analysis.imageName}`,
            class: 'photo-history-thumb',
          }),
          h('figcaption', '原圖'),
        ]));
      }
    }
    return h('div', { class: 'col-md-6 col-xl-4', key: analysis.id }, [
      h('article', { class: 'card photo-history-card work-card-enter' }, [
        figures.length ? h('div', { class: 'photo-history-figures' }, figures) : null,
        h('div', { class: 'photo-history-strip' },
          analysis.palette.map((swatch) => h('span', {
            key: swatch.hex,
            style: { background: swatch.hex, flexGrow: String(Math.max(1, swatch.ratio)) },
            title: `${swatch.hex.toUpperCase()}・${swatch.ratio}%`,
          }))),
        h('div', { class: 'card-body' }, [
          h('h3', { class: 'h6 fw-bold' }, analysis.imageName),
          h('p', { class: 'small text-muted' },
            `${analysis.palette.length} 色・原圖${sourceName}→${targetName}・${analysis.imageWidth} × ${analysis.imageHeight}px・${when}`),
          h('div', { class: 'd-flex flex-wrap gap-2' }, [
            h('button', {
              type: 'button',
              class: 'btn btn-primary btn-sm action-button',
              onClick: () => { if (worksHandlers.onOpen) worksHandlers.onOpen(analysis); },
            }, '重新開啟'),
            h('button', {
              type: 'button',
              class: 'btn btn-outline-danger btn-sm action-button',
              onClick: () => { if (worksHandlers.onDelete) worksHandlers.onDelete(analysis); },
            }, '刪除'),
          ]),
        ]),
      ]),
    ]);
  }

  const worksApp = createApp({
    setup() {
      return () => worksState.works.map(workCard);
    },
  });

  /* ---------- 資料庫統計 Vue app（公開唯讀，來自 GET /api/stats） ---------- */
  const statsState = reactive({ database: 'loading', userCount: null, workCount: null });
  const statsApp = createApp({
    setup() {
      return () => {
        const connected = statsState.database === 'connected';
        const cards = [
          ['資料庫狀態', statsState.database === 'loading' ? '讀取中…' : connected ? '✅ MongoDB 已連接' : '⚠️ 尚未連接'],
          ['帳號總數（users 資料表）', connected ? String(statsState.userCount) : '–'],
          ['作品總數（photoanalyses 資料表）', connected ? String(statsState.workCount) : '–'],
        ];
        return cards.map(([label, value]) => h('div', { class: 'col-md-4', key: label }, [
          h('div', { class: 'card lab-card text-center h-100 db-stat-card' }, [
            h('div', { class: 'card-body' }, [
              h('div', { class: 'admin-stat-number' }, value),
              h('div', { class: 'small text-muted' }, label),
            ]),
          ]),
        ]));
      };
    },
  });

  function mountVueDynamic() {
    const paletteEl = document.getElementById('photoPalette');
    if (paletteEl) paletteApp.mount(paletteEl);
    const worksEl = document.getElementById('photoHistoryList');
    if (worksEl) worksApp.mount(worksEl);
    const statsEl = document.getElementById('dbStats');
    if (statsEl) statsApp.mount(statsEl);
  }

  // 供 photo-lab.js 餵資料：色票與作品列表都走 Vue 資料流渲染
  window.PaletteVue = {
    setPalette(items, onCopy) {
      paletteState.items = items;
      paletteCopyHandler = onCopy;
    },
    setStats(stats) {
      statsState.database = stats.database;
      statsState.userCount = stats.userCount;
      statsState.workCount = stats.workCount;
    },
    setWorks(works, timeLights, handlers) {
      worksState.works = works;
      worksState.timeLights = timeLights;
      worksHandlers = handlers;
    },
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mountVueDynamic);
  } else {
    mountVueDynamic();
  }
}
