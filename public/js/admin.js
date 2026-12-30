/* ============================================================
   光影調色實驗室 — 管理員面板
   只有 role=admin 的帳號看得到入口；後端 API 另外用 requireAdmin 把關，
   一般使用者即使手動打 API 也會收到 403。
   密碼只存 bcrypt 雜湊，管理員也看不到任何人的原密碼。
   ============================================================ */
if (typeof document !== 'undefined') {
  const $ = (id) => document.getElementById(id);
  const TIME_NAMES = ['清晨', '早晨', '中午', '午後', '夕陽', '夜晚'];
  let allUsers = [];
  let allWorks = [];

  function escapeHtml(text) {
    return String(text ?? '').replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[ch]));
  }

  function formatDate(value) {
    if (!value) return '';
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('zh-TW');
  }

  function setMessage(text) {
    const box = $('adminMessage');
    box.textContent = text || '';
    box.classList.toggle('d-none', !text);
  }

  function renderUsers(users, currentUserId) {
    $('adminUserList').innerHTML = users.map((user) => {
      const isSelf = user.id === currentUserId;
      return `<tr>
        <td>${escapeHtml(user.username)}</td>
        <td>${user.role === 'admin' ? '🛡️ 管理員' : '一般使用者'}</td>
        <td>${escapeHtml(formatDate(user.createdAt))}</td>
        <td>${user.worksCount}</td>
        <td>${isSelf
          ? '<span class="text-muted small">目前登入中</span>'
          : `<button class="btn btn-outline-danger btn-sm action-button" type="button" data-delete-user="${user.id}" data-username="${escapeHtml(user.username)}">刪除帳號</button>`}</td>
      </tr>`;
    }).join('') || '<tr><td colspan="5" class="text-muted">目前沒有帳號。</td></tr>';
  }

  function renderWorks(works) {
    $('adminWorkList').innerHTML = works.map((work) => {
      const img = work.previewThumbnail || work.thumbnail;
      const palette = (work.palette || []).map((swatch) => (
        `<span class="admin-swatch" title="${escapeHtml(swatch.hex)} ${swatch.ratio}%"></span>`
      )).join('');
      return `<div class="col-md-6 col-lg-4">
        <div class="card lab-card h-100">
          ${img ? `<img class="card-img-top admin-work-img" src="${img}" alt="作品預覽圖">` : ''}
          <div class="card-body">
            <h4 class="h6 fw-bold">${escapeHtml(work.imageName)}</h4>
            <p class="small text-muted mb-1">屬於誰：${escapeHtml(work.owner ? work.owner.username : '已刪除帳號')}</p>
            ${work.thumbnail ? `<p class="small text-muted mb-1">原圖：<img class="admin-original-thumb" src="${work.thumbnail}" alt="原圖縮圖"></p>` : ''}
            <p class="small text-muted mb-1">上面大圖是調色後的成品圖</p>
            <p class="small text-muted mb-2">原圖光線：${TIME_NAMES[work.sourceTimeIndex ?? 2] || ''} → 保存時調到：${TIME_NAMES[work.lastTimeIndex] || ''}・${escapeHtml(formatDate(work.createdAt))}</p>
            <div class="admin-palette mb-3">${palette}</div>
            <button class="btn btn-outline-danger btn-sm action-button" type="button" data-delete-work="${work.id}" data-workname="${escapeHtml(work.imageName)}">刪除這件作品</button>
          </div>
        </div>
      </div>`;
    }).join('') || '<p class="text-muted">目前沒有任何作品。</p>';
    // 色票底色用 JS 設定，避免 inline style
    document.querySelectorAll('#adminWorkList .admin-swatch').forEach((el, index) => {
      const flat = works.flatMap((work) => work.palette || []);
      if (flat[index]) el.style.backgroundColor = flat[index].hex;
    });
  }

  function renderFiltered() {
    const auth = window.PaletteLabAuth;
    const userKeyword = $('adminUserSearch').value.trim().toLowerCase();
    const workKeyword = $('adminWorkSearch').value.trim().toLowerCase();
    const users = allUsers.filter((user) => !userKeyword
      || user.username.toLowerCase().includes(userKeyword));
    const works = allWorks.filter((work) => !workKeyword
      || work.imageName.toLowerCase().includes(workKeyword)
      || (work.owner && work.owner.username.toLowerCase().includes(workKeyword)));
    renderUsers(users, auth?.getUser()?.id);
    renderWorks(works);
    $('adminUserCount').textContent = userKeyword
      ? `搜尋結果：${users.length} 個帳號（全部 ${allUsers.length} 個）`
      : `全部共 ${allUsers.length} 個帳號`;
    $('adminWorkCount').textContent = workKeyword
      ? `搜尋結果：${works.length} 件作品（全部 ${allWorks.length} 件）`
      : `全部共 ${allWorks.length} 件作品`;
  }

  async function loadAdminData() {
    const auth = window.PaletteLabAuth;
    if (!auth) return;
    try {
      setMessage('載入管理資料中…');
      const [usersData, worksData, health] = await Promise.all([
        auth.api('/api/admin/users'),
        auth.api('/api/admin/works'),
        auth.api('/api/health').catch(() => null),
      ]);
      allUsers = usersData.users;
      allWorks = worksData.works;
      $('adminStatUsers').textContent = String(allUsers.length);
      $('adminStatWorks').textContent = String(allWorks.length);
      $('adminStatDb').textContent = health && health.database === 'connected' ? '✅ 已連接' : '⚠️ 未連接';
      renderFiltered();
      setMessage(`載入完成：共 ${allUsers.length} 個帳號、${allWorks.length} 件作品。`);
    } catch (error) {
      $('adminStatDb').textContent = '⚠️ 未連接';
      setMessage(`載入失敗：${error.message}`);
    }
  }

  function syncAdminVisibility(user) {
    const isAdmin = Boolean(user && user.role === 'admin');
    $('adminNavItem').classList.toggle('d-none', !isAdmin);
    $('adminPanel').classList.toggle('d-none', !isAdmin);
    if (isAdmin) loadAdminData();
  }

  document.addEventListener('palette-auth-changed', (event) => {
    syncAdminVisibility(event.detail?.user || window.PaletteLabAuth?.getUser());
  });

  document.addEventListener('DOMContentLoaded', () => {
    $('adminRefresh').addEventListener('click', loadAdminData);
    $('adminUserSearch').addEventListener('input', renderFiltered);
    $('adminWorkSearch').addEventListener('input', renderFiltered);
    $('adminPanel').addEventListener('click', async (event) => {
      const auth = window.PaletteLabAuth;
      if (!auth) return;
      const userButton = event.target.closest('[data-delete-user]');
      const workButton = event.target.closest('[data-delete-work]');
      try {
        if (userButton) {
          const name = userButton.dataset.username;
          if (!window.confirm(`確定要刪除帳號「${name}」嗎？他的所有作品也會一起刪除，無法復原。`)) return;
          if (!window.confirm(`再確認一次：真的刪除「${name}」和他的全部作品？`)) return;
          const data = await auth.api(`/api/admin/users/${userButton.dataset.deleteUser}`, { method: 'DELETE' });
          auth.showToast(data.message);
          await loadAdminData();
        } else if (workButton) {
          const name = workButton.dataset.workname;
          if (!window.confirm(`確定要刪除作品「${name}」嗎？無法復原。`)) return;
          const data = await auth.api(`/api/admin/works/${workButton.dataset.deleteWork}`, { method: 'DELETE' });
          auth.showToast(data.message);
          await loadAdminData();
        }
      } catch (error) {
        auth.showToast(error.message);
      }
    });
    // 頁面載入時若已登入且是管理員（app.js 會先 dispatch，這裡再同步一次保險）
    syncAdminVisibility(window.PaletteLabAuth?.getUser());
  });
}
