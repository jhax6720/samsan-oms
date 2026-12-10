import {
  supabase, POSITION_SALARIES, escapeHtml, startDiscordLogin, isProbationEmployee,
  calculatePay, getThirdSaturday, getKSTDateString, formatDateTime, formatMinutes,
  writeAuditLog, showToast
} from './supabase-client.js';

let adminUser = null;
const VALID_PHOTO_RE = /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/i;

document.querySelectorAll('.seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.seg-btn').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById(btn.dataset.tab).classList.add('active');
  });
});

function toggleLeaveEndField() {
  const isLeave = document.getElementById('f-emp-status').value === 'leave';
  const field = document.getElementById('leave-end-field');
  if (!field) return;
  field.style.display = isLeave ? 'block' : 'none';
  if (!isLeave) document.getElementById('f-emp-leave-end').value = '';
}
document.getElementById('f-emp-status').addEventListener('change', toggleLeaveEndField);
document.getElementById('f-emp-pos').addEventListener('change', (e) => {
  const statusEl = document.getElementById('f-emp-status');
  if (e.target.value === '수습사원') statusEl.value = 'probation';
  else if (statusEl.value === 'probation') statusEl.value = 'active';
  toggleLeaveEndField();
});

const photoModal = document.getElementById('photo-modal');
document.getElementById('btn-close-photo-modal')?.addEventListener('click', () => photoModal.classList.remove('open'));
photoModal?.addEventListener('click', (e) => { if (e.target === photoModal) photoModal.classList.remove('open'); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') photoModal?.classList.remove('open'); });

function showAdminGate({ title, desc, showLogin = false, showLogout = false }) {
  document.getElementById('admin-main').style.display = 'none';
  const gate = document.getElementById('admin-gate');
  gate.style.display = 'block';
  gate.innerHTML = `
    <h1>${escapeHtml(title)}</h1>
    <p>${escapeHtml(desc)}</p>
    <div style="display:flex; flex-direction:column; gap:8px;">
      ${showLogin ? `<button type="button" class="btn btn-discord btn-full" id="btn-adm-discord">디스코드로 관리자 로그인</button>` : ''}
      ${showLogout ? `<button type="button" class="btn btn-gray btn-full" id="btn-adm-switch">다른 계정으로 로그인</button>` : ''}
      <a href="portal.html" class="btn btn-soft btn-full" style="text-decoration:none;">종사자 포털로 돌아갈게요</a>
    </div>
  `;
  gate.querySelector('#btn-adm-discord')?.addEventListener('click', () => startDiscordLogin('admin.html'));
  gate.querySelector('#btn-adm-switch')?.addEventListener('click', async () => {
    await supabase.auth.signOut();
    startDiscordLogin('admin.html');
  });
}

async function checkAdminSession() {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) {
    showAdminGate({ title: '관리자 포털 로그인', desc: '관리자 권한이 있는 디스코드 계정으로 로그인해 주세요.', showLogin: true });
    return;
  }
  const { data: status } = await supabase.rpc('rpc_get_auth_status');
  if (!status?.registered || !status?.is_admin) {
    showAdminGate({ title: '관리자 권한이 없어요', desc: '지정된 관리자 계정만 들어올 수 있어요.', showLogout: true });
    return;
  }
  adminUser = { discord_id: status.discord_id, name: status.name };
  document.getElementById('admin-badge').textContent = status.name;
  document.getElementById('admin-badge').className = 'badge badge-whale';
  document.getElementById('btn-admin-logout').style.display = 'inline-flex';
  document.getElementById('admin-gate').style.display = 'none';
  document.getElementById('admin-main').style.display = 'block';
  await loadAllAdminData();
}

document.getElementById('btn-admin-logout').addEventListener('click', async () => {
  await supabase.auth.signOut();
  window.location.href = 'index.html?home=1';
});

async function loadAllAdminData() {
  await supabase.rpc('rpc_run_maintenance');
  await Promise.all([
    loadEmployees(), loadTrainings(), loadWorkingAndTimetables(),
    loadPayroll(), loadDailySummary(), loadLogsAndReports()
  ]);
}

async function loadEmployees() {
  const { data: emps } = await supabase.from('employees').select('*').order('status').order('name');
  const list = emps || [];

  document.getElementById('adj-emp-did').innerHTML = list
    .filter((e) => e.status !== 'resigned')
    .map((e) => `<option value="${escapeHtml(e.discord_id)}">${escapeHtml(e.name)} (${escapeHtml(e.position)})</option>`)
    .join('');

  const tbody = document.getElementById('adm-emp-tbody');
  tbody.innerHTML = list.map((e) => {
    let statusHtml = '<span class="badge badge-off">퇴사</span>';
    if (e.status === 'active') statusHtml = '<span class="badge badge-working">재직</span>';
    else if (e.status === 'probation') statusHtml = '<span class="badge badge-warn">수습</span>';
    else if (e.status === 'leave') statusHtml = `<span class="badge badge-leave">휴직${e.leave_end_date ? ` (~${escapeHtml(e.leave_end_date)})` : ''}</span>`;

    const abMonths = e.abnormal_pay_months || 0;
    const abBadge = abMonths >= 2 ? `<span class="badge badge-danger">${abMonths}개월 (해임 검토)</span>` : abMonths === 1 ? '<span class="badge badge-warn">1개월</span>' : '<span style="color:var(--text-3);">-</span>';

    return `<tr>
      <td><strong>${escapeHtml(e.name)}</strong>${e.is_admin ? '<span class="badge badge-whale" style="margin-left:4px;">관리자</span>' : ''}</td>
      <td style="font-family:monospace; font-size:12.5px; color:var(--text-2);">${escapeHtml(e.discord_id)}</td>
      <td>${escapeHtml(e.position)}</td>
      <td>${escapeHtml(e.assigned_route)} · ${escapeHtml(e.department || '-')}</td>
      <td>${statusHtml}</td>
      <td><strong>${escapeHtml(e.monthly_trips || 0)}탕</strong></td>
      <td>${abBadge}</td>
      <td style="display:flex; gap:6px;">
        <button type="button" class="btn btn-soft btn-sm" data-fill-emp="${escapeHtml(e.discord_id)}">수정</button>
        ${e.status !== 'resigned' && e.discord_id !== adminUser.discord_id ? `<button type="button" class="btn btn-gray btn-sm" data-resign-emp="${escapeHtml(e.discord_id)}">퇴사</button>` : ''}
      </td>
    </tr>`;
  }).join('');

  tbody.querySelectorAll('[data-fill-emp]').forEach((btn) => btn.addEventListener('click', () => {
    const t = list.find((x) => x.discord_id === btn.dataset.fillEmp);
    if (!t) return;
    document.getElementById('f-emp-did').value = t.discord_id;
    document.getElementById('f-emp-name').value = t.name;
    document.getElementById('f-emp-pos').value = t.position;
    document.getElementById('f-emp-route').value = t.assigned_route;
    document.getElementById('f-emp-dept').value = t.department || '운수부';
    document.getElementById('f-emp-status').value = t.status === 'resigned' ? 'active' : t.status;
    if (document.getElementById('f-emp-leave-end')) document.getElementById('f-emp-leave-end').value = t.leave_end_date || '';
    document.getElementById('f-emp-admin').value = t.is_admin ? 'true' : 'false';
    toggleLeaveEndField();
    showToast(`${t.name}님 정보를 불러왔어요.`);
  }));

  tbody.querySelectorAll('[data-resign-emp]').forEach((btn) => btn.addEventListener('click', async () => {
    const did = btn.dataset.resignEmp;
    const t = list.find((x) => x.discord_id === did);
    if (!confirm(`${t?.name || did} 사원을 퇴사 처리할까요?`)) return;
    await supabase.from('employees').update({ status: 'resigned', is_admin: false, leave_end_date: null, resigned_at: getKSTDateString() }).eq('discord_id', did);
    await writeAuditLog(adminUser.discord_id, adminUser.name, '사원관리', '퇴사 처리', `${t?.name || ''} (${did})`);
    showToast('퇴사 처리했어요.');
    await loadAllAdminData();
  }));
}

document.getElementById('btn-save-emp').addEventListener('click', async () => {
  const discord_id = document.getElementById('f-emp-did').value.trim();
  const name = document.getElementById('f-emp-name').value.trim();
  const position = document.getElementById('f-emp-pos').value;
  const assigned_route = document.getElementById('f-emp-route').value;
  const department = document.getElementById('f-emp-dept').value.trim() || '운수부';
  const status = document.getElementById('f-emp-status').value;
  const leave_end_date = status === 'leave' ? (document.getElementById('f-emp-leave-end')?.value || null) : null;
  const is_admin = document.getElementById('f-emp-admin').value === 'true';
  const base_salary = POSITION_SALARIES[position] ?? 20000;

  if (!/^\d{17,20}$/.test(discord_id)) { showToast('디스코드 아이디(17~20자리 숫자)를 정확히 입력해 주세요.'); return; }
  if (!name) { showToast('사원명을 입력해 주세요.'); return; }
  if (status === 'leave' && !leave_end_date) { showToast('휴직 마감 기한을 선택해 주세요.'); return; }
  if (discord_id === adminUser.discord_id && !is_admin) { showToast('본인의 관리자 권한은 해제할 수 없어요.'); return; }

  const { error } = await supabase.from('employees').upsert({
    discord_id, name, position, assigned_route, department, status,
    leave_end_date: leave_end_date || null, base_salary, is_admin, updated_at: new Date().toISOString()
  });
  if (error) { showToast('저장에 실패했어요.'); return; }
  if (position === '수습사원' || status === 'probation') {
    await supabase.from('employee_trainings').upsert({ discord_id }, { onConflict: 'discord_id', ignoreDuplicates: true });
  }
  await writeAuditLog(adminUser.discord_id, adminUser.name, '사원관리', '사원 등록/수정', `${name} (${discord_id}) / ${status}`);
  showToast(`${name}님 정보를 저장했어요.`);
  await loadAllAdminData();
});

async function loadTrainings() {
  const [{ data: emps }, { data: trainings }] = await Promise.all([
    supabase.from('employees').select('*').neq('status', 'resigned').order('name'),
    supabase.from('employee_trainings').select('*')
  ]);
  const trainees = (emps || []).filter((e) => isProbationEmployee(e));
  const eduMap = new Map((trainings || []).map((t) => [t.discord_id, t]));
  const box = document.getElementById('adm-edu-list');
  if (trainees.length === 0) { box.innerHTML = `<div class="empty-box">현재 교육 대상 수습사원이 없어요</div>`; return; }

  box.innerHTML = trainees.map((e) => {
    const tr = eduMap.get(e.discord_id) || { route_edu_status:'pending', practice_status:'pending' };
    const allDone = tr.route_edu_status === 'completed' && tr.practice_status === 'completed';
    const did = escapeHtml(e.discord_id);
    return `<div style="border:1.5px solid var(--line); border-radius:18px; padding:20px; margin-bottom:14px;">
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:16px;">
        <div><strong style="font-size:17px;">${escapeHtml(e.name)}</strong> <span class="badge badge-warn">수습사원</span> <span style="font-size:13.5px; color:var(--text-3);">${escapeHtml(e.assigned_route)}</span></div>
        <div style="display:flex; gap:6px;">
          <button type="button" class="btn btn-whale btn-sm" data-save-edu="${did}">교육정보 저장</button>
          <button type="button" class="btn ${allDone ? 'btn-soft' : 'btn-gray'} btn-sm" data-promote-emp="${did}">사원 승급할게요</button>
        </div>
      </div>
      <div class="form-grid" style="margin-bottom:12px;">
        <div class="field"><label>1단계 · 노선교육</label><select id="edu-r-st-${did}"><option value="pending" ${tr.route_edu_status==='pending'?'selected':''}>대기</option><option value="in_progress" ${tr.route_edu_status==='in_progress'?'selected':''}>진행 중</option><option value="completed" ${tr.route_edu_status==='completed'?'selected':''}>이수 완료</option></select></div>
        <div class="field"><label>일정</label><input type="text" id="edu-r-dt-${did}" value="${escapeHtml(tr.route_edu_date||'')}" /></div>
        <div class="field"><label>담당자</label><input type="text" id="edu-r-ins-${did}" value="${escapeHtml(tr.route_edu_instructor||'')}" /></div>
        <div class="field"><label>안내</label><input type="text" id="edu-r-note-${did}" value="${escapeHtml(tr.route_edu_note||'')}" /></div>
      </div>
      <div class="form-grid">
        <div class="field"><label>2단계 · 운행실습</label><select id="edu-p-st-${did}"><option value="pending" ${tr.practice_status==='pending'?'selected':''}>대기</option><option value="in_progress" ${tr.practice_status==='in_progress'?'selected':''}>진행 중</option><option value="completed" ${tr.practice_status==='completed'?'selected':''}>이수 완료</option></select></div>
        <div class="field"><label>일정</label><input type="text" id="edu-p-dt-${did}" value="${escapeHtml(tr.practice_date||'')}" /></div>
        <div class="field"><label>담당자</label><input type="text" id="edu-p-ins-${did}" value="${escapeHtml(tr.practice_instructor||'')}" /></div>
        <div class="field"><label>안내 · 평가</label><input type="text" id="edu-p-note-${did}" value="${escapeHtml(tr.practice_note||'')}" /></div>
      </div>
    </div>`;
  }).join('');

  box.querySelectorAll('[data-save-edu]').forEach((btn) => btn.addEventListener('click', async () => {
    const did = btn.dataset.saveEdu;
    await supabase.from('employee_trainings').upsert({
      discord_id: did,
      route_edu_status: document.getElementById(`edu-r-st-${did}`).value,
      route_edu_date: document.getElementById(`edu-r-dt-${did}`).value.trim(),
      route_edu_instructor: document.getElementById(`edu-r-ins-${did}`).value.trim(),
      route_edu_note: document.getElementById(`edu-r-note-${did}`).value.trim(),
      practice_status: document.getElementById(`edu-p-st-${did}`).value,
      practice_date: document.getElementById(`edu-p-dt-${did}`).value.trim(),
      practice_instructor: document.getElementById(`edu-p-ins-${did}`).value.trim(),
      practice_note: document.getElementById(`edu-p-note-${did}`).value.trim(),
      updated_at: new Date().toISOString()
    });
    showToast('교육정보를 저장했어요.');
    await loadTrainings();
  }));

  box.querySelectorAll('[data-promote-emp]').forEach((btn) => btn.addEventListener('click', async () => {
    const did = btn.dataset.promoteEmp;
    if (!confirm("정규 '사원' 직급으로 승급할까요?")) return;
    await supabase.from('employees').update({ position: '사원', status: 'active', base_salary: POSITION_SALARIES['사원'], updated_at: new Date().toISOString() }).eq('discord_id', did);
    showToast('정규 사원으로 승급했어요!');
    await loadAllAdminData();
  }));
}

async function loadWorkingAndTimetables() {
  const { data: working } = await supabase.from('attendance_sessions').select('*, employees(name)').eq('status', 'working');
  const workBox = document.getElementById('adm-working-list');
  if (!working || working.length === 0) {
    workBox.innerHTML = `<div class="empty-box">지금 출근 중인 사원이 없어요</div>`;
  } else {
    workBox.innerHTML = working.map((w) => `<div class="list-item"><div><strong>${escapeHtml(w.employees?.name || '사원')}</strong><div style="font-size:13px; color:var(--text-3);">${escapeHtml(formatDateTime(w.clock_in))} 출근 · ${w.session_no}차</div></div><button type="button" class="btn btn-danger btn-sm" data-force-out="${w.id}">강제 퇴근</button></div>`).join('');
    workBox.querySelectorAll('[data-force-out]').forEach((btn) => btn.addEventListener('click', async () => {
      const sess = working.find((x) => String(x.id) === btn.dataset.forceOut);
      if (!sess || !confirm('강제 퇴근 처리할까요?')) return;
      const now = new Date();
      const mins = Math.max(1, Math.floor((now - new Date(sess.clock_in)) / 60000));
      await supabase.from('dispatches').update({ status: 'expired', expired_reason: '강제 퇴근 정리' }).eq('discord_id', sess.discord_id).eq('status', 'active');
      await supabase.from('attendance_sessions').update({ clock_out: now.toISOString(), status: 'completed', work_minutes: mins, is_forced_out: true, forced_by: adminUser.name }).eq('id', sess.id);
      await writeAuditLog(adminUser.discord_id, adminUser.name, '근태관리', '강제 퇴근', sess.employees?.name || sess.discord_id);
      showToast('강제 퇴근 처리했어요.');
      await loadAllAdminData();
    }));
  }

  const { data: tts } = await supabase.from('route_timetables').select('*').order('id');
  document.getElementById('adm-timetable-list').innerHTML = `<div class="table-wrap"><table><thead><tr><th>노선</th><th>방면</th><th>상태</th><th>출발 분(Minute)</th><th>저장</th></tr></thead><tbody>${(tts||[]).map((t) => `<tr><td><strong>${escapeHtml(t.route_no)}</strong></td><td>${escapeHtml(t.direction)}</td><td>${t.is_active?'<span class="badge badge-working">운영</span>':'<span class="badge badge-danger">폐지</span>'}</td><td><input type="text" id="tt-mins-${t.id}" value="${escapeHtml((t.minutes_list||[]).join(', '))}" ${!t.is_active?'disabled':''} /></td><td>${t.is_active?`<button type="button" class="btn btn-soft btn-sm" data-save-tt="${t.id}">수정</button>`:'-'}</td></tr>`).join('')}</tbody></table></div>`;
  document.querySelectorAll('[data-save-tt]').forEach((btn) => btn.addEventListener('click', async () => {
    const id = btn.dataset.saveTt;
    const arr = document.getElementById(`tt-mins-${id}`).value.split(',').map((v) => Number(v.trim())).filter((n) => !Number.isNaN(n) && n >= 0 && n <= 59);
    await supabase.from('route_timetables').update({ minutes_list: arr }).eq('id', id);
    showToast('시간표를 저장했어요.');
  }));
}

document.getElementById('btn-apply-adjust').addEventListener('click', async () => {
  const did = document.getElementById('adj-emp-did').value;
  const tripsVal = document.getElementById('adj-trips').value;
  const minsVal = document.getElementById('adj-minutes').value;
  const updateObj = {};
  if (tripsVal !== '') updateObj.monthly_trips = Math.max(0, Number(tripsVal));
  if (minsVal !== '') updateObj.total_work_minutes = Math.max(0, Number(minsVal));
  if (!did || Object.keys(updateObj).length === 0) { showToast('대상과 변경값을 입력해 주세요.'); return; }
  await supabase.from('employees').update(updateObj).eq('discord_id', did);
  await writeAuditLog(adminUser.discord_id, adminUser.name, '근태관리', '기록 보정', `${did}: ${JSON.stringify(updateObj)}`);
  showToast('보정을 반영했어요.');
  await loadAllAdminData();
});

async function loadPayroll() {
  const { data: period } = await supabase.from('settlement_periods').select('*').eq('status', 'open').order('id', { ascending: false }).limit(1).single();
  if (!period) return;
  document.getElementById('pay-period-info').textContent = `${period.title} (${period.start_date} ~ 지급일 ${period.pay_date})`;

  const { data: emps } = await supabase.from('employees').select('*').neq('status', 'resigned').order('name');
  for (const e of emps || []) {
    const trips = e.monthly_trips || 0;
    const { data: ex } = await supabase.from('payroll_records').select('*').eq('period_id', period.id).eq('discord_id', e.discord_id).maybeSingle();
    const isExc = Boolean(ex?.is_exception_full_pay);
    const { payRate, basePay, isNormal } = calculatePay(e, trips, isExc);
    const indB = ex?.individual_bonus || 0;
    const globB = isNormal ? period.global_bonus || 0 : 0;
    await supabase.from('payroll_records').upsert({
      period_id: period.id, discord_id: e.discord_id, emp_name: e.name, position: e.position, emp_status: e.status,
      completed_trips: trips, is_eligible: isNormal, pay_rate: payRate, is_exception_full_pay: isExc,
      base_salary: basePay, individual_bonus: indB, global_bonus: globB, total_pay: basePay + indB + globB
    }, { onConflict: 'period_id,discord_id' });
  }

  const { data: recs } = await supabase.from('payroll_records').select('*').eq('period_id', period.id).order('emp_name');
  document.getElementById('pay-eligible-count').textContent = `${(recs||[]).filter((r) => r.pay_rate === 100).length}명`;
  document.getElementById('pay-total-amount').textContent = `${(recs||[]).reduce((a, r) => a + (r.total_pay || 0), 0).toLocaleString()}원`;
  document.getElementById('pay-global-bonus').textContent = `${(period.global_bonus || 0).toLocaleString()}원`;

  const tbody = document.getElementById('adm-pay-tbody');
  tbody.innerHTML = (recs || []).map((r) => {
    const rateB = r.is_exception_full_pay ? '<span class="badge badge-whale">예외 100%</span>' : r.pay_rate === 100 ? '<span class="badge badge-working">100%</span>' : r.pay_rate > 0 ? `<span class="badge badge-warn">${r.pay_rate}%</span>` : '<span class="badge badge-off">0%</span>';
    return `<tr>
      <td><strong>${escapeHtml(r.emp_name)}</strong></td><td>${escapeHtml(r.position)}</td><td><strong>${r.completed_trips}탕</strong></td>
      <td>${rateB}</td><td>${r.base_salary.toLocaleString()}원</td><td>${(r.individual_bonus+r.global_bonus).toLocaleString()}원</td>
      <td><strong>${r.total_pay.toLocaleString()}원</strong></td>
      <td>${r.is_received ? '<span class="badge badge-completed">완료</span>' : '<span class="badge badge-off">대기</span>'}</td>
      <td style="display:flex; gap:6px; flex-wrap:wrap;">
        ${r.completed_trips < 10 ? `<button type="button" class="btn btn-gray btn-sm" data-toggle-exc="${r.id}" data-cur-exc="${r.is_exception_full_pay?'1':'0'}">${r.is_exception_full_pay?'예외해제':'예외정상'}</button>` : ''}
        <button type="button" class="btn btn-soft btn-sm" data-ind-bonus="${r.id}">추가수당</button>
        ${!r.is_received && r.total_pay > 0 ? `<button type="button" class="btn btn-whale btn-sm" data-mark-paid="${r.id}">수령완료</button>` : ''}
      </td></tr>`;
  }).join('');

  tbody.querySelectorAll('[data-toggle-exc]').forEach((b) => b.addEventListener('click', async () => {
    await supabase.from('payroll_records').update({ is_exception_full_pay: b.dataset.curExc !== '1' }).eq('id', b.dataset.toggleExc);
    await loadPayroll();
  }));
  tbody.querySelectorAll('[data-ind-bonus]').forEach((b) => b.addEventListener('click', async () => {
    const val = prompt('추가수당(원):', '5000'); if (val === null) return;
    await supabase.from('payroll_records').update({ individual_bonus: Math.max(0, Number(val)||0) }).eq('id', b.dataset.indBonus);
    await loadPayroll();
  }));
  tbody.querySelectorAll('[data-mark-paid]').forEach((b) => b.addEventListener('click', async () => {
    await supabase.from('payroll_records').update({ is_received: true, received_at: new Date().toISOString(), received_by: adminUser.name }).eq('id', b.dataset.markPaid);
    await loadPayroll();
  }));
}

document.getElementById('btn-set-global-bonus').addEventListener('click', async () => {
  const val = prompt('전체 보너스(원):', '10000'); if (val === null) return;
  await supabase.from('settlement_periods').update({ global_bonus: Math.max(0, Number(val)||0) }).eq('status', 'open');
  await loadPayroll();
});
document.getElementById('btn-reset-bonus').addEventListener('click', async () => {
  if (!confirm('보너스를 초기화할까요?')) return;
  await supabase.from('settlement_periods').update({ global_bonus: 0 }).eq('status', 'open');
  await supabase.from('payroll_records').update({ individual_bonus: 0, global_bonus: 0 }).gt('id', 0);
  await loadPayroll();
});
document.getElementById('btn-confirm-payroll').addEventListener('click', async () => {
  if (!confirm('정산을 확정하고 누적 탕수를 0으로 초기화할까요?')) return;
  const { data: openP } = await supabase.from('settlement_periods').select('*').eq('status', 'open').order('id', { ascending: false }).limit(1).single();
  if (openP) {
    const { data: recs } = await supabase.from('payroll_records').select('discord_id, pay_rate, emp_status').eq('period_id', openP.id);
    for (const r of recs || []) {
      if (r.emp_status === 'leave') continue;
      const { data: cur } = await supabase.from('employees').select('abnormal_pay_months').eq('discord_id', r.discord_id).single();
      await supabase.from('employees').update({ abnormal_pay_months: r.pay_rate < 100 ? (cur?.abnormal_pay_months || 0) + 1 : 0 }).eq('discord_id', r.discord_id);
    }
    await supabase.from('settlement_periods').update({ status: 'confirmed', confirmed_at: new Date().toISOString(), confirmed_by: adminUser.name }).eq('id', openP.id);
  }
  const now = new Date();
  const next = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  const payDate = getThirdSaturday(next.getFullYear(), next.getMonth() + 1);
  await supabase.from('settlement_periods').insert({ title: `${next.getFullYear()}년 ${next.getMonth()+1}월 정기 정산`, start_date: getKSTDateString(), pay_date: payDate, status: 'open' });
  await supabase.from('employees').update({ monthly_trips: 0 }).neq('discord_id', '');
  showToast('정산을 확정했어요.');
  await loadAllAdminData();
});

async function loadDailySummary() {
  const today = getKSTDateString();
  const [{ data: emps }, { data: sessions }, { data: roundTrips }] = await Promise.all([
    supabase.from('employees').select('*').neq('status', 'resigned').order('name'),
    supabase.from('attendance_sessions').select('*').eq('work_date', today),
    supabase.from('round_trips').select('*').eq('work_date', today)
  ]);
  const r101 = (roundTrips || []).filter((r) => r.route_no === '101번').length;
  const r202 = (roundTrips || []).filter((r) => r.route_no === '202번').length;
  let wCnt = 0, dCnt = 0, oCnt = 0;
  document.getElementById('daily-emp-tbody').innerHTML = (emps || []).map((e) => {
    const myS = (sessions || []).filter((s) => s.discord_id === e.discord_id);
    let st = '<span class="badge badge-off">미근무</span>';
    if (e.status === 'leave') { oCnt++; st = `<span class="badge badge-leave">휴직${e.leave_end_date?` (~${escapeHtml(e.leave_end_date)})`:''}</span>`; }
    else if (myS.some((s) => s.status === 'working')) { wCnt++; st = '<span class="badge badge-working">출근 중</span>'; }
    else if (myS.length > 0) { dCnt++; st = '<span class="badge badge-completed">근무 완료</span>'; }
    else oCnt++;
    const mins = myS.reduce((a, s) => a + (s.work_minutes || 0), 0);
    const trips = (roundTrips || []).filter((r) => r.discord_id === e.discord_id).length;
    return `<tr><td><strong>${escapeHtml(e.name)}</strong></td><td>${escapeHtml(e.position)}</td><td>${escapeHtml(e.assigned_route)}</td><td>${st}</td><td>${escapeHtml(formatMinutes(mins))}</td><td><strong>${trips}탕</strong></td></tr>`;
  }).join('');
  document.getElementById('daily-total-trips').textContent = `${(roundTrips||[]).length}탕`;
  document.getElementById('daily-route-trips').textContent = `${r101} / ${r202}`;
  document.getElementById('daily-att-counts').textContent = `${wCnt} / ${dCnt}`;
  document.getElementById('daily-off-count').textContent = `${oCnt}명`;
}
document.getElementById('btn-run-daily-agg').addEventListener('click', async () => { await loadDailySummary(); showToast('오늘 현황을 갱신했어요.'); });

async function loadLogsAndReports() {
  const [{ data: reports }, { data: logs }] = await Promise.all([
    supabase.from('work_reports').select('*').order('created_at', { ascending: false }).limit(30),
    supabase.from('audit_logs').select('*').order('created_at', { ascending: false }).limit(60)
  ]);

  const reportList = reports || [];
  const reportContainer = document.getElementById('adm-work-reports');
  if (reportList.length === 0) {
    reportContainer.innerHTML = `<div class="empty-box">보고서가 없어요</div>`;
  } else {
    reportContainer.innerHTML = `<div class="table-wrap"><table><thead><tr><th>날짜</th><th>사원</th><th>근무 · 탕수</th><th>사고 · 특이사항</th><th>근무증명사진</th><th>관리자 한마디</th></tr></thead><tbody>
      ${reportList.map((r, idx) => {
        const hasPhoto = typeof r.photo_data === 'string' && VALID_PHOTO_RE.test(r.photo_data);
        const photoCell = hasPhoto
          ? `<button type="button" data-view-photo-idx="${idx}" style="border:none; background:none; padding:0; cursor:pointer; display:flex; align-items:center; gap:8px;"><img src="${r.photo_data}" alt="증명사진" style="width:48px; height:48px; object-fit:cover; border-radius:10px; border:1px solid var(--line);" /><span class="badge badge-whale">크게 보기</span></button>`
          : '<span style="color:var(--text-3); font-size:13px;">미첨부</span>';
        return `<tr>
          <td>${escapeHtml(r.work_date)} (${r.session_no}차)</td>
          <td><strong>${escapeHtml(r.emp_name)}</strong></td>
          <td>${escapeHtml(formatMinutes(r.work_minutes))} · <strong>${r.session_trips}탕</strong></td>
          <td>${r.has_accident ? '<span class="badge badge-danger">사고</span> ' : ''}${escapeHtml(r.special_notes || '-')}</td>
          <td>${photoCell}</td>
          <td>
            ${r.admin_comment ? `<div style="font-size:13px; color:var(--whale); margin-bottom:6px;">${escapeHtml(r.admin_comment)}</div>` : ''}
            <button type="button" class="btn btn-soft btn-sm" data-comment-rep="${r.id}" data-cur-cmt="${escapeHtml(r.admin_comment || '')}">${r.admin_comment ? '한마디 수정' : '한마디 남기기'}</button>
          </td>
        </tr>`;
      }).join('')}
    </tbody></table></div>`;

    reportContainer.querySelectorAll('[data-view-photo-idx]').forEach((btn) => btn.addEventListener('click', () => {
      const rep = reportList[Number(btn.dataset.viewPhotoIdx)];
      if (!rep || !VALID_PHOTO_RE.test(rep.photo_data)) return;
      document.getElementById('photo-modal-meta').textContent = `${rep.emp_name} · ${rep.work_date} (${rep.session_no}차) · ${rep.session_trips}탕`;
      document.getElementById('photo-modal-img').src = rep.photo_data;
      photoModal.classList.add('open');
    }));

    reportContainer.querySelectorAll('[data-comment-rep]').forEach((btn) => btn.addEventListener('click', async () => {
      const repId = Number(btn.dataset.commentRep);
      const text = prompt('근무자에게 남길 관리자 한마디를 입력해 주세요:', btn.dataset.curCmt || '');
      if (text === null) return;
      const trimmed = text.trim();
      await supabase.from('work_reports').update({
        admin_comment: trimmed || null,
        admin_comment_by: trimmed ? adminUser.name : null,
        admin_comment_at: trimmed ? new Date().toISOString() : null
      }).eq('id', repId);
      await writeAuditLog(adminUser.discord_id, adminUser.name, '근무보고', '관리자 한마디 등록', `ID:${repId}`);
      showToast('관리자 한마디를 남겼어요.');
      await loadLogsAndReports();
    }));
  }

  document.getElementById('adm-audit-tbody').innerHTML = (logs || []).map((l) => `<tr><td>${escapeHtml(formatDateTime(l.created_at))}</td><td>${escapeHtml(l.actor_name||'-')}</td><td><span class="badge badge-whale">${escapeHtml(l.category)}</span></td><td><strong>${escapeHtml(l.action)}</strong></td><td>${escapeHtml(l.details||'-')}</td></tr>`).join('');
}

document.getElementById('btn-export-backup').addEventListener('click', async () => {
  const tables = ['employees','employee_trainings','route_timetables','settlement_periods','attendance_sessions','dispatches','dispatch_logs','round_trips','work_reports','payroll_records','daily_summaries','notices','praises','complaints'];
  const backup = { exported_at: new Date().toISOString() };
  for (const t of tables) {
    const { data } = await supabase.from(t).select('*');
    backup[t] = data || [];
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' }));
  a.download = `samsan_backup_${getKSTDateString()}.json`;
  a.click();
  showToast('백업 파일을 내려받았어요.');
});

supabase.auth.onAuthStateChange((e) => { if (e === 'SIGNED_IN' || e === 'SIGNED_OUT') checkAdminSession(); });
checkAdminSession();
