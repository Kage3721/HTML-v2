/* ============================================================
   光影調色實驗室（主站）
   只保留：照片調色（photo-lab.js）＋帳號＋我的作品（資料庫）。
   本檔負責：導覽、會員登入/註冊/登出、資料庫未連接提示、
   Toast 通知、GSAP 進場/捲動動畫、PWA 安裝與 Service Worker。
   ============================================================ */
if (typeof document !== 'undefined') {
  const $ = (id) => document.getElementById(id);

  const state = {
    user: null,
    csrfToken: '',
    authMode: 'login',
    dbNoticeDismissed: false,
    installPrompt: null,
    reducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  };

  /* ---------- Toast 通知 ---------- */
  let toastTimer;
  function hideToast() {
    clearTimeout(toastTimer);
    $('appToast').classList.add('d-none');
  }

  function showToast(message) {
    $('toastBody').textContent = message;
    clearTimeout(toastTimer);
    $('appToast').classList.remove('d-none');
    toastTimer = setTimeout(hideToast, 5000);
  }

  /* ---------- 後端 API（RESTful，含 CSRF token） ---------- */
  async function api(path, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (options.body) headers['Content-Type'] = 'application/json';
    if (state.csrfToken && options.method && options.method !== 'GET') {
      headers['x-csrf-token'] = state.csrfToken;
    }
    const response = await fetch(path, {
      ...options,
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
    const data = await response.json().catch(() => ({}));
    if (data.csrfToken) state.csrfToken = data.csrfToken;
    if (!response.ok) throw new Error(data.error || '發生錯誤，請稍後再試。');
    return data;
  }

  /* ---------- 會員狀態 ---------- */
  function renderAuthState() {
    const loggedIn = Boolean(state.user);
    $('currentUser').classList.toggle('d-none', !loggedIn);
    $('currentUser').textContent = loggedIn ? `你好，${state.user.username}` : '';
    $('authButton').classList.toggle('d-none', loggedIn);
    $('logoutButton').classList.toggle('d-none', !loggedIn);
    // 通知照片調色模組（photo-lab.js）刷新「我的作品」（不自動保存）
    document.dispatchEvent(new CustomEvent('palette-auth-changed', { detail: { user: state.user } }));
  }

  async function checkHealthAndSession() {
    try {
      const health = await api('/api/health');
      $('dbNotice').classList.toggle('d-none', health.database === 'connected' || state.dbNoticeDismissed);
    } catch {
      if (!state.dbNoticeDismissed) $('dbNotice').classList.remove('d-none');
    }
    try {
      const me = await api('/api/auth/me');
      state.user = me.user;
    } catch {
      state.user = null;
    }
    renderAuthState();
  }

  function setAuthMode(mode) {
    state.authMode = mode;
    $('loginTab').classList.toggle('active', mode === 'login');
    $('registerTab').classList.toggle('active', mode === 'register');
    $('authSubmit').textContent = mode === 'register' ? '註冊並登入' : '登入';
    $('authPassword').autocomplete = mode === 'register' ? 'new-password' : 'current-password';
    $('authError').classList.add('d-none');
  }

  function openAuthModal() {
    const authModal = $('authModal');
    if (typeof authModal.showModal === 'function') {
      if (!authModal.open) authModal.showModal();
    } else {
      authModal.setAttribute('open', '');
    }
  }

  /* ---------- PWA：Service Worker 與安裝到主畫面 ---------- */
  function initPwa() {
    if ('serviceWorker' in navigator) {
      // 已有舊 SW 控制頁面時，新版接管（controllerchange）代表剛更新：
      // 自動重新整理一次，讓整頁 HTML/JS/CSS 都是同一新版本，不需使用者按 Ctrl+F5。
      const hadController = Boolean(navigator.serviceWorker.controller);
      let reloadingForUpdate = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (!hadController || reloadingForUpdate) return;
        reloadingForUpdate = true;
        window.location.reload();
      });
      navigator.serviceWorker.register('/sw.js')
        .then((registration) => registration.update())
        .catch(() => {
          // 註冊失敗不影響網站功能（例如非 HTTPS 環境）
        });
    }
    window.addEventListener('beforeinstallprompt', (event) => {
      event.preventDefault();
      state.installPrompt = event;
      $('installButton').classList.remove('d-none');
    });
    $('installButton').addEventListener('click', async () => {
      if (!state.installPrompt) return;
      state.installPrompt.prompt();
      const choice = await state.installPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        $('installButton').classList.add('d-none');
        showToast('已安裝到主畫面，之後像 App 一樣打開');
      }
      state.installPrompt = null;
    });
    window.addEventListener('appinstalled', () => {
      $('installButton').classList.add('d-none');
    });
  }

  /* ---------- 導覽列（手機選單開合） ---------- */
  function bindPageControls() {
    const toggle = document.querySelector('.navbar-toggler');
    const nav = $('mainNav');
    function setNavOpen(open) {
      nav.classList.toggle('open', open);
      toggle.setAttribute('aria-expanded', String(open));
    }
    toggle.addEventListener('click', () => setNavOpen(!nav.classList.contains('open')));
    nav.addEventListener('click', (event) => {
      if (event.target.closest('a, button')) setNavOpen(false);
    });
    $('closeToast').addEventListener('click', hideToast);
  }

  /* ---------- GSAP 動畫（本機載入；減少動態時停用） ---------- */
  let motionContext;
  function updateAnimations() {
    motionContext?.revert();
    motionContext = null;
    if (state.reducedMotion || !window.gsap || !window.ScrollTrigger) return;
    gsap.registerPlugin(ScrollTrigger);
    motionContext = gsap.context(() => {
      gsap.from('.hero-animate', { y: 24, opacity: 0, duration: 0.65, stagger: 0.1, ease: 'power2.out' });
      gsap.to('.parallax-layer', {
        y: (index) => [160, -110, 70][index],
        scrollTrigger: { trigger: '.hero', start: 'top top', end: 'bottom top', scrub: true },
      });
      document.querySelectorAll('.reveal').forEach((element) => {
        gsap.from(element, {
          y: 44, opacity: 0, duration: 0.75, ease: 'power2.out',
          scrollTrigger: { trigger: element, start: 'top 92%', once: true },
        });
      });
    });
  }

  function setReducedMotion(on) {
    state.reducedMotion = on;
    document.body.classList.toggle('reduced-motion', on);
    $('motionToggle').textContent = `減少動態：${on ? '開' : '關'}`;
    updateAnimations();
  }

  /* ---------- 事件綁定與初始化 ---------- */
  let initialized = false;
  function init() {
    if (initialized) return;
    initialized = true;

    $('dbNoticeDismiss').addEventListener('click', () => {
      state.dbNoticeDismissed = true;
      $('dbNotice').classList.add('d-none');
    });
    $('motionToggle').addEventListener('click', () => setReducedMotion(!state.reducedMotion));

    // 會員：註冊 / 登入 / 登出
    const authModal = $('authModal');
    $('closeAuth').addEventListener('click', () => authModal.close());
    authModal.addEventListener('click', (event) => {
      if (event.target === authModal) authModal.close();
    });
    $('authButton').addEventListener('click', openAuthModal);
    $('loginTab').addEventListener('click', () => setAuthMode('login'));
    $('registerTab').addEventListener('click', () => setAuthMode('register'));
    $('authForm').addEventListener('submit', async (event) => {
      event.preventDefault();
      const errorBox = $('authError');
      errorBox.classList.add('d-none');
      try {
        if (!state.csrfToken) await api('/api/csrf-token');
        const payload = {
          username: $('authUsername').value.trim(),
          password: $('authPassword').value,
        };
        const data = await api(`/api/auth/${state.authMode}`, { method: 'POST', body: payload });
        state.user = data.user;
        renderAuthState();
        authModal.close();
        showToast(state.authMode === 'register' ? '註冊成功，歡迎加入！' : '登入成功！');
      } catch (error) {
        errorBox.textContent = error.message;
        errorBox.classList.remove('d-none');
      }
    });
    $('logoutButton').addEventListener('click', async () => {
      try {
        await api('/api/auth/logout', { method: 'POST', body: {} });
        state.user = null;
        state.csrfToken = '';
        renderAuthState();
        showToast('已登出');
      } catch (error) { showToast(error.message); }
    });

    initPwa();
    bindPageControls();
    setReducedMotion(state.reducedMotion);
    checkHealthAndSession();
  }

  // 供 admin.js 共用：API（含 CSRF）、目前使用者、Toast
  window.PaletteLabAuth = { api, showToast, getUser: () => state.user };

  document.addEventListener('DOMContentLoaded', init);
}
