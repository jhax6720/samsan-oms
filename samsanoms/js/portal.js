import {
  supabase,
  ADMIN_CODES,
  ROUTE_GUIDE,
  isProbationEmployee,
  getAvatarUrl,
  avatarImgTag,
  calculatePay,
  resizeImageFile,
  getKSTDateString,
  formatTime,
  formatMinutes,
  runAutoMaintenance,
  writeAuditLog,
  showToast
} from './supabase-client.js';
import {
  registerDispatch,
  modifyOrCancelDispatch,
  completeDispatchTrip
} from './dispatch-logic.js';

const STORAGE_KEY = 'samsan_emp_code';
const empCode = localStorage.getItem(STORAGE_KEY);

if (!empCode) {
  window.location.replace('index.html');
}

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

if (ADMIN_CODES.includes(empCode)) {
  document.getElementById('btn-admin-link').style.display = 'inline-flex';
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

// 프로필 사진 업로드
const fileInput = document.getElementById('profile-file-input');
document.getElementById('btn-change-avatar').addEventListener('click', () => fileInput.click());
document.getElementById('btn-change-avatar-rank').addEventListener('click', () => fileInput.click());

fileInput.addEventListener('change', async () => {
  const file = fileInput.files?.[0];
  if (!file) return;
  try {
    const resized = await resizeImageFile(file, 240);
    const { error } = await supabase
      .from('employees')
      .update({ profile_image: resized, updated_at: new Date().toISOString() })
      .eq('emp_code', empCode);

    if (error) throw error;
    showToast('프로필 사진을 바꿨어요.');
    await refreshPortal();
  } catch (err) {
    showToast('사진을 올리지 못했어요.');
  } finally {
    fileInput.value = '';
  }
});

document.getElementById('btn-reset-device').addEventListener('click', async () => {
  const ok = await askConfirm({
    title: '기기 등록을 해제할까요?',
    desc: '다음부터 사원번호를 다시 입력해야 해요.',
    okText: '해제할게요',
    danger: true
  });
  if (ok) {
    localStorage.removeItem(STORAGE_KEY);
    window.location.href = 'index.html?home=1';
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
  if (!activeSession) {
    const ok = await askConfirm({ title: '지금 출근할까요?', okText: '네, 출근할게요' });
    if (!ok) return;

    const today = getKSTDateString();
    const { data: prev } = await supabase
      .from('attendance_sessions')
      .select('session_no')
      .eq('emp_code', empCode)
      .eq('work_date', today);

    const nextNo = (prev?.length || 0) + 1;
    const { error } = await supabase.from('attendance_sessions').insert({
      emp_code: empCode,
      work_date: today,
      session_no: nextNo,
      clock_in: new Date().toISOString(),
      status: 'working'
    });

    if (error) {
      showToast('출근 처리에 실패했어요.');
      return;
    }

    await writeAuditLog(empCode, currentEmp.name, '근태관리', '출근 처리', `${today} ${nextNo}차 출근`);
    showToast('출근했어요! 오늘도 안전 운행하세요.');
    await refreshPortal();
  } else {
    const uncompleted = todayDispatches.filter((d) => d.status === 'active');
    if (uncompleted.length > 0) {
      showToast(`${uncompleted[0].route_no} ${uncompleted[0].vehicle_no}호 운행을 먼저 마쳐주세요.`);
      return;
    }

    const ok = await askConfirm({
      title: '오늘 근무를 마치고 퇴근할까요?',
      desc: '퇴근하면 근무기록이 자동으로 만들어져요.',
      okText: '네, 퇴근할게요',
      danger: true
    });
    if (!ok) return;

    const now = new Date();
    const workMinutes = Math.max(1, Math.floor((now - new Date(activeSession.clock_in)) / 60000));

    await supabase
      .from('attendance_sessions')
      .update({ clock_out: now.toISOString(), status: 'completed', work_minutes: workMinutes })
      .eq('id', activeSession.id);

    await supabase
      .from('employees')
      .update({ total_work_minutes: (currentEmp.total_work_minutes || 0) + workMinutes })
      .eq('emp_code', empCode);

    await supabase.from('work_reports').insert({
      session_id: activeSession.id,
      emp_code: empCode,
      emp_name: currentEmp.name,
      position: currentEmp.position,
      assigned_route: currentEmp.assigned_route,
      work_date: activeSession.work_date,
      session_no: activeSession.session_no,
      clock_in: activeSession.clock_in,
      clock_out: now.toISOString(),
      work_minutes: workMinutes,
      session_trips: activeSession.session_trips || 0,
      cumulative_trips: currentEmp.monthly_trips || 0
    });

    await writeAuditLog(empCode, currentEmp.name, '근태관리', '퇴근 처리 및 근무기록 자동생성', `${workMinutes}분`);
    showToast('퇴근 처리됐어요. 수고하셨어요!');
    await refreshPortal();
  }
});

document.getElementById('btn-check-30m').addEventListener('click', async () => {
  if (!activeSession) return;
  await supabase
    .from('attendance_sessions')
    .update({ check_30m_status: 'confirmed', check_30m_at: new Date().toISOString() })
    .eq('id', activeSession.id);

  await writeAuditLog(empCode, currentEmp.name, '근태관리', '30분 근무 확인 완료', `세션 ID:${activeSession.id}`);
  showToast('근무 확인이 완료됐어요.');
  await refreshPortal();
});

async function refreshPortal() {
  await runAutoMaintenance();
  const today = getKSTDateString();

  const { data: emp, error } = await supabase
    .from('employees')
    .select('*')
    .eq('emp_code', empCode)
    .single();

  if (error || !emp || emp.status === 'resigned') {
    localStorage.removeItem(STORAGE_KEY);
    window.location.replace('index.html');
    return;
  }
  currentEmp = emp;

  const avatarEl = document.getElementById('emp-avatar');
  delete avatarEl.dataset.fb;
  avatarEl.src = getAvatarUrl(emp);

  document.getElementById('emp-random-prefix').textContent = pickedPrefix;
  document.getElementById('emp-greeting').textContent = `${emp.name}님 안녕하세요!`;
  document.getElementById('emp-meta').textContent = `${emp.emp_code} · ${emp.position} · ${emp.assigned_route}`;

  const isProbation = isProbationEmployee(emp);
  document.getElementById('emp-probation-badge').style.display = isProbation ? 'inline-flex' : 'none';
  document.getElementById('hub-btn-training').style.display = isProbation ? 'flex' : 'none';

  if (isProbation) {
    await renderTrainingInfo();
  }

  if (emp.assigned_route === '101번' || emp.assigned_route === '202번') {
    selectedRoute = emp.assigned_route;
    document.querySelectorAll('#route-chips .choice-chip').forEach((c) => {
      c.classList.toggle('selected', c.dataset.val === selectedRoute);
    });
  }

  const { data: sessions } = await supabase
    .from('attendance_sessions')
    .select('*')
    .eq('emp_code', empCode)
    .eq('work_date', today)
    .order('session_no', { ascending: true });

  const allTodaySessions = sessions || [];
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

  // 현재 열린 정산기간 내 본인 레코드(예외 정상지급 여부 확인)
  const { data: openPeriod } = await supabase
    .from('settlement_periods')
    .select('*')
    .eq('status', 'open')
    .order('id', { ascending: false })
    .limit(1)
    .maybeSingle();

  let myPayRec = null;
  if (openPeriod) {
    const { data: rec } = await supabase
      .from('payroll_records')
      .select('*')
      .eq('period_id', openPeriod.id)
      .eq('emp_code', empCode)
      .maybeSingle();
    myPayRec = rec;
  }

  const payInfo = calculatePay(emp, emp.monthly_trips || 0, myPayRec?.is_exception_full_pay);

  document.getElementById('stat-today-time').textContent = formatMinutes(todayWorkMins);
  document.getElementById('stat-month-trips').textContent = `${emp.monthly_trips || 0}탕`;
  document.getElementById('stat-pay-eligible').innerHTML = payInfo.isNormal
    ? '<span style="color:var(--green-tx);">100%</span>'
    : `<span style="color:var(--whale);">${payInfo.payRate}%</span>`;

  document.getElementById('hub-trips-sub').textContent = `오늘 ${todayTrips}탕 완료`;

  const { data: disps } = await supabase
    .from('dispatches')
    .select('*')
    .eq('emp_code', empCode)
    .eq('operation_date', today)
    .order('departure_time', { ascending: false });

  todayDispatches = disps || [];
  renderDispatches();
  await renderRanking();
  await renderReportsAndHistory(openPeriod, myPayRec);
}

// 랭킹 및 나의 근무 현황 렌더링
async function renderRanking() {
  const { data: emps } = await supabase
    .from('employees')
    .select('emp_code, name, nickname, position, monthly_trips, total_work_minutes, profile_image')
    .neq('status', 'resigned');

  const list = (emps || []).sort((a, b) => {
    const diff = (b.monthly_trips || 0) - (a.monthly_trips || 0);
    if (diff !== 0) return diff;
    return (b.total_work_minutes || 0) - (a.total_work_minutes || 0);
  });

  // 동점자 공동 석차 계산
  let prevTrips = null;
  let currentRank = 0;
  const ranked = list.map((e, idx) => {
    const trips = e.monthly_trips || 0;
    if (trips !== prevTrips) {
      currentRank = idx + 1;
      prevTrips = trips;
    }
    return { ...e, rank: currentRank, trips };
  });

  const totalCount = ranked.length;
  const avgTrips =
    totalCount > 0
      ? (ranked.reduce((acc, r) => acc + r.trips, 0) / totalCount).toFixed(1)
      : '0.0';

  const me = ranked.find((r) => r.emp_code === empCode) || {
    ...currentEmp,
    rank: totalCount,
    trips: currentEmp?.monthly_trips || 0
  };

  document.getElementById('hub-rank-sub').textContent = `현재 ${me.rank}등 · ${me.trips}탕`;

  const medal = { 1: '🥇', 2: '🥈', 3: '🥉' };
  const top3 = ranked.slice(0, 3);

  const renderRow = (item, forceMe = false) => {
    const isMe = item.emp_code === empCode;
    const cls = forceMe || isMe ? 'is-me' : item.rank === 1 ? 'top-1' : '';
    const displayName = item.nickname || item.name;
    return `
      <div class="rank-row ${cls}">
        <div class="rank-left">
          <div class="rank-num">${medal[item.rank] || `${item.rank}등`}</div>
          ${avatarImgTag(item)}
          <div style="min-width:0;">
            <div class="rank-name">${displayName}${isMe ? ' (나)' : ''}</div>
            <div class="rank-sub">${item.position}</div>
          </div>
        </div>
        <div class="rank-trips">${item.trips}탕</div>
      </div>
    `;
  };

  document.getElementById('ranking-board').innerHTML = `
    ${top3.map((item) => renderRow(item, false)).join('')}
    <hr class="rank-divider" />
    <div style="font-size:13px; font-weight:700; color:var(--text-3); margin-bottom:8px;">나의 등수</div>
    ${renderRow(me, true)}
  `;

  document.getElementById('ranking-side-stats').innerHTML = `
    <div class="stat-side-box">
      <span class="label">평균 운행횟수</span>
      <span class="val">${avgTrips}탕</span>
    </div>
    <div class="stat-side-box">
      <span class="label">나의 운행횟수</span>
      <span class="val">${me.trips}탕</span>
    </div>
    <div class="stat-side-box">
      <span class="label">나의 석차</span>
      <span class="val">${me.rank}등 / ${totalCount}명</span>
    </div>
  `;
}

async function renderTrainingInfo() {
  const { data: tr } = await supabase
    .from('employee_trainings')
    .select('*')
    .eq('emp_code', empCode)
    .maybeSingle();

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
          일정: ${edu.route_edu_date || '미정'} · 담당: ${edu.route_edu_instructor || '배정 대기'}
        </div>
        ${edu.route_edu_note ? `<div style="font-size:13.5px; color:var(--text-1); margin-top:6px; background:var(--bg); padding:10px 12px; border-radius:10px;">${edu.route_edu_note}</div>` : ''}
      </div>
    </div>

    <div class="list-item">
      <div>
        <div style="display:flex; align-items:center; gap:8px; margin-bottom:4px;">
          <strong style="font-size:16px;">2. 운행실습</strong>
          <span class="badge ${s2.badge}">${s2.text}</span>
        </div>
        <div style="font-size:13.5px; color:var(--text-2);">
          일정: ${edu.practice_date || '노선교육 후 안내'} · 담당: ${edu.practice_instructor || '배정 대기'}
        </div>
        ${edu.practice_note ? `<div style="font-size:13.5px; color:var(--text-1); margin-top:6px; background:var(--bg); padding:10px 12px; border-radius:10px;">${edu.practice_note}</div>` : ''}
      </div>
    </div>
  `;

  document.getElementById('training-route-guide').innerHTML = Object.entries(ROUTE_GUIDE)
    .map(
      ([routeNo, info]) => `
      <div class="route-guide-box">
        <div style="display:flex; align-items:center; justify-content:space-between;">
          <strong style="font-size:17px; color:var(--whale);">${routeNo}</strong>
          <span class="badge badge-whale">${info.interval}</span>
        </div>
        <div style="font-size:13.5px; margin-top:8px; display:flex; flex-direction:column; gap:3px;">
          <div><strong>월송터미널행</strong> · 매시 ${info.wolsong}분</div>
          <div><strong>삼산터미널행</strong> · 매시 ${info.samsan}분</div>
        </div>
        <div class="route-stops">
          ${info.stops.join(' → ')}
        </div>
      </div>
    `
    )
    .join('');
}

function bindTripActions(container, activeList) {
  container.querySelectorAll('[data-complete-id]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const target = activeList.find((d) => String(d.id) === btn.dataset.completeId);
      if (!target) return;

      const ok = await askConfirm({
        title: `${target.route_no} ${target.vehicle_no}호 운행을 마칠까요?`,
        okText: '네, 마칠게요'
      });
      if (!ok) return;

      try {
        const res = await completeDispatchTrip(target, currentEmp);
        showToast(res.roundTripCreated ? '운행을 마쳤어요! 왕복 1탕이 올라갔어요.' : '운행을 마쳤어요.');
        await refreshPortal();
      } catch (err) {
        showToast(err.message);
      }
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
              <strong style="font-size:16px;">${d.route_no} · ${d.direction}</strong>
            </div>
            <div style="font-size:14px; color:var(--text-2); font-weight:600;">
              ${d.vehicle_no}호 · ${formatTime(d.departure_time)} 출발
            </div>
          </div>
          <div style="display:flex; gap:6px;">
            <button type="button" class="btn btn-whale btn-sm" data-complete-id="${d.id}">운행 마칠게요</button>
            <button type="button" class="btn btn-gray btn-sm" data-edit-id="${d.id}">변경·취소</button>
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
            <strong style="font-size:16px;">${d.route_no} · ${d.direction}</strong>
            <div style="font-size:13.5px; color:var(--text-2);">${d.vehicle_no}호 · ${formatTime(d.departure_time)} 출발</div>
          </div>
          <div style="display:flex; gap:6px;">
            <button type="button" class="btn btn-whale btn-sm" data-complete-id="${d.id}">운행 마칠게요</button>
            <button type="button" class="btn btn-gray btn-sm" data-edit-id="${d.id}">변경·취소</button>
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
              <strong>${d.route_no} · ${d.direction} (${d.vehicle_no}호)</strong>
              <div style="font-size:13px; color:var(--text-3);">${formatTime(d.departure_time)} 출발</div>
            </div>
            ${statusMap[d.status] || ''}
          </div>
        `;
      })
      .join('');
  }
}

async function renderReportsAndHistory(openPeriod, myPayRec) {
  const { data: reports } = await supabase
    .from('work_reports')
    .select('*')
    .eq('emp_code', empCode)
    .order('created_at', { ascending: false })
    .limit(12);

  const pendingCnt = (reports || []).filter((r) => !r.is_locked).length;
  document.getElementById('hub-reports-sub').textContent =
    pendingCnt > 0 ? `미작성 ${pendingCnt}건` : '모두 작성했어요';

  const reportBox = document.getElementById('work-report-list');
  if (!reports || reports.length === 0) {
    reportBox.innerHTML = `<div class="empty-box">퇴근하면 근무보고서가 자동으로 생겨요</div>`;
  } else {
    reportBox.innerHTML = reports
      .map(
        (r) => `
        <div style="padding:18px 0; border-bottom:1px solid var(--line);">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
            <strong style="font-size:16px;">${r.work_date} (${r.session_no}차)</strong>
            <span class="badge ${r.is_locked ? 'badge-completed' : 'badge-warn'}">
              ${r.is_locked ? '제출 완료' : '작성 필요'}
            </span>
          </div>
          <div style="font-size:13.5px; color:var(--text-2); margin-bottom:12px;">
            ${formatTime(r.clock_in)} ~ ${formatTime(r.clock_out)} · ${formatMinutes(r.work_minutes)} · ${r.session_trips}탕
          </div>
          ${
            r.is_locked
              ? `<div style="background:var(--bg); padding:14px; border-radius:14px; font-size:14px;">
                  <div><strong>사고 여부:</strong> ${r.has_accident ? '사고 있었어요' : '없었어요'}</div>
                  <div style="margin-top:4px;"><strong>특이사항:</strong> ${r.special_notes || '없음'}</div>
                  ${r.photo_data ? `<img src="${r.photo_data}" alt="첨부사진" style="max-width:200px; border-radius:10px; margin-top:10px;" />` : ''}
                </div>`
              : `<div class="form-stack">
                  <div class="field">
                    <label>사고가 있었나요?</label>
                    <select id="rep-acc-${r.id}">
                      <option value="false">아니요, 없었어요</option>
                      <option value="true">네, 사고가 있었어요</option>
                    </select>
                  </div>
                  <div class="field">
                    <label>특이사항</label>
                    <textarea id="rep-note-${r.id}" rows="2" placeholder="특이사항이 있다면 적어주세요"></textarea>
                  </div>
                  <div class="field">
                    <label>사진 첨부</label>
                    <input type="file" accept="image/*" id="rep-file-${r.id}" />
                  </div>
                  <button type="button" class="btn btn-whale btn-sm" data-submit-report="${r.id}">보고서 제출할게요</button>
                </div>`
          }
        </div>
      `
      )
      .join('');

    reportBox.querySelectorAll('[data-submit-report]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const ok = await askConfirm({
          title: '이대로 보고서를 제출할까요?',
          desc: '제출한 뒤에는 수정할 수 없어요.',
          okText: '네, 제출할게요'
        });
        if (!ok) return;

        const id = btn.dataset.submitReport;
        const hasAccident = document.getElementById(`rep-acc-${id}`).value === 'true';
        const notes = document.getElementById(`rep-note-${id}`).value.trim();
        const fileInput = document.getElementById(`rep-file-${id}`);

        let photoData = null;
        if (fileInput.files && fileInput.files[0]) {
          photoData = await new Promise((resolve) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.readAsDataURL(fileInput.files[0]);
          });
        }

        const { error } = await supabase
          .from('work_reports')
          .update({
            has_accident: hasAccident,
            special_notes: notes,
            photo_data: photoData,
            is_locked: true,
            submitted_at: new Date().toISOString()
          })
          .eq('id', id)
          .eq('is_locked', false);

        if (error) {
          showToast('저장 중 문제가 생겼어요.');
          return;
        }
        await writeAuditLog(empCode, currentEmp.name, '근무보고', '근무보고서 제출', `ID:${id}`);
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
    <div class="list-item"><span style="color:var(--text-2);">현재 직급</span><strong>${currentEmp.position} (${fullBase.toLocaleString()}원)</strong></div>
    <div class="list-item"><span style="color:var(--text-2);">이번 정산 완료 탕수</span><strong>${trips}탕 (최소 10탕)</strong></div>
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
            <span class="badge ${currentEmp.abnormal_pay_months >= 2 ? 'badge-danger' : 'badge-warn'}">${currentEmp.abnormal_pay_months}개월</span>
          </div>`
        : ''
    }
    <div class="list-item"><span style="color:var(--text-2);">추가수당 · 보너스</span><strong>${bonus.toLocaleString()}원</strong></div>
    <div class="list-item">
      <span style="font-weight:700;">예상 지급액</span>
      <strong style="font-size:20px; color:var(--whale);">${totalPay.toLocaleString()}원</strong>
    </div>
  `;

  const { data: sessHist } = await supabase
    .from('attendance_sessions')
    .select('*')
    .eq('emp_code', empCode)
    .order('created_at', { ascending: false })
    .limit(12);

  document.getElementById('my-session-history').innerHTML =
    !sessHist || sessHist.length === 0
      ? `<div class="empty-box">출퇴근 기록이 없어요</div>`
      : sessHist
          .map(
            (s) => `
          <div class="list-item">
            <div>
              <strong>${s.work_date} (${s.session_no}차)</strong>
              <div style="font-size:13px; color:var(--text-3);">
                ${formatTime(s.clock_in)} ~ ${s.clock_out ? formatTime(s.clock_out) : '근무 중'}
              </div>
            </div>
            <div style="text-align:right;">
              <strong>${s.session_trips}탕</strong>
              <div style="font-size:13px; color:var(--text-3);">
                ${s.status === 'working' ? '진행 중' : formatMinutes(s.work_minutes)}
              </div>
            </div>
          </div>
        `
          )
          .join('');
}

document.getElementById('btn-register-dispatch').addEventListener('click', async () => {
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

  try {
    const created = await registerDispatch({
      emp: currentEmp,
      sessionId: activeSession.id,
      routeNo: selectedRoute,
      direction: selectedDirection,
      vehicleNo
    });
    document.getElementById('disp-vehicle').value = '';
    showToast(`${formatTime(created.departure_time)} 출발로 등록됐어요!`);
    openView('view-hub');
    await refreshPortal();
  } catch (err) {
    showToast(err.message);
  }
});

document.getElementById('btn-close-disp-modal').addEventListener('click', () => {
  document.getElementById('disp-edit-modal').classList.remove('open');
});

document.getElementById('btn-save-disp-edit').addEventListener('click', async () => {
  const id = document.getElementById('edit-disp-id').value;
  const newTime = document.getElementById('edit-disp-time').value;
  const reason = document.getElementById('edit-disp-reason').value;
  const target = todayDispatches.find((d) => String(d.id) === String(id));
  if (!target) return;

  try {
    await modifyOrCancelDispatch({
      dispatch: target,
      actorName: currentEmp.name,
      actorCode: empCode,
      mode: editMode,
      newDepartureHHMM: newTime,
      reason
    });
    document.getElementById('disp-edit-modal').classList.remove('open');
    showToast(editMode === 'CANCEL' ? '배차를 취소했어요.' : '출발시각을 변경했어요.');
    await refreshPortal();
  } catch (err) {
    showToast(err.message);
  }
});

refreshPortal();
