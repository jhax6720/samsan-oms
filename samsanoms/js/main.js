import { supabase, escapeHtml, startDiscordLogin, formatDateTime, showToast } from './supabase-client.js';
import { renderSafeMarkdown, uploadCommunityMedia } from './ui-utils.js';

let authState = { authenticated: false, registered: false, is_admin: false, name: '' };
let noticesCache = [];
let praisesCache = [];

// 스크롤 등장 애니메이션 (IntersectionObserver)
let revealObserver = null;
function initRevealFor(root = document) {
  const els = Array.from(root.querySelectorAll('.reveal'));
  if (!('IntersectionObserver' in window)) {
    els.forEach((el) => el.classList.add('in-view'));
    return;
  }
  if (!revealObserver) {
    revealObserver = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('in-view');
          revealObserver.unobserve(entry.target);
        }
      });
    }, { threshold: 0.08, rootMargin: '0px 0px -30px 0px' });
  }
  els.forEach((el, idx) => {
    el.style.transitionDelay = `${Math.min(idx * 55, 220)}ms`;
    revealObserver.observe(el);
  });
}

function switchTab(tabId) {
  document.querySelectorAll('.seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === tabId));
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === tabId));
  const panel = document.getElementById(tabId);
  if (panel) {
    initRevealFor(panel);
    // 첫 화면에 바로 보이는 요소 즉시 노출 보장
    setTimeout(() => {
      panel.querySelectorAll('.reveal').forEach((el) => {
        const rect = el.getBoundingClientRect();
        if (rect.top < window.innerHeight + 60) el.classList.add('in-view');
      });
    }, 40);
  }
}

document.querySelectorAll('.seg-btn').forEach((btn) => btn.addEventListener('click', () => switchTab(btn.dataset.tab)));

// 101번 / 202번 노선도 부드러운 전환
const detailImg = document.getElementById('route-detail-img');
document.querySelectorAll('#route-map-chips .choice-chip').forEach((chip) => {
  chip.addEventListener('click', () => {
    document.querySelectorAll('#route-map-chips .choice-chip').forEach((c) => c.classList.remove('selected'));
    chip.classList.add('selected');
    detailImg.classList.add('is-switching');
    setTimeout(() => {
      detailImg.src = chip.dataset.map;
      detailImg.alt = chip.dataset.label || '상세 노선도';
      detailImg.dataset.zoomMap = chip.dataset.label || '상세 노선도';
      detailImg.classList.remove('is-switching');
    }, 140);
  });
});

// 노선도 확대 모달
const mapModal = document.getElementById('map-zoom-modal');
document.querySelectorAll('[data-zoom-map]').forEach((img) => {
  img.addEventListener('click', () => {
    document.getElementById('map-zoom-title').textContent = img.dataset.zoomMap || '노선도';
    document.getElementById('map-zoom-img').src = img.src;
    mapModal.classList.add('open');
  });
});
document.getElementById('btn-close-map-modal')?.addEventListener('click', () => mapModal.classList.remove('open'));
mapModal?.addEventListener('click', (e) => { if (e.target === mapModal) mapModal.classList.remove('open'); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') mapModal?.classList.remove('open'); });

const authBtn = document.getElementById('main-auth-btn');
authBtn.addEventListener('click', async () => {
  if (authState.authenticated) {
    if (confirm('로그아웃할까요?')) {
      await supabase.auth.signOut();
      window.location.reload();
    }
  } else {
    startDiscordLogin('main.html');
  }
});

async function initAuth() {
  const { data: { session } } = await supabase.auth.getSession();
  if (session) {
    const { data } = await supabase.rpc('rpc_get_auth_status');
    if (data) authState = data;
    authBtn.textContent = authState.name ? `${authState.name} (로그아웃)` : '로그아웃';
  }
  document.getElementById('notice-admin-editor').style.display = authState.is_admin ? 'block' : 'none';
  document.getElementById('complaint-admin-box').style.display = authState.is_admin ? 'block' : 'none';
  await Promise.all([loadNotices(), loadPraises(), authState.is_admin ? loadComplaintsAdmin() : Promise.resolve()]);
}

async function loadNotices() {
  const { data } = await supabase.rpc('rpc_get_notices');
  noticesCache = data?.notices || [];
  const box = document.getElementById('notice-list');
  if (noticesCache.length === 0) {
    box.innerHTML = `<div class="empty-box">등록된 공지사항이 없어요</div>`;
    return;
  }
  box.innerHTML = noticesCache.map((n) => `
    <div class="post-card">
      <div style="display:flex; justify-content:space-between; gap:8px; flex-wrap:wrap; margin-bottom:10px;">
        <div>
          <strong style="font-size:17px;">${escapeHtml(n.title)}</strong>
          <div style="font-size:12.5px; color:var(--text-3);">${escapeHtml(n.author_name)} · ${escapeHtml(formatDateTime(n.created_at))}</div>
        </div>
        ${authState.is_admin ? `<div style="display:flex; gap:6px;">
          <button type="button" class="btn btn-soft btn-sm" data-edit-notice="${n.id}">수정</button>
          <button type="button" class="btn btn-gray btn-sm" data-del-notice="${n.id}">삭제</button>
        </div>` : ''}
      </div>
      ${renderSafeMarkdown(n.content)}
      <div class="comment-box">
        ${(n.comments || []).map((c) => `
          <div class="comment-row">
            <div><strong>${escapeHtml(c.author_name)}</strong> <span style="color:var(--text-3); font-size:12px;">${escapeHtml(formatDateTime(c.created_at))}</span><div style="margin-top:2px;">${escapeHtml(c.content)}</div></div>
            ${c.can_delete ? `<button type="button" class="btn btn-gray btn-sm" data-del-comment="${c.id}">삭제</button>` : ''}
          </div>
        `).join('') || `<div style="font-size:13px; color:var(--text-3);">첫 댓글을 남겨보세요.</div>`}
        <div style="display:flex; gap:8px; margin-top:10px;">
          <input type="text" id="cmt-input-${n.id}" maxlength="500" placeholder="${authState.authenticated ? '댓글을 입력해 주세요' : '디스코드 로그인 후 댓글 작성 가능해요'}" />
          <button type="button" class="btn btn-whale btn-sm" data-add-comment="${n.id}" style="white-space:nowrap;">등록</button>
        </div>
      </div>
    </div>
  `).join('');

  box.querySelectorAll('[data-edit-notice]').forEach((btn) => btn.addEventListener('click', () => {
    const n = noticesCache.find((x) => String(x.id) === btn.dataset.editNotice);
    if (!n) return;
    document.getElementById('notice-edit-id').value = n.id;
    document.getElementById('notice-title').value = n.title;
    document.getElementById('notice-content').value = n.content;
    document.getElementById('notice-editor-title').textContent = '공지사항 수정 (관리자)';
    document.getElementById('btn-notice-reset').style.display = 'inline-flex';
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }));

  box.querySelectorAll('[data-del-notice]').forEach((btn) => btn.addEventListener('click', async () => {
    if (!confirm('이 공지사항을 삭제할까요?')) return;
    const { data: res } = await supabase.rpc('rpc_delete_notice', { p_id: Number(btn.dataset.delNotice) });
    if (res?.ok) { showToast('공지사항을 삭제했어요.'); await loadNotices(); }
  }));

  box.querySelectorAll('[data-add-comment]').forEach((btn) => btn.addEventListener('click', async () => {
    if (!authState.authenticated) { startDiscordLogin('main.html#tab-notices'); return; }
    const nid = Number(btn.dataset.addComment);
    const val = document.getElementById(`cmt-input-${nid}`).value.trim();
    const { data: res } = await supabase.rpc('rpc_add_notice_comment', { p_notice_id: nid, p_content: val });
    if (!res?.ok) { showToast(res?.error || '댓글 등록 실패'); return; }
    showToast('댓글을 남겼어요.');
    await loadNotices();
  }));

  box.querySelectorAll('[data-del-comment]').forEach((btn) => btn.addEventListener('click', async () => {
    if (!confirm('댓글을 삭제할까요?')) return;
    const { data: res } = await supabase.rpc('rpc_delete_notice_comment', { p_comment_id: Number(btn.dataset.delComment) });
    if (res?.ok) { showToast('댓글을 삭제했어요.'); await loadNotices(); }
  }));
}

document.getElementById('btn-upload-notice-png').addEventListener('click', () => document.getElementById('notice-png-file').click());
document.getElementById('notice-png-file').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const url = await uploadCommunityMedia(file, 'notices');
    const ta = document.getElementById('notice-content');
    ta.value += `${ta.value ? '\n' : ''}![공지이미지](${url})\n`;
    showToast('PNG 이미지를 첨부했어요.');
  } catch (err) { showToast(err.message); }
  e.target.value = '';
});

function resetNoticeForm() {
  document.getElementById('notice-edit-id').value = '';
  document.getElementById('notice-title').value = '';
  document.getElementById('notice-content').value = '';
  document.getElementById('notice-editor-title').textContent = '공지사항 작성 (관리자)';
  document.getElementById('btn-notice-reset').style.display = 'none';
}
document.getElementById('btn-notice-reset').addEventListener('click', resetNoticeForm);
document.getElementById('btn-save-notice').addEventListener('click', async () => {
  const idVal = document.getElementById('notice-edit-id').value;
  const { data: res } = await supabase.rpc('rpc_save_notice', {
    p_id: idVal ? Number(idVal) : null,
    p_title: document.getElementById('notice-title').value,
    p_content: document.getElementById('notice-content').value
  });
  if (!res?.ok) { showToast(res?.error || '저장 실패'); return; }
  showToast('공지사항을 저장했어요.');
  resetNoticeForm();
  await loadNotices();
});

async function loadPraises() {
  const { data } = await supabase.rpc('rpc_get_praises');
  praisesCache = data?.praises || [];
  const box = document.getElementById('praise-list');
  if (praisesCache.length === 0) {
    box.innerHTML = `<div class="empty-box">아직 등록된 칭찬 글이 없어요</div>`;
    return;
  }
  box.innerHTML = praisesCache.map((p) => `
    <div class="post-card">
      <div style="display:flex; justify-content:space-between; gap:8px; flex-wrap:wrap; margin-bottom:8px;">
        <div>
          <div style="display:flex; align-items:center; gap:8px;">
            <strong style="font-size:16.5px;">${escapeHtml(p.title)}</strong>
            ${p.driver_name ? `<span class="badge badge-working">${escapeHtml(p.driver_name)} 기사님</span>` : ''}
          </div>
          <div style="font-size:12.5px; color:var(--text-3);">${escapeHtml(p.author_name)} · ${escapeHtml(formatDateTime(p.created_at))}</div>
        </div>
        ${p.can_manage ? `<div style="display:flex; gap:6px;">
          <button type="button" class="btn btn-soft btn-sm" data-edit-praise="${p.id}">수정</button>
          <button type="button" class="btn btn-gray btn-sm" data-del-praise="${p.id}">삭제</button>
        </div>` : ''}
      </div>
      <p style="font-size:14.5px; color:var(--text-1); white-space:pre-line;">${escapeHtml(p.content)}</p>
    </div>
  `).join('');

  box.querySelectorAll('[data-edit-praise]').forEach((btn) => btn.addEventListener('click', () => {
    const p = praisesCache.find((x) => String(x.id) === btn.dataset.editPraise);
    if (!p) return;
    document.getElementById('praise-edit-id').value = p.id;
    document.getElementById('praise-title').value = p.title;
    document.getElementById('praise-driver').value = p.driver_name || '';
    document.getElementById('praise-content').value = p.content;
    document.getElementById('praise-editor-title').textContent = '칭찬 글 수정';
    document.getElementById('btn-praise-reset').style.display = 'inline-flex';
  }));

  box.querySelectorAll('[data-del-praise]').forEach((btn) => btn.addEventListener('click', async () => {
    if (!confirm('이 칭찬 글을 삭제할까요?')) return;
    const { data: res } = await supabase.rpc('rpc_delete_praise', { p_id: Number(btn.dataset.delPraise) });
    if (res?.ok) { showToast('삭제했어요.'); await loadPraises(); }
  }));
}

function resetPraiseForm() {
  document.getElementById('praise-edit-id').value = '';
  document.getElementById('praise-title').value = '';
  document.getElementById('praise-driver').value = '';
  document.getElementById('praise-content').value = '';
  document.getElementById('praise-editor-title').textContent = '기사님 칭찬 글 남기기';
  document.getElementById('btn-praise-reset').style.display = 'none';
}
document.getElementById('btn-praise-reset').addEventListener('click', resetPraiseForm);
document.getElementById('btn-save-praise').addEventListener('click', async () => {
  if (!authState.authenticated) { startDiscordLogin('main.html#tab-praises'); return; }
  const idVal = document.getElementById('praise-edit-id').value;
  const { data: res } = await supabase.rpc('rpc_save_praise', {
    p_id: idVal ? Number(idVal) : null,
    p_title: document.getElementById('praise-title').value,
    p_driver_name: document.getElementById('praise-driver').value,
    p_content: document.getElementById('praise-content').value
  });
  if (!res?.ok) { showToast(res?.error || '저장 실패'); return; }
  showToast('칭찬 글을 올렸어요.');
  resetPraiseForm();
  await loadPraises();
});

document.getElementById('btn-upload-comp-media').addEventListener('click', () => {
  if (!authState.authenticated) { startDiscordLogin('main.html#tab-complaints'); return; }
  document.getElementById('comp-media-file').click();
});
document.getElementById('comp-media-file').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const url = await uploadCommunityMedia(file, 'complaints');
    const ta = document.getElementById('comp-content');
    ta.value += `${ta.value ? '\n' : ''}![첨부자료](${url})\n`;
    showToast('파일을 첨부했어요.');
  } catch (err) { showToast(err.message); }
  e.target.value = '';
});

document.getElementById('btn-submit-complaint').addEventListener('click', async () => {
  if (!authState.authenticated) { startDiscordLogin('main.html#tab-complaints'); return; }
  const { data: res } = await supabase.rpc('rpc_create_complaint', {
    p_title: document.getElementById('comp-title').value,
    p_content: document.getElementById('comp-content').value
  });
  if (!res?.ok) { showToast(res?.error || '접수 실패'); return; }
  document.getElementById('comp-title').value = '';
  document.getElementById('comp-content').value = '';
  showToast('비공개 민원이 접수되었어요. 관리자만 확인할 수 있어요.');
  if (authState.is_admin) await loadComplaintsAdmin();
});

async function loadComplaintsAdmin() {
  const { data } = await supabase.rpc('rpc_get_complaints_admin');
  const list = data?.complaints || [];
  const box = document.getElementById('complaint-admin-list');
  if (list.length === 0) {
    box.innerHTML = `<div class="empty-box">접수된 민원이 없어요</div>`;
    return;
  }
  box.innerHTML = list.map((c) => `
    <div class="post-card">
      <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:8px;">
        <div>
          <strong>${escapeHtml(c.title)}</strong>
          <div style="font-size:12.5px; color:var(--text-3);">${escapeHtml(c.author_name)} (${escapeHtml(c.author_discord_id)}) · ${escapeHtml(formatDateTime(c.created_at))}</div>
        </div>
        <button type="button" class="btn btn-gray btn-sm" data-del-comp="${c.id}">삭제</button>
      </div>
      ${renderSafeMarkdown(c.content)}
    </div>
  `).join('');

  box.querySelectorAll('[data-del-comp]').forEach((btn) => btn.addEventListener('click', async () => {
    if (!confirm('이 민원을 삭제할까요?')) return;
    const { data: res } = await supabase.rpc('rpc_delete_complaint_admin', { p_id: Number(btn.dataset.delComp) });
    if (res?.ok) { showToast('민원을 삭제했어요.'); await loadComplaintsAdmin(); }
  }));
}

const hashTab = window.location.hash.replace('#', '');
if (hashTab && document.getElementById(hashTab)) {
  switchTab(hashTab);
} else {
  switchTab('tab-home');
}
initAuth();
