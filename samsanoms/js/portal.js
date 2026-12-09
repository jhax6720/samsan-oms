import {
  supabase,
  ROUTE_GUIDE,
  escapeHtml,
  getSafeImageUrl,
  avatarImgTag,
  bindAvatarFallbacks,
  startDiscordLogin,
  isProbationEmployee,
  calculatePay,
  resizeImageFile,
  resizeReportPhoto,
  formatTime,
  formatMinutes,
  showToast
} from './supabase-client.js';

const RANDOM_PREFIXES = [
  '우리 회사의 중심,',
  '밤에서 빛나는 별,',
  '햇살보다 반짝이는,',
  '삼산의 든든한 버팀목,',
  '오늘도 도로 위의 주인공,',
  '승객들의 하루를 여는,',
  '가장 믿음직한 핸들,',
  '삼산여객의 자부심,',
  '바닷바람보다 상쾌한,',
  '언제나 완벽한 정시 운행,',
  '월송과 삼산을 잇는 다리,',
  '기분 좋은 하루의 시작,',
  '안전 운행의 아이콘,',
  '모두가 기다리는 베스트 드라이버,',
  '오늘도 멋지게 달려볼까요?',
  '삼산 거리를 빛내는,',
  '따뜻한 미소로 승객을 맞이하는,',
  '흔들림 없는 프로 드라이버,',
  '오늘 운행도 기대되는,',
  '최고의 컨디션으로 출발하는,'
];

const pickedPrefix = RANDOM_PREFIXES[Math.floor(Math.random() * RANDOM_PREFIXES.length)];

let currentEmp = null;
let activeSession = null;
let todayDispatches = [];
let selectedRoute = '101번';
let selectedDirection = '월송 방면';
let editMode = 'CHANGE';
let isBusy = false;

bindAvatarFallbacks(document);

function showGate({
  title,
  desc = '',
  discordId = null,
  leaveEndDate = null,
  isLeave = false,
  showLogin = false,
  showLogout = false
}) {
  document.getElementById('portal-app').style.display = 'none';
  const gate = document.getElementById('portal-gate');
  gate.style.display = 'block';

  gate.innerHTML = `
    ${isLeave ? `<div style="margin-bottom:12px;"><span class="badge badge-leave">휴직</span></div>` : ''}
    <h1>${escapeHtml(title)}</h1>
    ${
      isLeave
        ? `<div class="id-copy-box" style="justify-content:center; margin-top:14px;">
            <span>종료: ${escapeHtml(leaveEndDate || '미정')}</span>
          </div>`
        : ''
    }
    ${desc ? `<p>${escapeHtml(desc)}</p>` : ''}
    ${
      discordId
        ? `<div class="id-copy-box">
            <span>내 Discord ID: ${escapeHtml(discordId)}</span>
            <button type="button" class="btn btn-soft btn-sm" id="btn-copy-did">복사</button>
          </div>`
        : ''
    }
    <div style="display:flex; flex-direction:column; gap:8px;">
      ${showLogin ? `<button type="button" class="btn btn-discord btn-full" id="btn-gate-login">디스코드로 로그인할게요</button>` : ''}
      ${showLogout ? `<button type="button" class="btn btn-gray btn-full" id="btn-gate-logout">다른 계정으로 로그인할게요</button>` : ''}
      <a href="bus-info.html" class="btn btn-soft btn-full" style="text-decoration:none;">버스운행정보 보러 갈게요</a>
    </div>
  `;

  gate.querySelector('#btn-copy-did')?.addEventListener('click', async () => {
    await navigator.clipboard.writeText(discordId);
    showToast('디스코드 ID를 복사했어요.');
  });
  gate.querySelector('#btn-gate-login')?.addEventListener('click', () => startDiscordLogin('portal.html'));
  gate.querySelector('#btn-gate-logout')?.addEventListener('click', async () => {
    await supabase.auth.signOut();
    startDiscordLogin('portal.html');
  });
}

function askConfirm({ title, desc = '', okText = '네, 할게요', danger = false }) {
  return new Promise((resolve) => {
    const modal = document.getElementById('confirm-modal');
    const okBtn = document.getElementById('confirm-ok');
    const cancelBtn = document.getElementById('confirm-cancel');

    document.getElementById('confirm-title').textContent = title;
    const descEl = document.getElementById('confirm-desc');
    descEl.textContent = desc;
    descEl.style.display = desc ? 'block' : 'none';

    okBtn.textContent = okText;
    okBtn.className = `btn ${danger ? 'btn-danger' : 'btn-whale'}`;
    okBtn.style.flex = '2';

    modal.classList.add('open');

    const cleanup = (result) => {
      modal.classList.remove('open');
      okBtn.onclick = null;
      cancelBtn.onclick = null;
      resolve(result);
    };

    okBtn.onclick = () => cleanup(true);
    cancelBtn.onclick = () => cleanup(false);
  });
}

function openView(viewId) {
  ['view-hub', 'view-ranking', 'view-dispatch', 'view-training', 'view-trips', 'view-reports', 'view-payroll'].forEach((id) => {
    document.getElementById(id).style.display = id === viewId ? 'block' : 'none';
  });
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

document.querySelectorAll('[data-back]').forEach((btn) => {
  btn.addEventListener('click', () => openView('view-hub'));
});

document.getElementById('btn-logout').addEventListener('click', async () => {
  const ok = await askConfirm({ title: '로그아웃할까요?', okText: '로그아웃할게요', danger: true });
  if (ok) {
    await supabase.auth.signOut();
    window.location.href = 'index.html?home=1';
  }
});

const fileInput = document.getElementById('profile-file-input');
document.getElementById('btn-change-avatar').addEventListener('click', () => fileInput.click());
document.getElementById('btn-change-avatar-rank').addEventListener('click', () => fileInput.click());

fileInput.addEventListener('change', async () => {
  const file = fileInput.files?.[0];
  if (!file) return;
  try {
    const resized = await resizeImageFile(file, 240, 0.82);
    const { data: res, error } = await supabase.rpc('rpc_update_avatar', { p_profile_image: resized });
    if (error || !res?.ok) throw new Error(res?.error || '업로드 실패');
    showToast('프로필 사진을 바꿨어요.');
    await refreshPortal();
  } catch (err) {
    showToast(err.message || '사진을 올리지 못했어요.');
  } finally {
    fileInput.value = '';
  }
});

document.querySelectorAll('#route-chips .choice-chip').forEach((chip) => {
  chip.addEventListener('click', () => {
    document.querySelectorAll('#route-chips .choice-chip').forEach((c) => c.classList.remove('selected'));
    chip.classList.add('selected');
    selectedRoute = chip.dataset.val;
  });
});

document.querySelectorAll('#dir-chips .choice-chip').forEach((chip) => {
  chip.addEventListener('click', () => {
    document.querySelectorAll('#dir-chips .choice-chip').forEach((c) => c.classList.remove('selected'));
    chip.classList.add('selected');
    selectedDirection = chip.dataset.val;
  });
});

document.querySelectorAll('#edit-mode-chips .choice-chip').forEach((chip) => {
  chip.addEventListener('click', () => {
    document.querySelectorAll('#edit-mode-chips .choice-chip').forEach((c) => c.classList.remove('selected'));
    chip.classList.add('selected');
    editMode = chip.dataset.mode;
    document.getElementById('edit-time-group').style.display = editMode === 'CHANGE' ? 'block' : 'none';
  });
});

document.getElementById('hub-btn-dispatch').addEventListener('click', () => {
  if (!activeSession) {
    showToast('먼저 출근한 뒤에 배차를 등록해 주세요.');
    return;
  }
  openView('view-dispatch');
  setTimeout(() => document.getElementById('disp-vehicle').focus(), 80);
});

document.getElementById('hub-btn-ranking').addEventListener('click', () => openView('view-ranking'));
document.getElementById('hub-btn-training').addEventListener('click', () => {
  if (!isProbationEmployee(currentEmp)) return;
  openView('view-training');
});
document.getElementById('hub-btn-trips').addEventListener('click', () => openView('view-trips'));
document.getElementById('hub-btn-reports').addEventListener('click', () => openView('view-reports'));
document.getElementById('hub-btn-payroll').addEventListener('click', () => openView('view-payroll'));

document.getElementById('hub-btn-attendance').addEventListener('click', async () => {
  if (isBusy) return;

  if (!activeSession) {
    const ok = await askConfirm({ title: '지금 출근할까요?', okText: '네, 출근할게요' });
    if (!ok) return;

    isBusy = true;
    const { data: res, error } = await supabase.rpc('rpc_clock_in');
    isBusy = false;

    if (error || !res?.ok) {
      showToast(res?.error || '출근 처리에 실패했어요.');
      return;
    }
    showToast('출근했어요! 오늘도 안전 운행하세요.');
    await refreshPortal();
  } else {
    const ok = await askConfirm({
      title: '오늘 근무를 마치고 퇴근할까요?',
      desc: '퇴근하면 근무기록이 자동으로 만들어져요.',
      okText: '네, 퇴근할게요',
      danger: true
    });
    if (!ok) return;

    isBusy = true;
    const { data: res, error } = await supabase.rpc('rpc_clock_out');
    isBusy = false;

    if (error || !res?.ok) {
      showToast(res?.error || '퇴근 처리에 실패했어요.');
      return;
    }
    showToast('퇴근 처리됐어요. 수고하셨어요!');
    await refreshPortal();
  }
});

document.getElementById('btn-check-30m').addEventListener('click', async () => {
  const { data: res } = await supabase.rpc('rpc_check_30m');
  if (res?.ok) {
    showToast('근무 확인이 완료됐어요.');
    await refreshPortal();
  }
});

async function refreshPortal() {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) {
    document.getElementById('btn-admin-link').style.display = 'none';
    document.getElementById('btn-logout').style.display = 'none';
    showGate({
      title: '종사자 포털 로그인',
      desc: '사원으로 등록된 디스코드 계정으로 로그인해 주세요.',
      showLogin: true
    });
    return;
  }

  document.getElementById('btn-logout').style.display = 'inline-flex';

  const { data, error } = await supabase.rpc('rpc_get_portal_data');
  if (error || !data?.ok) {
    if (data?.reason === 'leave') {
      document.getElementById('btn-admin-link').style.display = data.is_admin ? 'inline-flex' : 'none';
      showGate({
        title: '현재 휴직 상태입니다.',
        desc: '휴직 기간에는 출근 및 운행 등록을 이용할 수 없어요.',
        leaveEndDate: data.leave_end_date,
        isLeave: true
      });
      return;
    }
    if (data?.reason === 'unregistered') {
      showGate({
        title: '아직 등록되지 않은 계정이에요',
        desc: '관리자에게 아래 디스코드 ID를 알려주고 사원 등록을 요청해 주세요.',
        discordId: data.discord_id,
        showLogout: true
      });
      return;
    }
    if (data?.reason === 'resigned') {
      showGate({
        title: '퇴사 처리된 계정이에요',
        desc: '이용 권한이 종료되었어요. 문의 사항은 관리자에게 연락해 주세요.',
        showLogout: true
      });
      return;
    }
    showGate({
      title: '다시 로그인해 주세요',
      desc: '인증 정보를 확인하지 못했어요.',
      showLogin: true
    });
    return;
  }

  document.getElementById('portal-gate').style.display = 'none';
  document.getElementById('portal-app').style.display = 'block';

  const emp = data.emp;
  currentEmp = emp;

  document.getElementById('btn-admin-link').style.display = emp.is_admin ? 'inline-flex' : 'none';

  const avatarEl = document.getElementById('emp-avatar');
  delete avatarEl.dataset.fallbackUsed;
  avatarEl.src = getSafeImageUrl(emp.profile_image);

  document.getElementById('emp-random-prefix').textContent = pickedPrefix;
  document.getElementById('emp-greeting').textContent = `${emp.name}님 안녕하세요!`;
  document.getElementById('emp-meta').textContent = `${emp.department} · ${emp.position} · ${emp.assigned_route}`;

  const stateBadge = document.getElementById('emp-state-badge');
  const isProbation = isProbationEmployee(emp);

  if (isProbation) {
    stateBadge.style.display = 'inline-flex';
    stateBadge.className = 'badge badge-warn';
    stateBadge.textContent = '수습사원';
  } else {
    stateBadge.style.display = 'none';
  }

  document.getElementById('hub-btn-training').style.display = isProbation ? 'flex' : 'none';
  if (isProbation) renderTrainingInfo(data.training);

  if (emp.assigned_route === '101번' || emp.assigned_route === '202번') {
    selectedRoute = emp.assigned_route;
    document.querySelectorAll('#route-chips .choice-chip').forEach((c) => {
      c.classList.toggle('selected', c.dataset.val === selectedRoute);
    });
  }

  const allTodaySessions = data.todaySessions || [];
  activeSession = allTodaySessions.find((s) => s.status === 'working') || null;

  const badgeEl = document.getElementById('emp-status-badge');
  const attBtn = document.getElementById('hub-btn-attendance');
  const attEmoji = document.getElementById('hub-att-emoji');
  const attLabel = document.getElementById('hub-att-label');
  const attSub = document.getElementById('hub-att-sub');
  const banner30m = document.getElementById('banner-30m');

  if (activeSession) {
    badgeEl.className = 'badge badge-working';
    badgeEl.textContent = '출근 중';
    attBtn.className = 'action-card danger-soft';
    attEmoji.textContent = '🌙';
    attLabel.textContent = '퇴근할게요';
    attSub.textContent = `${formatTime(activeSession.clock_in)} 출근`;

    const elapsedMins = (Date.now() - new Date(activeSession.clock_in).getTime()) / 60000;
    banner30m.style.display =
      elapsedMins >= 30 && activeSession.check_30m_status === 'pending' ? 'flex' : 'none';
  } else if (allTodaySessions.length > 0) {
    badgeEl.className = 'badge badge-completed';
    badgeEl.textContent = '근무 완료';
    attBtn.className = 'action-card whale-fill';
    attEmoji.textContent = '☀️';
    attLabel.textContent = '다시 출근할게요';
    attSub.textContent = '추가 근무 시작';
    banner30m.style.display = 'none';
  } else {
    badgeEl.className = 'badge badge-off';
    badgeEl.textContent = '미근무';
    attBtn.className = 'action-card whale-fill';
    attEmoji.textContent = '☀️';
    attLabel.textContent = '출근할게요';
    attSub.textContent = '근무 시작';
    banner30m.style.display = 'none';
  }

  let todayWorkMins = 0;
  let todayTrips = 0;
  allTodaySessions.forEach((s) => {
    todayWorkMins +=
      s.status === 'working'
        ? Math.floor((Date.now() - new Date(s.clock_in).getTime()) / 60000)
        : s.work_minutes || 0;
    todayTrips += s.session_trips || 0;
  });

  const payInfo = calculatePay(emp, emp.monthly_trips || 0, data.myPayRec?.is_exception_full_pay);

  document.getElementById('stat-today-time').textContent = formatMinutes(todayWorkMins);
  document.getElementById('stat-month-trips').textContent = `${emp.monthly_trips || 0}탕`;
  document.getElementById('stat-pay-eligible').innerHTML = payInfo.isNormal
    ? '<span style="color:var(--green-tx);">100%</span>'
    : `<span style="color:var(--whale);">${payInfo.payRate}%</span>`;

  document.getElementById('hub-trips-sub').textContent = `오늘 ${todayTrips}탕 완료`;

  todayDispatches = data.todayDispatches || [];
  renderDispatches();
  renderRanking(data.ranking || []);
  renderReportsAndHistory(data.reports || [], data.sessionHistory || [], data.openPeriod, data.myPayRec);
}

function renderRanking(ranked) {
  const totalCount = ranked.length;
  const avgTrips =
    totalCount > 0
      ? (ranked.reduce((acc, r) => acc + (r.trips || 0), 0) / totalCount).toFixed(1)
      : '0.0';

  const me = ranked.find((r) => r.is_me) || {
    display_name: currentEmp.name,
    position: currentEmp.position,
    profile_image: currentEmp.profile_image,
    rank: totalCount,
    trips: currentEmp?.monthly_trips || 0,
    is_me: true
  };

  document.getElementById('hub-rank-sub').textContent = `현재 ${me.rank}등 · ${me.trips}탕`;

  const medal = { 1: '🥇', 2: '🥈', 3: '🥉' };
  const top3 = ranked.slice(0, 3);

  const renderRow = (item, forceMe = false) => {
    const cls = forceMe || item.is_me ? 'is-me' : item.rank === 1 ? 'top-1' : '';
    return `
      <div class="rank-row ${cls}">
        <div class="rank-left">
          <div class="rank-num">${medal[item.rank] || `${escapeHtml(item.rank)}등`}</div>
          ${avatarImgTag(item)}
          <div style="min-width:0;">
            <div class="rank-name">${escapeHtml(item.display_name)}${item.is_me ? ' (나)' : ''}</div>
            <div class="rank-sub">${escapeHtml(item.position)}</div>
          </div>
        </div>
        <div class="rank-trips">${escapeHtml(item.trips)}탕</div>
      </div>
    `;
  };

  const board = document.getElementById('ranking-board');
  board.innerHTML = `
    ${top3.map((item) => renderRow(item, false)).join('')}
    <hr class="rank-divider" />
    <div style="font-size:13px; font-weight:700; color:var(--text-3); margin-bottom:8px;">나의 등수</div>
    ${renderRow(me, true)}
  `;
  bindAvatarFallbacks(board);

  document.getElementById('ranking-side-stats').innerHTML = `
    <div class="stat-side-box">
      <span class="label">평균 운행횟수</span>
      <span class="val">${escapeHtml(avgTrips)}탕</span>
    </div>
    <div class="stat-side-box">
      <span class="label">나의 운행횟수</span>
      <span class="val">${escapeHtml(me.trips)}탕</span>
    </div>
    <div class="stat-side-box">
      <span class="label">나의 석차</span>
      <span class="val">${escapeHtml(me.rank)}등 / ${escapeHtml(totalCount)}명</span>
    </div>
  `;
}

function renderTrainingInfo(tr) {
  const edu = tr || {
    route_edu_status: 'pending',
    route_edu_date: '',
    route_edu_instructor: '',
    route_edu_note: '',
    practice_status: 'pending',
    practice_date: '',
    practice_instructor: '',
    practice_note: ''
  };

  const labelMap = {
    pending: { text: '대기', badge: 'badge-off', node: '' },
    in_progress: { text: '진행 중', badge: 'badge-whale', node: 'active' },
    completed: { text: '이수 완료', badge: 'badge-working', node: 'done' }
  };

  const s1 = labelMap[edu.route_edu_status] || labelMap.pending;
  const s2 = labelMap[edu.practice_status] || labelMap.pending;

  document.getElementById('hub-training-sub').textContent =
    edu.practice_status === 'completed'
      ? '모든 교육 이수 완료'
      : edu.route_edu_status === 'completed'
      ? '2단계 운행실습 단계'
      : '1단계 노선교육 단계';

  document.getElementById('my-training-progress').innerHTML = `
    <div class="step-flow">
      <div class="step-node ${s1.node}">
        <div style="font-size:12px; font-weight:700; opacity:0.75;">STEP 1</div>
        <div style="font-size:16px; font-weight:800; margin-top:2px;">노선교육</div>
        <div style="font-size:12.5px; font-weight:700; margin-top:4px;">${s1.text}</div>
      </div>
      <span class="step-arrow">→</span>
      <div class="step-node ${s2.node}">
        <div style="font-size:12px; font-weight:700; opacity:0.75;">STEP 2</div>
        <div style="font-size:16px; font-weight:800; margin-top:2px;">운행실습</div>
        <div style="font-size:12.5px; font-weight:700; margin-top:4px;">${s2.text}</div>
      </div>
    </div>

    <div class="list-item">
      <div>
        <div style="display:flex; align-items:center; gap:8px; margin-bottom:4px;">
          <strong style="font-size:16px;">1. 노선교육</strong>
          <span class="badge ${s1.badge}">${s1.text}</span>
        </div>
        <div style="font-size:13.5px; color:var(--text-2);">
          일정: ${escapeHtml(edu.route_edu_date || '미정')} · 담당: ${escapeHtml(edu.route_edu_instructor || '배정 대기')}
        </div>
        ${edu.route_edu_note ? `<div style="font-size:13.5px; color:var(--text-1); margin-top:6px; background:var(--bg); padding:10px 12px; border-radius:10px;">${escapeHtml(edu.route_edu_note)}</div>` : ''}
      </div>
    </div>

    <div class="list-item">
      <div>
        <div style="display:flex; align-items:center; gap:8px; margin-bottom:4px;">
          <strong style="font-size:16px;">2. 운행실습</strong>
          <span class="badge ${s2.badge}">${s2.text}</span>
        </div>
        <div style="font-size:13.5px; color:var(--text-2);">
          일정: ${escapeHtml(edu.practice_date || '노선교육 후 안내')} · 담당: ${escapeHtml(edu.practice_instructor || '배정 대기')}
        </div>
        ${edu.practice_note ? `<div style="font-size:13.5px; color:var(--text-1); margin-top:6px; background:var(--bg); padding:10px 12px; border-radius:10px;">${escapeHtml(edu.practice_note)}</div>` : ''}
      </div>
    </div>
  `;

  document.getElementById('training-route-guide').innerHTML = Object.entries(ROUTE_GUIDE)
    .map(
      ([routeNo, info]) => `
      <div class="route-guide-box">
        <div style="display:flex; align-items:center; justify-content:space-between;">
          <strong style="font-size:17px; color:var(--whale);">${escapeHtml(routeNo)}</strong>
          <span class="badge badge-whale">${escapeHtml(info.interval)}</span>
        </div>
        <div style="font-size:13.5px; margin-top:8px; display:flex; flex-direction:column; gap:3px;">
          <div><strong>월송터미널행</strong> · 매시 ${escapeHtml(info.wolsong)}분</div>
          <div><strong>삼산터미널행</strong> · 매시 ${escapeHtml(info.samsan)}분</div>
        </div>
        <div class="route-stops">${escapeHtml(info.stops.join(' → '))}</div>
      </div>
    `
    )
    .join('');
}

function bindTripActions(container, activeList) {
  container.querySelectorAll('[data-complete-id]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (isBusy) return;
      const target = activeList.find((d) => String(d.id) === btn.dataset.completeId);
      if (!target) return;

      const ok = await askConfirm({
        title: `${target.route_no} ${target.vehicle_no}호 운행을 마칠까요?`,
        okText: '네, 마칠게요'
      });
      if (!ok) return;

      isBusy = true;
      const { data: res, error } = await supabase.rpc('rpc_complete_dispatch', { p_dispatch_id: target.id });
      isBusy = false;

      if (error || !res?.ok) {
        showToast(res?.error || '운행종료 처리에 실패했어요.');
        return;
      }

      showToast(res.roundTripCreated ? '운행을 마쳤어요! 왕복 1탕이 올라갔어요.' : '운행을 마쳤어요.');
      await refreshPortal();
    });
  });

  container.querySelectorAll('[data-edit-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = activeList.find((d) => String(d.id) === btn.dataset.editId);
      if (!target) return;
      document.getElementById('edit-disp-id').value = target.id;
      document.getElementById('edit-disp-reason').value = '';
      document.getElementById('disp-edit-modal').classList.add('open');
    });
  });
}

function renderDispatches() {
  const activeList = todayDispatches.filter((d) => d.status === 'active');

  const liveBanner = document.getElementById('live-trip-banner');
  if (activeList.length === 0) {
    liveBanner.innerHTML = '';
  } else {
    liveBanner.innerHTML = activeList
      .map(
        (d) => `
        <div class="banner-card live">
          <div>
            <div style="display:flex; align-items:center; gap:6px; margin-bottom:3px;">
              <span class="badge badge-working">운행 중</span>
              <strong style="font-size:16px;">${escapeHtml(d.route_no)} · ${escapeHtml(d.direction)}</strong>
            </div>
            <div style="font-size:14px; color:var(--text-2); font-weight:600;">
              ${escapeHtml(d.vehicle_no)}호 · ${escapeHtml(formatTime(d.departure_time))} 출발
            </div>
          </div>
          <div style="display:flex; gap:6px;">
            <button type="button" class="btn btn-whale btn-sm" data-complete-id="${escapeHtml(d.id)}">운행 마칠게요</button>
            <button type="button" class="btn btn-gray btn-sm" data-edit-id="${escapeHtml(d.id)}">변경·취소</button>
          </div>
        </div>
      `
      )
      .join('');
    bindTripActions(liveBanner, activeList);
  }

  const activeBox = document.getElementById('my-active-dispatches');
  if (activeList.length === 0) {
    activeBox.innerHTML = `<div class="empty-box">지금 운행 중인 배차가 없어요</div>`;
  } else {
    activeBox.innerHTML = activeList
      .map(
        (d) => `
        <div class="list-item">
          <div>
            <strong style="font-size:16px;">${escapeHtml(d.route_no)} · ${escapeHtml(d.direction)}</strong>
            <div style="font-size:13.5px; color:var(--text-2);">${escapeHtml(d.vehicle_no)}호 · ${escapeHtml(formatTime(d.departure_time))} 출발</div>
          </div>
          <div style="display:flex; gap:6px;">
            <button type="button" class="btn btn-whale btn-sm" data-complete-id="${escapeHtml(d.id)}">운행 마칠게요</button>
            <button type="button" class="btn btn-gray btn-sm" data-edit-id="${escapeHtml(d.id)}">변경·취소</button>
          </div>
        </div>
      `
      )
      .join('');
    bindTripActions(activeBox, activeList);
  }

  const todayBox = document.getElementById('my-today-dispatches');
  if (todayDispatches.length === 0) {
    todayBox.innerHTML = `<div class="empty-box">오늘 운행 기록이 없어요</div>`;
  } else {
    todayBox.innerHTML = todayDispatches
      .map((d) => {
        const statusMap = {
          active: '<span class="badge badge-working">운행 중</span>',
          completed: d.is_paired
            ? '<span class="badge badge-whale">왕복 1탕 완료</span>'
            : '<span class="badge badge-completed">편도 완료</span>',
          canceled: '<span class="badge badge-danger">취소</span>',
          expired: '<span class="badge badge-off">만료</span>'
        };
        return `
          <div class="list-item">
            <div>
              <strong>${escapeHtml(d.route_no)} · ${escapeHtml(d.direction)} (${escapeHtml(d.vehicle_no)}호)</strong>
              <div style="font-size:13px; color:var(--text-3);">${escapeHtml(formatTime(d.departure_time))} 출발</div>
            </div>
            ${statusMap[d.status] || ''}
          </div>
        `;
      })
      .join('');
  }
}

function renderReportsAndHistory(reports, sessHist, openPeriod, myPayRec) {
  const pendingCnt = reports.filter((r) => !r.is_locked).length;
  document.getElementById('hub-reports-sub').textContent =
    pendingCnt > 0 ? `미작성 ${pendingCnt}건` : '모두 작성했어요';

  const reportBox = document.getElementById('work-report-list');
  if (reports.length === 0) {
    reportBox.innerHTML = `<div class="empty-box">퇴근하면 근무보고서가 자동으로 생겨요</div>`;
  } else {
    reportBox.innerHTML = reports
      .map((r) => {
        const safePhoto =
          r.photo_data && /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/i.test(r.photo_data)
            ? `<img src="${r.photo_data}" alt="첨부사진" style="max-width:200px; border-radius:10px; margin-top:10px;" />`
            : '';

        return `
          <div style="padding:18px 0; border-bottom:1px solid var(--line);">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
              <strong style="font-size:16px;">${escapeHtml(r.work_date)} (${escapeHtml(r.session_no)}차)</strong>
              <span class="badge ${r.is_locked ? 'badge-completed' : 'badge-warn'}">
                ${r.is_locked ? '제출 완료' : '작성 필요'}
              </span>
            </div>
            <div style="font-size:13.5px; color:var(--text-2); margin-bottom:12px;">
              ${escapeHtml(formatTime(r.clock_in))} ~ ${escapeHtml(formatTime(r.clock_out))} · ${escapeHtml(formatMinutes(r.work_minutes))} · ${escapeHtml(r.session_trips)}탕
            </div>
            ${
              r.is_locked
                ? `<div style="background:var(--bg); padding:14px; border-radius:14px; font-size:14px;">
                    <div><strong>사고 여부:</strong> ${r.has_accident ? '사고 있었어요' : '없었어요'}</div>
                    <div style="margin-top:4px;"><strong>특이사항:</strong> ${escapeHtml(r.special_notes || '없음')}</div>
                    ${safePhoto}
                  </div>`
                : `<div class="form-stack">
                    <div class="field">
                      <label>사고가 있었나요?</label>
                      <select id="rep-acc-${escapeHtml(r.id)}">
                        <option value="false">아니요, 없었어요</option>
                        <option value="true">네, 사고가 있었어요</option>
                      </select>
                    </div>
                    <div class="field">
                      <label>특이사항</label>
                      <textarea id="rep-note-${escapeHtml(r.id)}" rows="2" maxlength="1000" placeholder="특이사항이 있다면 적어주세요"></textarea>
                    </div>
                    <div class="field">
                      <label>근무증명사진 첨부</label>
                      <input type="file" accept="image/png,image/jpeg,image/webp" id="rep-file-${escapeHtml(r.id)}" />
                    </div>
                    <button type="button" class="btn btn-whale btn-sm" data-submit-report="${escapeHtml(r.id)}">보고서 제출할게요</button>
                  </div>`
            }
          </div>
        `;
      })
      .join('');

    reportBox.querySelectorAll('[data-submit-report]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (isBusy) return;
        const ok = await askConfirm({
          title: '이대로 보고서를 제출할까요?',
          desc: '제출한 뒤에는 수정할 수 없어요.',
          okText: '네, 제출할게요'
        });
        if (!ok) return;

        const id = Number(btn.dataset.submitReport);
        const hasAccident = document.getElementById(`rep-acc-${id}`).value === 'true';
        const notes = document.getElementById(`rep-note-${id}`).value.trim();
        const fileInputEl = document.getElementById(`rep-file-${id}`);

        let photoData = null;
        if (fileInputEl.files && fileInputEl.files[0]) {
          try {
            photoData = await resizeReportPhoto(fileInputEl.files[0], 900, 0.78);
          } catch {
            showToast('사진을 처리하지 못했어요.');
            return;
          }
        }

        isBusy = true;
        const { data: res, error } = await supabase.rpc('rpc_submit_work_report', {
          p_report_id: id,
          p_has_accident: hasAccident,
          p_notes: notes,
          p_photo_data: photoData
        });
        isBusy = false;

        if (error || !res?.ok) {
          showToast(res?.error || '저장 중 문제가 생겼어요.');
          return;
        }
        showToast('근무보고서를 제출했어요.');
        await refreshPortal();
      });
    });
  }

  const trips = currentEmp.monthly_trips || 0;
  const isException = Boolean(myPayRec?.is_exception_full_pay);
  const { fullBase, payRate, basePay, isNormal } = calculatePay(currentEmp, trips, isException);
  const bonus = (myPayRec?.individual_bonus || 0) + (isNormal ? openPeriod?.global_bonus || 0 : 0);
  const totalPay = basePay + bonus;

  document.getElementById('my-payroll-summary').innerHTML = `
    <div class="list-item"><span style="color:var(--text-2);">현재 직급</span><strong>${escapeHtml(currentEmp.position)} (${fullBase.toLocaleString()}원)</strong></div>
    <div class="list-item"><span style="color:var(--text-2);">이번 정산 완료 탕수</span><strong>${escapeHtml(trips)}탕 (최소 10탕)</strong></div>
    <div class="list-item">
      <span style="color:var(--text-2);">적용 지급률</span>
      ${
        isException
          ? '<span class="badge badge-whale">예외 정상지급 (100%)</span>'
          : isNormal
          ? '<span class="badge badge-working">정상 지급 (100%)</span>'
          : `<span class="badge badge-warn">미달 ${payRate}% 지급</span>`
      }
    </div>
    ${
      (currentEmp.abnormal_pay_months || 0) > 0
        ? `<div class="list-item">
            <span style="color:var(--text-2);">비정상 월급 누적</span>
            <span class="badge ${currentEmp.abnormal_pay_months >= 2 ? 'badge-danger' : 'badge-warn'}">${escapeHtml(currentEmp.abnormal_pay_months)}개월</span>
          </div>`
        : ''
    }
    <div class="list-item"><span style="color:var(--text-2);">추가수당 · 보너스</span><strong>${bonus.toLocaleString()}원</strong></div>
    <div class="list-item">
      <span style="font-weight:700;">예상 지급액</span>
      <strong style="font-size:20px; color:var(--whale);">${totalPay.toLocaleString()}원</strong>
    </div>
  `;

  document.getElementById('my-session-history').innerHTML =
    sessHist.length === 0
      ? `<div class="empty-box">출퇴근 기록이 없어요</div>`
      : sessHist
          .map(
            (s) => `
          <div class="list-item">
            <div>
              <strong>${escapeHtml(s.work_date)} (${escapeHtml(s.session_no)}차)</strong>
              <div style="font-size:13px; color:var(--text-3);">
                ${escapeHtml(formatTime(s.clock_in))} ~ ${s.clock_out ? escapeHtml(formatTime(s.clock_out)) : '근무 중'}
              </div>
            </div>
            <div style="text-align:right;">
              <strong>${escapeHtml(s.session_trips)}탕</strong>
              <div style="font-size:13px; color:var(--text-3);">
                ${s.status === 'working' ? '진행 중' : escapeHtml(formatMinutes(s.work_minutes))}
              </div>
            </div>
          </div>
        `
          )
          .join('');
}

document.getElementById('btn-register-dispatch').addEventListener('click', async () => {
  if (isBusy) return;
  const vehicleNo = document.getElementById('disp-vehicle').value.trim();
  if (!vehicleNo) {
    showToast('차량번호를 입력해 주세요.');
    return;
  }

  const ok = await askConfirm({
    title: `${selectedRoute} ${selectedDirection}으로 등록할까요?`,
    desc: `차량번호 ${vehicleNo}호`,
    okText: '네, 등록할게요'
  });
  if (!ok) return;

  isBusy = true;
  const { data: res, error } = await supabase.rpc('rpc_register_dispatch', {
    p_route_no: selectedRoute,
    p_direction: selectedDirection,
    p_vehicle_no: vehicleNo
  });
  isBusy = false;

  if (error || !res?.ok) {
    showToast(res?.error || '배차 등록에 실패했어요.');
    return;
  }

  document.getElementById('disp-vehicle').value = '';
  showToast(`${formatTime(res.departure_time)} 출발로 등록됐어요!`);
  openView('view-hub');
  await refreshPortal();
});

const editModal = document.getElementById('disp-edit-modal');
document.getElementById('btn-close-disp-modal').addEventListener('click', () => editModal.classList.remove('open'));
editModal.addEventListener('click', (e) => {
  if (e.target === editModal) editModal.classList.remove('open');
});

document.getElementById('btn-save-disp-edit').addEventListener('click', async () => {
  if (isBusy) return;
  const id = Number(document.getElementById('edit-disp-id').value);
  const newTime = document.getElementById('edit-disp-time').value;
  const reason = document.getElementById('edit-disp-reason').value;

  isBusy = true;
  const { data: res, error } = await supabase.rpc('rpc_modify_dispatch', {
    p_dispatch_id: id,
    p_mode: editMode,
    p_new_hhmm: newTime || '',
    p_reason: reason
  });
  isBusy = false;

  if (error || !res?.ok) {
    showToast(res?.error || '배차 변경에 실패했어요.');
    return;
  }

  editModal.classList.remove('open');
  showToast(editMode === 'CANCEL' ? '배차를 취소했어요.' : '출발시각을 변경했어요.');
  await refreshPortal();
});

supabase.auth.onAuthStateChange((event) => {
  if (event === 'SIGNED_IN' || event === 'SIGNED_OUT') {
    refreshPortal();
  }
});

refreshPortal();
