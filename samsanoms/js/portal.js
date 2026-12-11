import {
  supabase, ROUTE_GUIDE, escapeHtml, getSafeImageUrl, avatarImgTag,
  bindAvatarFallbacks, startDiscordLogin, isProbationEmployee, calculatePay,
  resizeImageFile, resizeReportPhoto, formatTime, formatMinutes, showToast
} from './supabase-client.js';
import { getNextPaydayInfo } from './ui-utils.js';

const RANDOM_PREFIXES = [
  '우리 회사의 중심,', '밤에서 빛나는 별,', '햇살보다 반짝이는,', '삼산의 든든한 버팀목,',
  '오늘도 도로 위의 주인공,', '승객들의 하루를 여는,', '가장 믿음직한 핸들,', '삼산여객의 자부심,',
  '바닷바람보다 상쾌한,', '언제나 완벽한 정시 운행,', '월송과 삼산을 잇는 다리,', '안전 운행의 아이콘,',
  '모두가 기다리는 베스트 드라이버,', '흔들림 없는 프로 드라이버,', '최고의 컨디션으로 출발하는,'
];
const pickedPrefix = RANDOM_PREFIXES[Math.floor(Math.random() * RANDOM_PREFIXES.length)];

let currentEmp = null;
let activeSession = null;
let todayDispatches = [];
let selectedRoute = '101번';
let selectedDirection = '월송 방면';
let editMode = 'CHANGE';
let isBusy = false;
let autoTimer = null;

const PREF_KEY = 'samsan_portal_prefs';
function getPrefs() {
  try { return { randomMsg: true, autoRefresh: true, ...JSON.parse(localStorage.getItem(PREF_KEY) || '{}') }; }
  catch { return { randomMsg: true, autoRefresh: true }; }
}
function savePrefs(p) { localStorage.setItem(PREF_KEY, JSON.stringify(p)); }

bindAvatarFallbacks(document);

const sb = document.getElementById('emp-sidebar');
const sbOv = document.getElementById('sb-overlay');
const closeSb = () => { sb.classList.remove('open'); sbOv.classList.remove('open'); };
document.getElementById('btn-sb-open').addEventListener('click', () => { sb.classList.add('open'); sbOv.classList.add('open'); });
sbOv.addEventListener('click', closeSb);

const VIEWS = ['view-hub','view-dispatch','view-trips','view-reports','view-training','view-ranking','view-payroll','view-profile','view-settings'];
function openView(viewId) {
  VIEWS.forEach((id) => { document.getElementById(id).style.display = id === viewId ? 'block' : 'none'; });
  document.querySelectorAll('.sb-item[data-view]').forEach((b) => b.classList.toggle('active', b.dataset.view === viewId));
  closeSb();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

document.querySelectorAll('.sb-item[data-view]').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (btn.dataset.view === 'view-dispatch' && !activeSession) {
      showToast('먼저 출근한 뒤에 배차를 등록해 주세요.');
      return;
    }
    openView(btn.dataset.view);
  });
});

document.getElementById('tri-trips').addEventListener('click', () => openView('view-payroll'));

function showGate({ title, desc = '', discordId = null, leaveEndDate = null, isLeave = false, isAdmin = false, showLogin = false, showLogout = false }) {
  const appEl = document.getElementById('portal-app');
  const wrapEl = document.getElementById('portal-gate-wrap');
  appEl.classList.add('is-hidden');
  appEl.style.display = '';
  wrapEl.classList.remove('is-hidden');
  wrapEl.style.display = '';

  const gate = document.getElementById('portal-gate');
  gate.innerHTML = `
    ${isLeave ? '<div style="margin-bottom:12px;"><span class="badge badge-leave">휴직</span></div>' : ''}
    <h1>${escapeHtml(title)}</h1>
    ${isLeave ? `<div class="id-copy-box" style="justify-content:center; margin-top:14px;"><span>종료: ${escapeHtml(leaveEndDate || '미정')}</span></div>` : ''}
    ${desc ? `<p>${escapeHtml(desc)}</p>` : ''}
    ${discordId ? `<div class="id-copy-box"><span>내 Discord ID: ${escapeHtml(discordId)}</span><button type="button" class="btn btn-soft btn-sm" id="btn-copy-did">복사</button></div>` : ''}
    <div style="display:flex; flex-direction:column; gap:8px;">
      ${isAdmin ? '<a href="admin.html" class="btn btn-whale btn-full" style="text-decoration:none;">관리자 포털로 이동</a>' : ''}
      ${showLogin ? '<button type="button" class="btn btn-discord btn-full" id="btn-gate-login">디스코드로 로그인할게요</button>' : ''}
      ${showLogout ? '<button type="button" class="btn btn-gray btn-full" id="btn-gate-logout">다른 계정으로 로그인할게요</button>' : ''}
      <a href="index.html?home=1" class="btn btn-soft btn-full" style="text-decoration:none;">처음으로 돌아갈게요</a>
    </div>
  `;
  gate.querySelector('#btn-copy-did')?.addEventListener('click', async () => { await navigator.clipboard.writeText(discordId); showToast('복사했어요.'); });
  gate.querySelector('#btn-gate-login')?.addEventListener('click', () => startDiscordLogin('portal.html'));
  gate.querySelector('#btn-gate-logout')?.addEventListener('click', async () => { await supabase.auth.signOut(); startDiscordLogin('portal.html'); });
}

function askConfirm({ title, desc = '', okText = '네, 할게요', danger = false }) {
  return new Promise((resolve) => {
    const m = document.getElementById('confirm-modal');
    const ok = document.getElementById('confirm-ok');
    const no = document.getElementById('confirm-cancel');
    document.getElementById('confirm-title').textContent = title;
    const d = document.getElementById('confirm-desc');
    d.textContent = desc; d.style.display = desc ? 'block' : 'none';
    ok.textContent = okText; ok.className = `btn ${danger ? 'btn-danger' : 'btn-whale'}`; ok.style.flex = '2';
    m.classList.add('open');
    const done = (v) => { m.classList.remove('open'); ok.onclick = null; no.onclick = null; resolve(v); };
    ok.onclick = () => done(true);
    no.onclick = () => done(false);
  });
}

const prefs = getPrefs();
const chkRand = document.getElementById('set-random-msg');
const chkAuto = document.getElementById('set-auto-refresh');
chkRand.checked = prefs.randomMsg;
chkAuto.checked = prefs.autoRefresh;
chkRand.addEventListener('change', () => {
  const p = getPrefs(); p.randomMsg = chkRand.checked; savePrefs(p);
  document.getElementById('emp-random-prefix').style.display = p.randomMsg ? 'block' : 'none';
});
chkAuto.addEventListener('change', () => {
  const p = getPrefs(); p.autoRefresh = chkAuto.checked; savePrefs(p);
  setupAutoRefresh();
});
function setupAutoRefresh() {
  clearInterval(autoTimer);
  if (getPrefs().autoRefresh) autoTimer = setInterval(refreshPortal, 60000);
}

document.getElementById('btn-logout').addEventListener('click', async () => {
  if (await askConfirm({ title: '로그아웃할까요?', okText: '로그아웃할게요', danger: true })) {
    await supabase.auth.signOut();
    window.location.href = 'index.html?home=1';
  }
});

const fileInput = document.getElementById('profile-file-input');
document.getElementById('btn-change-avatar').addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', async () => {
  const file = fileInput.files?.[0]; if (!file) return;
  try {
    const resized = await resizeImageFile(file, 240, 0.82);
    const { data: res, error } = await supabase.rpc('rpc_update_avatar', { p_profile_image: resized });
    if (error || !res?.ok) throw new Error(res?.error || '업로드 실패');
    showToast('프로필 사진을 바꿨어요.');
    await refreshPortal();
  } catch (err) { showToast(err.message); }
  fileInput.value = '';
});

document.querySelectorAll('#route-chips .choice-chip').forEach((c) => c.addEventListener('click', () => {
  document.querySelectorAll('#route-chips .choice-chip').forEach((x) => x.classList.remove('selected'));
  c.classList.add('selected'); selectedRoute = c.dataset.val;
}));
document.querySelectorAll('#dir-chips .choice-chip').forEach((c) => c.addEventListener('click', () => {
  document.querySelectorAll('#dir-chips .choice-chip').forEach((x) => x.classList.remove('selected'));
  c.classList.add('selected'); selectedDirection = c.dataset.val;
}));
document.querySelectorAll('#edit-mode-chips .choice-chip').forEach((c) => c.addEventListener('click', () => {
  document.querySelectorAll('#edit-mode-chips .choice-chip').forEach((x) => x.classList.remove('selected'));
  c.classList.add('selected'); editMode = c.dataset.mode;
  document.getElementById('edit-time-group').style.display = editMode === 'CHANGE' ? 'block' : 'none';
}));

async function handleAttendanceToggle() {
  if (isBusy) return;
  if (!activeSession) {
    if (!(await askConfirm({ title: '지금 출근할까요?', okText: '네, 출근할게요' }))) return;
    isBusy = true;
    const { data: res, error } = await supabase.rpc('rpc_clock_in');
    isBusy = false;
    if (error || !res?.ok) { showToast(res?.error || '출근 실패'); return; }
    showToast('출근했어요! 오늘도 안전 운행하세요.');
    await refreshPortal();
  } else {
    if (!(await askConfirm({ title: '오늘 근무를 마치고 퇴근할까요?', desc: '퇴근하면 근무기록이 자동으로 만들어져요.', okText: '네, 퇴근할게요', danger: true }))) return;
    isBusy = true;
    const { data: res, error } = await supabase.rpc('rpc_clock_out');
    isBusy = false;
    if (error || !res?.ok) { showToast(res?.error || '퇴근 실패'); return; }
    showToast('퇴근 처리됐어요. 수고하셨어요!');
    await refreshPortal();
  }
}
document.getElementById('hub-btn-attendance').addEventListener('click', handleAttendanceToggle);
document.getElementById('btn-bell').addEventListener('click', () => openView('view-reports'));

async function refreshPortal() {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) {
    showGate({ title: '종사자 포털 로그인', desc: '사원으로 등록된 디스코드 계정으로 로그인해 주세요.', showLogin: true });
    return;
  }

  const { data, error } = await supabase.rpc('rpc_get_portal_data');
  if (error || !data?.ok) {
    if (data?.reason === 'leave') {
      showGate({ title: '현재 휴직 상태입니다.', desc: '휴직 기간에는 출근 및 운행 등록을 이용할 수 없어요.', leaveEndDate: data.leave_end_date, isLeave: true, isAdmin: data.is_admin });
      return;
    }
    if (data?.reason === 'unregistered') {
      showGate({ title: '아직 등록되지 않은 계정이에요', desc: '관리자에게 아래 디스코드 ID를 알려주세요.', discordId: data.discord_id, showLogout: true });
      return;
    }
    if (data?.reason === 'resigned') {
      showGate({ title: '퇴사 처리된 계정이에요', desc: '이용 권한이 종료되었어요.', showLogout: true });
      return;
    }
    showGate({ title: '다시 로그인해 주세요', desc: '인증 정보를 확인하지 못했어요.', showLogin: true });
    return;
  }

  const wrapEl = document.getElementById('portal-gate-wrap');
  const appEl = document.getElementById('portal-app');
  wrapEl.classList.add('is-hidden');
  appEl.classList.remove('is-hidden');
  appEl.style.display = '';

  const emp = data.emp;
  currentEmp = emp;
  const isProbation = isProbationEmployee(emp);

  document.getElementById('btn-admin-link').style.display = emp.is_admin ? 'flex' : 'none';
  document.getElementById('sb-btn-training').style.display = isProbation ? 'flex' : 'none';

  if (emp.assigned_route === '101번' || emp.assigned_route === '202번') {
    selectedRoute = emp.assigned_route;
    document.querySelectorAll('#route-chips .choice-chip').forEach((c) => c.classList.toggle('selected', c.dataset.val === selectedRoute));
  }

  const prefixEl = document.getElementById('emp-random-prefix');
  prefixEl.textContent = pickedPrefix;
  prefixEl.style.display = getPrefs().randomMsg ? 'block' : 'none';
  document.getElementById('emp-greeting').textContent = `${emp.name}님!`;
  document.getElementById('emp-meta').textContent = `${emp.department} · ${emp.position} · ${emp.assigned_route}`;

  const stateBadge = document.getElementById('emp-state-badge');
  stateBadge.style.display = isProbation ? 'inline-flex' : 'none';
  stateBadge.textContent = '수습사원';

  const allTodaySessions = data.todaySessions || [];
  activeSession = allTodaySessions.find((s) => s.status === 'working') || null;
  todayDispatches = data.todayDispatches || [];

  const statusBadge = document.getElementById('emp-status-badge');
  const triAttBtn = document.getElementById('hub-btn-attendance');
  const triAttLabel = document.getElementById('tri-att-label');
  if (activeSession) {
    statusBadge.className = 'badge badge-working'; statusBadge.textContent = '출근 중';
    triAttLabel.textContent = `${formatTime(activeSession.clock_in)} 출근`;
    triAttBtn.textContent = '퇴근하기'; triAttBtn.style.color = 'var(--red-tx)';
  } else if (allTodaySessions.length > 0) {
    statusBadge.className = 'badge badge-completed'; statusBadge.textContent = '근무 완료';
    triAttLabel.textContent = '오늘 근무 완료';
    triAttBtn.textContent = '다시 출근하기'; triAttBtn.style.color = '#3168D8';
  } else {
    statusBadge.className = 'badge badge-off'; statusBadge.textContent = '미근무';
    triAttLabel.textContent = '근무 제어';
    triAttBtn.textContent = '출근하기'; triAttBtn.style.color = '#3168D8';
  }

  const payday = getNextPaydayInfo();
  const payInfo = calculatePay(emp, emp.monthly_trips || 0, data.myPayRec?.is_exception_full_pay);
  document.getElementById('tri-dday').textContent = payday.dDayText;
  document.getElementById('tri-payday').textContent = payday.label;
  document.getElementById('tri-trips').textContent = `${emp.monthly_trips || 0}탕 (${payInfo.payRate}%)`;

  const av = document.getElementById('emp-avatar');
  delete av.dataset.fallbackUsed;
  av.src = getSafeImageUrl(emp.profile_image);
  document.getElementById('prof-name').textContent = emp.name;
  document.getElementById('prof-sub').textContent = `${emp.department} · ${emp.position}`;
  document.getElementById('prof-details').innerHTML = `
    <div class="list-item"><span style="color:var(--text-2);">디스코드 ID</span><strong style="font-family:monospace;">${escapeHtml(emp.discord_id)}</strong></div>
    <div class="list-item"><span style="color:var(--text-2);">담당 노선</span><strong>${escapeHtml(emp.assigned_route)}</strong></div>
    <div class="list-item"><span style="color:var(--text-2);">누적 근무시간</span><strong>${escapeHtml(formatMinutes(emp.total_work_minutes))}</strong></div>
  `;

  if (isProbation) renderTrainingInfo(data.training);
  renderDashboard(allTodaySessions, data.reports || [], data.ranking || [], data.recentNotices || []);
  renderDispatches();
  renderRanking(data.ranking || []);
  renderReportsAndHistory(data.reports || [], data.sessionHistory || [], data.openPeriod, data.myPayRec);
}

function renderDashboard(allTodaySessions, reports, ranking, recentNotices) {
  const activeList = todayDispatches.filter((d) => d.status === 'active');
  const pendingReports = reports.filter((r) => !r.is_locked);
  const commentedReports = reports.filter((r) => r.admin_comment);
  document.getElementById('bell-dot').style.display = (pendingReports.length > 0 || commentedReports.length > 0) ? 'block' : 'none';

  const focusItems = [];
  if (activeSession) {
    const elapsed = (Date.now() - new Date(activeSession.clock_in).getTime()) / 60000;
    if (elapsed >= 30 && activeSession.check_30m_status === 'pending') {
      focusItems.push(`
        <div class="focus-card">
          <div><div class="focus-meta">출근 후 30분 경과</div><div class="focus-title">계속 근무 중이신가요?</div></div>
          <button type="button" class="pill-btn" id="dash-btn-30m">근무 확인</button>
        </div>`);
    }
  }
  activeList.forEach((d) => {
    focusItems.push(`
      <div class="focus-card">
        <div><div class="focus-meta">현재 운행 중 · ${escapeHtml(formatTime(d.departure_time))} 출발</div>
        <div class="focus-title">${escapeHtml(d.route_no)} · ${escapeHtml(d.direction)} (${escapeHtml(d.vehicle_no)}호)</div></div>
        <div style="display:flex; gap:6px;">
          <button type="button" class="pill-btn" data-complete-id="${escapeHtml(d.id)}">운행 종료</button>
          <button type="button" class="pill-btn soft" data-edit-id="${escapeHtml(d.id)}">변경·취소</button>
        </div>
      </div>`);
  });
  if (activeSession && activeList.length === 0) {
    focusItems.push(`
      <div class="focus-card">
        <div><div class="focus-meta">배차 대기 중</div><div class="focus-title">새 운행을 등록하고 출발해 보세요</div></div>
        <button type="button" class="pill-btn" id="dash-go-dispatch">배차 등록</button>
      </div>`);
  }
  if (!activeSession) {
    focusItems.push(`
      <div class="focus-card">
        <div><div class="focus-meta">출근 전</div><div class="focus-title">출근 처리 후 배차를 등록할 수 있어요</div></div>
        <button type="button" class="pill-btn" id="dash-go-clockin">출근하기</button>
      </div>`);
  }
  if (pendingReports.length > 0) {
    focusItems.push(`
      <div class="focus-card">
        <div><div class="focus-meta">미작성 보고서 ${pendingReports.length}건</div><div class="focus-title">${escapeHtml(pendingReports[0].work_date)} 근무보고서를 작성해 주세요</div></div>
        <button type="button" class="pill-btn" id="dash-go-reports">작성하기</button>
      </div>`);
  }

  const focusBox = document.getElementById('dash-focus-list');
  focusBox.innerHTML = focusItems.join('');
  bindTripActions(focusBox, activeList);
  focusBox.querySelector('#dash-go-dispatch')?.addEventListener('click', () => openView('view-dispatch'));
  focusBox.querySelector('#dash-go-clockin')?.addEventListener('click', handleAttendanceToggle);
  focusBox.querySelector('#dash-go-reports')?.addEventListener('click', () => openView('view-reports'));
  focusBox.querySelector('#dash-btn-30m')?.addEventListener('click', async () => {
    const { data: res } = await supabase.rpc('rpc_check_30m');
    if (res?.ok) { showToast('근무 확인이 완료됐어요.'); await refreshPortal(); }
  });

  let todayWorkMins = 0, todayTrips = 0;
  allTodaySessions.forEach((s) => {
    todayWorkMins += s.status === 'working' ? Math.floor((Date.now() - new Date(s.clock_in).getTime()) / 60000) : (s.work_minutes || 0);
    todayTrips += s.session_trips || 0;
  });
  const meRank = ranking.find((r) => r.is_me);
  const latestNote = commentedReports[0];
  const latestNotice = recentNotices[0];

  document.getElementById('dash-checklist-card').innerHTML = `
    <div class="check-row" id="chk-go-trips" style="cursor:pointer;">
      <div class="check-left">
        <div class="check-circle">🚌</div>
        <div><strong>오늘 근무 · 완료 탕수</strong><div style="font-size:13px; color:var(--text-3);">${escapeHtml(formatMinutes(todayWorkMins))} 근무 · ${todayTrips}탕 완료</div></div>
      </div>
      <span style="color:var(--text-3);">›</span>
    </div>
    <div class="check-row" id="chk-go-rank" style="cursor:pointer;">
      <div class="check-left">
        <div class="check-circle">🏆</div>
        <div><strong>이번 달 운행 석차</strong><div style="font-size:13px; color:var(--text-3);">${meRank ? `현재 ${meRank.rank}등 / 전체 ${ranking.length}명` : '집계 중'}</div></div>
      </div>
      <strong style="color:#3168D8;">${meRank ? `${meRank.rank}등` : '-'}</strong>
    </div>
    ${latestNotice ? `
    <a href="main.html#tab-notices" class="check-row" style="text-decoration:none; color:inherit;">
      <div class="check-left">
        <div class="check-circle">📌</div>
        <div><strong>최신 공지사항</strong><div style="font-size:13px; color:var(--text-3);">${escapeHtml(latestNotice.title)}</div></div>
      </div>
      <span style="color:var(--text-3);">›</span>
    </a>` : ''}
    <div class="check-row">
      <div style="width:100%;">
        <div style="font-size:13.5px; font-weight:700; color:var(--text-2); margin-bottom:6px;">최근 관리자 한마디</div>
        ${latestNote ? `<div class="admin-note-box" style="margin-top:0;"><strong>${escapeHtml(latestNote.admin_comment_by || '관리자')}</strong> (${escapeHtml(latestNote.work_date)} 보고서)<div style="margin-top:4px;">${escapeHtml(latestNote.admin_comment)}</div></div>` : '<span style="color:var(--text-3); font-size:13.5px;">아직 등록된 관리자 한마디가 없어요.</span>'}
      </div>
    </div>
  `;
  document.getElementById('chk-go-trips')?.addEventListener('click', () => openView('view-trips'));
  document.getElementById('chk-go-rank')?.addEventListener('click', () => openView('view-ranking'));
}

function bindTripActions(container, activeList) {
  container.querySelectorAll('[data-complete-id]').forEach((btn) => btn.addEventListener('click', async () => {
    if (isBusy) return;
    const t = activeList.find((d) => String(d.id) === btn.dataset.completeId);
    if (!t || !(await askConfirm({ title: `${t.route_no} ${t.vehicle_no}호 운행을 마칠까요?`, okText: '네, 마칠게요' }))) return;
    isBusy = true;
    const { data: res, error } = await supabase.rpc('rpc_complete_dispatch', { p_dispatch_id: t.id });
    isBusy = false;
    if (error || !res?.ok) { showToast(res?.error || '실패했어요.'); return; }
    showToast(res.roundTripCreated ? '운행을 마쳤어요! 왕복 1탕이 올라갔어요.' : '운행을 마쳤어요.');
    await refreshPortal();
  }));
  container.querySelectorAll('[data-edit-id]').forEach((btn) => btn.addEventListener('click', () => {
    document.getElementById('edit-disp-id').value = btn.dataset.editId;
    document.getElementById('edit-disp-reason').value = '';
    document.getElementById('disp-edit-modal').classList.add('open');
  }));
}

function renderDispatches() {
  const activeList = todayDispatches.filter((d) => d.status === 'active');
  const activeBox = document.getElementById('my-active-dispatches');
  activeBox.innerHTML = activeList.length === 0 ? '<div class="empty-box">지금 운행 중인 배차가 없어요</div>' : activeList.map((d) => `
    <div class="list-item">
      <div><strong>${escapeHtml(d.route_no)} · ${escapeHtml(d.direction)}</strong><div style="font-size:13.5px; color:var(--text-2);">${escapeHtml(d.vehicle_no)}호 · ${escapeHtml(formatTime(d.departure_time))} 출발</div></div>
      <div style="display:flex; gap:6px;">
        <button type="button" class="btn btn-whale btn-sm" data-complete-id="${escapeHtml(d.id)}">운행 종료</button>
        <button type="button" class="btn btn-gray btn-sm" data-edit-id="${escapeHtml(d.id)}">변경·취소</button>
      </div>
    </div>`).join('');
  bindTripActions(activeBox, activeList);

  const todayBox = document.getElementById('my-today-dispatches');
  todayBox.innerHTML = todayDispatches.length === 0 ? '<div class="empty-box">오늘 운행 기록이 없어요</div>' : todayDispatches.map((d) => {
    const map = { active:'<span class="badge badge-working">운행 중</span>', completed: d.is_paired ? '<span class="badge badge-whale">왕복 1탕</span>' : '<span class="badge badge-completed">편도 완료</span>', canceled:'<span class="badge badge-danger">취소</span>', expired:'<span class="badge badge-off">만료</span>' };
    return `<div class="list-item"><div><strong>${escapeHtml(d.route_no)} · ${escapeHtml(d.direction)} (${escapeHtml(d.vehicle_no)}호)</strong><div style="font-size:13px; color:var(--text-3);">${escapeHtml(formatTime(d.departure_time))} 출발</div></div>${map[d.status] || ''}</div>`;
  }).join('');
}

function renderRanking(ranked) {
  const total = ranked.length;
  const avg = total > 0 ? (ranked.reduce((a, r) => a + (r.trips || 0), 0) / total).toFixed(1) : '0.0';
  const me = ranked.find((r) => r.is_me) || { display_name: currentEmp.name, position: currentEmp.position, profile_image: currentEmp.profile_image, rank: total, trips: currentEmp.monthly_trips || 0, is_me: true };
  const medal = { 1: '🥇', 2: '🥈', 3: '🥉' };
  const row = (item, forceMe) => `<div class="rank-row ${forceMe || item.is_me ? 'is-me' : item.rank === 1 ? 'top-1' : ''}"><div class="rank-left"><div class="rank-num">${medal[item.rank] || `${item.rank}등`}</div>${avatarImgTag(item)}<div><div class="rank-name">${escapeHtml(item.display_name)}${item.is_me ? ' (나)' : ''}</div><div class="rank-sub">${escapeHtml(item.position)}</div></div></div><div class="rank-trips">${item.trips}탕</div></div>`;
  const board = document.getElementById('ranking-board');
  board.innerHTML = `${ranked.slice(0, 3).map((x) => row(x, false)).join('')}<hr class="rank-divider" /><div style="font-size:13px; font-weight:700; color:var(--text-3); margin-bottom:8px;">나의 등수</div>${row(me, true)}`;
  bindAvatarFallbacks(board);
  document.getElementById('ranking-side-stats').innerHTML = `
    <div class="stat-side-box"><span class="label">평균 운행횟수</span><span class="val">${avg}탕</span></div>
    <div class="stat-side-box"><span class="label">나의 운행횟수</span><span class="val">${me.trips}탕</span></div>
    <div class="stat-side-box"><span class="label">나의 석차</span><span class="val">${me.rank}등 / ${total}명</span></div>`;
}

function renderTrainingInfo(tr) {
  const edu = tr || { route_edu_status:'pending', practice_status:'pending' };
  const m = { pending:{t:'대기',b:'badge-off',n:''}, in_progress:{t:'진행 중',b:'badge-whale',n:'active'}, completed:{t:'이수 완료',b:'badge-working',n:'done'} };
  const s1 = m[edu.route_edu_status] || m.pending, s2 = m[edu.practice_status] || m.pending;
  document.getElementById('my-training-progress').innerHTML = `
    <div class="step-flow"><div class="step-node ${s1.n}"><div style="font-size:12px;">STEP 1</div><div style="font-weight:800;">노선교육</div><div style="font-size:12.5px;">${s1.t}</div></div><span class="step-arrow">→</span><div class="step-node ${s2.n}"><div style="font-size:12px;">STEP 2</div><div style="font-weight:800;">운행실습</div><div style="font-size:12.5px;">${s2.t}</div></div></div>
    <div class="list-item"><div><strong>1. 노선교육</strong> <span class="badge ${s1.b}">${s1.t}</span><div style="font-size:13.5px; color:var(--text-2);">일정: ${escapeHtml(edu.route_edu_date || '미정')} · 담당: ${escapeHtml(edu.route_edu_instructor || '배정 대기')}</div>${edu.route_edu_note ? `<div style="margin-top:4px;">${escapeHtml(edu.route_edu_note)}</div>` : ''}</div></div>
    <div class="list-item"><div><strong>2. 운행실습</strong> <span class="badge ${s2.b}">${s2.t}</span><div style="font-size:13.5px; color:var(--text-2);">일정: ${escapeHtml(edu.practice_date || '노선교육 후 안내')} · 담당: ${escapeHtml(edu.practice_instructor || '배정 대기')}</div>${edu.practice_note ? `<div style="margin-top:4px;">${escapeHtml(edu.practice_note)}</div>` : ''}</div></div>`;
  document.getElementById('training-route-guide').innerHTML = Object.entries(ROUTE_GUIDE).map(([k, v]) => `
    <div class="route-guide-box"><strong>${escapeHtml(k)}</strong> <span class="badge badge-whale">${escapeHtml(v.interval)}</span>
    <div style="font-size:13.5px; margin-top:6px;">월송행: ${escapeHtml(v.wolsong)} / 삼산행: ${escapeHtml(v.samsan)}</div>
    <div class="route-stops">${escapeHtml(v.stops.join(' → '))}</div></div>`).join('');
}

function renderReportsAndHistory(reports, sessHist, openPeriod, myPayRec) {
  const reportBox = document.getElementById('work-report-list');
  reportBox.innerHTML = reports.length === 0 ? '<div class="empty-box">퇴근하면 근무보고서가 자동으로 생겨요</div>' : reports.map((r) => {
    const safePhoto = r.photo_data && /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/i.test(r.photo_data) ? `<img src="${r.photo_data}" alt="증명사진" style="max-width:200px; border-radius:10px; margin-top:8px;" />` : '';
    const adminNote = r.admin_comment ? `<div class="admin-note-box"><strong>관리자 한마디 (${escapeHtml(r.admin_comment_by || '관리자')})</strong><div style="margin-top:4px;">${escapeHtml(r.admin_comment)}</div></div>` : '';
    return `<div style="padding:18px 0; border-bottom:1px solid var(--line);">
      <div style="display:flex; justify-content:space-between; margin-bottom:6px;"><strong>${escapeHtml(r.work_date)} (${r.session_no}차)</strong><span class="badge ${r.is_locked ? 'badge-completed' : 'badge-warn'}">${r.is_locked ? '제출 완료' : '작성 필요'}</span></div>
      <div style="font-size:13.5px; color:var(--text-2); margin-bottom:10px;">${escapeHtml(formatTime(r.clock_in))} ~ ${escapeHtml(formatTime(r.clock_out))} · ${escapeHtml(formatMinutes(r.work_minutes))} · ${r.session_trips}탕</div>
      ${r.is_locked ? `<div style="background:var(--bg); padding:14px; border-radius:14px; font-size:14px;"><div><strong>사고 여부:</strong> ${r.has_accident ? '사고 있었어요' : '없었어요'}</div><div style="margin-top:4px;"><strong>특이사항:</strong> ${escapeHtml(r.special_notes || '없음')}</div>${safePhoto}</div>${adminNote}` : `
      <div class="form-stack">
        <div class="field"><label>사고가 있었나요?</label><select id="rep-acc-${r.id}"><option value="false">아니요, 없었어요</option><option value="true">네, 사고가 있었어요</option></select></div>
        <div class="field"><label>특이사항</label><textarea id="rep-note-${r.id}" rows="2" maxlength="1000"></textarea></div>
        <div class="field"><label>근무증명사진</label><input type="file" accept="image/png,image/jpeg,image/webp" id="rep-file-${r.id}" /></div>
        <button type="button" class="btn btn-whale btn-sm" data-submit-report="${r.id}">보고서 제출할게요</button>
      </div>`}
    </div>`;
  }).join('');

  reportBox.querySelectorAll('[data-submit-report]').forEach((btn) => btn.addEventListener('click', async () => {
    if (isBusy || !(await askConfirm({ title: '보고서를 제출할까요?', desc: '제출 후에는 수정할 수 없어요.', okText: '제출할게요' }))) return;
    const id = Number(btn.dataset.submitReport);
    const fileEl = document.getElementById(`rep-file-${id}`);
    let photoData = null;
    if (fileEl.files?.[0]) photoData = await resizeReportPhoto(fileEl.files[0], 900, 0.78);
    isBusy = true;
    const { data: res, error } = await supabase.rpc('rpc_submit_work_report', {
      p_report_id: id, p_has_accident: document.getElementById(`rep-acc-${id}`).value === 'true',
      p_notes: document.getElementById(`rep-note-${id}`).value.trim(), p_photo_data: photoData
    });
    isBusy = false;
    if (error || !res?.ok) { showToast(res?.error || '저장 실패'); return; }
    showToast('근무보고서를 제출했어요.');
    await refreshPortal();
  }));

  const trips = currentEmp.monthly_trips || 0;
  const isExc = Boolean(myPayRec?.is_exception_full_pay);
  const { fullBase, payRate, basePay, isNormal } = calculatePay(currentEmp, trips, isExc);
  const bonus = (myPayRec?.individual_bonus || 0) + (isNormal ? openPeriod?.global_bonus || 0 : 0);
  document.getElementById('my-payroll-summary').innerHTML = `
    <div class="list-item"><span style="color:var(--text-2);">현재 직급</span><strong>${escapeHtml(currentEmp.position)} (${fullBase.toLocaleString()}원)</strong></div>
    <div class="list-item"><span style="color:var(--text-2);">완료 탕수 · 지급률</span><strong>${trips}탕 (${payRate}%)</strong></div>
    <div class="list-item"><span style="color:var(--text-2);">추가수당 · 보너스</span><strong>${bonus.toLocaleString()}원</strong></div>
    <div class="list-item"><span style="font-weight:700;">예상 지급액</span><strong style="font-size:20px; color:var(--whale);">${(basePay + bonus).toLocaleString()}원</strong></div>`;

  document.getElementById('my-session-history').innerHTML = sessHist.length === 0 ? '<div class="empty-box">출퇴근 기록이 없어요</div>' : sessHist.map((s) => `
    <div class="list-item"><div><strong>${escapeHtml(s.work_date)} (${s.session_no}차)</strong><div style="font-size:13px; color:var(--text-3);">${escapeHtml(formatTime(s.clock_in))} ~ ${s.clock_out ? escapeHtml(formatTime(s.clock_out)) : '근무 중'}</div></div>
    <div style="text-align:right;"><strong>${s.session_trips}탕</strong><div style="font-size:13px; color:var(--text-3);">${s.status === 'working' ? '진행 중' : escapeHtml(formatMinutes(s.work_minutes))}</div></div></div>`).join('');
}

document.getElementById('btn-register-dispatch').addEventListener('click', async () => {
  if (isBusy) return;
  const veh = document.getElementById('disp-vehicle').value.trim();
  if (!veh) { showToast('차량번호를 입력해 주세요.'); return; }
  if (!(await askConfirm({ title: `${selectedRoute} ${selectedDirection} 등록할까요?`, desc: `${veh}호`, okText: '등록할게요' }))) return;
  isBusy = true;
  const { data: res, error } = await supabase.rpc('rpc_register_dispatch', { p_route_no: selectedRoute, p_direction: selectedDirection, p_vehicle_no: veh });
  isBusy = false;
  if (error || !res?.ok) { showToast(res?.error || '등록 실패'); return; }
  document.getElementById('disp-vehicle').value = '';
  showToast(`${formatTime(res.departure_time)} 출발로 등록됐어요!`);
  openView('view-hub');
  await refreshPortal();
});

const editModal = document.getElementById('disp-edit-modal');
document.getElementById('btn-close-disp-modal').addEventListener('click', () => editModal.classList.remove('open'));
document.getElementById('btn-save-disp-edit').addEventListener('click', async () => {
  if (isBusy) return;
  isBusy = true;
  const { data: res, error } = await supabase.rpc('rpc_modify_dispatch', {
    p_dispatch_id: Number(document.getElementById('edit-disp-id').value),
    p_mode: editMode, p_new_hhmm: document.getElementById('edit-disp-time').value || '',
    p_reason: document.getElementById('edit-disp-reason').value
  });
  isBusy = false;
  if (error || !res?.ok) { showToast(res?.error || '변경 실패'); return; }
  editModal.classList.remove('open');
  showToast(editMode === 'CANCEL' ? '배차를 취소했어요.' : '출발시각을 변경했어요.');
  await refreshPortal();
});

supabase.auth.onAuthStateChange((e) => { if (e === 'SIGNED_IN' || e === 'SIGNED_OUT') refreshPortal(); });
setupAutoRefresh();
refreshPortal();
