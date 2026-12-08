import {
  supabase,
  ADMIN_CODES,
  POSITION_SALARIES,
  getKSTDateString,
  formatTime,
  formatDateTime,
  formatMinutes,
  runAutoMaintenance,
  writeAuditLog,
  showToast
} from './supabase-client.js';

let adminEmp = null;

// 탭 전환
document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById(btn.dataset.tab).classList.add('active');
  });
});

async function verifyAdminAccess(code) {
  if (!ADMIN_CODES.includes(code)) return false;

  const { data: emp } = await supabase
    .from('employees')
    .select('*')
    .eq('emp_code', code)
    .single();

  if (!emp) return false;
  adminEmp = emp;
  localStorage.setItem('samsan_emp_code', code);

  document.getElementById('admin-badge').textContent = `관리자: ${emp.name}(${emp.emp_code})`;
  document.getElementById('admin-auth-modal').classList.remove('open');
  document.getElementById('admin-main').style.display = 'block';
  await loadAllAdminData();
  return true;
}

async function initAdminPage() {
  const saved = localStorage.getItem('samsan_emp_code');
  if (saved && ADMIN_CODES.includes(saved)) {
    const ok = await verifyAdminAccess(saved);
    if (ok) return;
  }
  document.getElementById('admin-auth-modal').classList.add('open');
}

document.getElementById('btn-admin-verify').addEventListener('click', async () => {
  const code = document.getElementById('admin-pin-input').value.trim();
  const ok = await verifyAdminAccess(code);
  if (!ok) {
    showToast('접근 권한이 없는 사원번호입니다. (이호선·오겸경·어드민 전용)');
  }
});

async function loadAllAdminData() {
  await runAutoMaintenance();
  await Promise.all([
    loadEmployees(),
    loadWorkingAndTimetables(),
    loadPayroll(),
    loadDailySummary(),
    loadLogsAndReports()
  ]);
}

// 1. 사원관리 로드
async function loadEmployees() {
  const { data: emps } = await supabase
    .from('employees')
    .select('*')
    .order('status', { ascending: true })
    .order('emp_code', { ascending: true });

  const statusBadge = {
    active: '<span class="badge badge-working">재직</span>',
    probation: '<span class="badge badge-warn">수습</span>',
    resigned: '<span class="badge badge-off">퇴사</span>'
  };

  const tbody = document.getElementById('adm-emp-tbody');
  tbody.innerHTML = (emps || [])
    .map(
      (e) => `
      <tr>
        <td><strong>${e.emp_code}</strong></td>
        <td>${e.name} ${e.nickname ? `(${e.nickname})` : ''}</td>
        <td>${e.position} · ${(e.base_salary || 0).toLocaleString()}원</td>
        <td>${e.assigned_route} · ${e.department || '-'}</td>
        <td>${statusBadge[e.status] || e.status}</td>
        <td><strong>${e.monthly_trips || 0}탕</strong></td>
        <td>${formatMinutes(e.total_work_minutes || 0)}</td>
        <td style="display:flex; gap:6px;">
          <button type="button" class="btn btn-secondary btn-sm" data-fill-emp="${e.emp_code}">수정</button>
          ${
            e.status !== 'resigned'
              ? `<button type="button" class="btn btn-danger btn-sm" data-resign-emp="${e.emp_code}">퇴사처리</button>`
              : ''
          }
        </td>
      </tr>
    `
    )
    .join('');

  tbody.querySelectorAll('[data-fill-emp]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = emps.find((x) => x.emp_code === btn.dataset.fillEmp);
      if (!target) return;
      document.getElementById('f-emp-code').value = target.emp_code;
      document.getElementById('f-emp-name').value = target.name;
      document.getElementById('f-emp-nick').value = target.nickname || '';
      document.getElementById('f-emp-pos').value = target.position;
      document.getElementById('f-emp-route').value = target.assigned_route;
      document.getElementById('f-emp-dept').value = target.department || '운수부';
      document.getElementById('f-emp-status').value = target.status;
      showToast(`${target.name} 사원 정보를 상단 입력폼에 불러왔습니다.`);
    });
  });

  tbody.querySelectorAll('[data-resign-emp]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const code = btn.dataset.resignEmp;
      if (!confirm(`사번 ${code} 사원을 퇴사 처리할까요? 과거 기록은 보존되며 신규 배차에서 제외됩니다.`)) return;
      await supabase
        .from('employees')
        .update({ status: 'resigned', resigned_at: getKSTDateString() })
        .eq('emp_code', code);

      await writeAuditLog(adminEmp.emp_code, adminEmp.name, '사원관리', '퇴사 처리', `사번 ${code}`);
      showToast('퇴사 처리되었습니다. 과거 기록은 모두 보존됩니다.');
      await loadAllAdminData();
    });
  });
}

// 사원 등록 / 수정 저장
document.getElementById('btn-save-emp').addEventListener('click', async () => {
  const emp_code = document.getElementById('f-emp-code').value.trim();
  const name = document.getElementById('f-emp-name').value.trim();
  const nickname = document.getElementById('f-emp-nick').value.trim() || name;
  const position = document.getElementById('f-emp-pos').value;
  const assigned_route = document.getElementById('f-emp-route').value;
  const department = document.getElementById('f-emp-dept').value.trim() || '운수부';
  const status = document.getElementById('f-emp-status').value;
  const base_salary = POSITION_SALARIES[position] || 18000;

  if (!/^\d{4}$/.test(emp_code) || !name) {
    showToast('4자리 사원번호와 사원명을 정확히 입력해 주세요.');
    return;
  }

  const { error } = await supabase.from('employees').upsert({
    emp_code,
    name,
    nickname,
    position,
    assigned_route,
    department,
    status,
    base_salary,
    is_admin: ADMIN_CODES.includes(emp_code),
    updated_at: new Date().toISOString()
  });

  if (error) {
    showToast('사원 저장 실패: ' + error.message);
    return;
  }

  await writeAuditLog(adminEmp.emp_code, adminEmp.name, '사원관리', '사원 등록/수정', `${name}(${emp_code}) / ${position} / ${status}`);
  showToast(`${name}(${emp_code}) 사원 정보가 저장되었습니다.`);
  await loadAllAdminData();
});

// 2. 근태(강제퇴근) 및 기본 배차시간표 로드
async function loadWorkingAndTimetables() {
  const { data: working } = await supabase
    .from('attendance_sessions')
    .select('*, employees(name, position)')
    .eq('status', 'working');

  const workBox = document.getElementById('adm-working-list');
  if (!working || working.length === 0) {
    workBox.innerHTML = `<div class="empty-state">현재 출근 중인 사원이 없습니다.</div>`;
  } else {
    workBox.innerHTML = `
      <div class="table-wrap">
        <table>
          <thead><tr><th>사번</th><th>사원명</th><th>출근시각</th><th>세션</th><th>강제 퇴근</th></tr></thead>
          <tbody>
            ${working
              .map(
                (w) => `<tr>
                  <td>${w.emp_code}</td>
                  <td>${w.employees?.name || w.emp_code}</td>
                  <td>${formatDateTime(w.clock_in)}</td>
                  <td>${w.session_no}차</td>
                  <td><button type="button" class="btn btn-danger btn-sm" data-force-out="${w.id}">강제 퇴근 처리</button></td>
                </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>
    `;

    workBox.querySelectorAll('[data-force-out]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const sess = working.find((x) => String(x.id) === btn.dataset.forceOut);
        if (!sess) return;
        const now = new Date();
        const mins = Math.max(1, Math.floor((now - new Date(sess.clock_in)) / 60000));

        // 미완료 운행이 있다면 만료 정리 후 강제 퇴근
        await supabase
          .from('dispatches')
          .update({ status: 'expired', expired_reason: '관리자 강제 퇴근에 의한 정리' })
          .eq('emp_code', sess.emp_code)
          .eq('status', 'active');

        await supabase
          .from('attendance_sessions')
          .update({
            clock_out: now.toISOString(),
            status: 'completed',
            work_minutes: mins,
            is_forced_out: true,
            forced_by: adminEmp.name
          })
          .eq('id', sess.id);

        await writeAuditLog(adminEmp.emp_code, adminEmp.name, '근태관리', '강제 퇴근 처리', `사번 ${sess.emp_code}`);
        showToast('강제 퇴근 처리가 완료되었습니다.');
        await loadAllAdminData();
      });
    });
  }

  // 기본 배차시간표
  const { data: tts } = await supabase.from('route_timetables').select('*').order('id', { ascending: true });
  document.getElementById('adm-timetable-list').innerHTML = `
    <div class="table-wrap">
      <table>
        <thead><tr><th>노선</th><th>방면</th><th>상태</th><th>출발 분(Minute) 목록</th><th>저장</th></tr></thead>
        <tbody>
          ${(tts || [])
            .map(
              (t) => `<tr>
                <td><strong>${t.route_no}</strong></td>
                <td>${t.direction}</td>
                <td>${t.is_active ? '<span class="badge badge-working">운영중</span>' : '<span class="badge badge-danger">폐지</span>'}</td>
                <td><input type="text" id="tt-mins-${t.id}" value="${(t.minutes_list || []).join(', ')}" ${!t.is_active ? 'disabled' : ''} /></td>
                <td>${t.is_active ? `<button type="button" class="btn btn-secondary btn-sm" data-save-tt="${t.id}">시간표 수정</button>` : '-'}</td>
              </tr>`
            )
            .join('')}
        </tbody>
      </table>
    </div>
  `;

  document.querySelectorAll('[data-save-tt]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.saveTt;
      const raw = document.getElementById(`tt-mins-${id}`).value;
      const arr = raw
        .split(',')
        .map((v) => Number(v.trim()))
        .filter((n) => !Number.isNaN(n) && n >= 0 && n <= 59);

      await supabase.from('route_timetables').update({ minutes_list: arr }).eq('id', id);
      await writeAuditLog(adminEmp.emp_code, adminEmp.name, '배차관리', '기본 배차시간표 변경', `ID:${id} -> [${arr.join(',')}]`);
      showToast('기본 배차시간표가 변경되었습니다.');
    });
  });
}

// 근무시간 / 탕수 보정
document.getElementById('btn-apply-adjust').addEventListener('click', async () => {
  const code = document.getElementById('adj-emp-code').value.trim();
  const tripsVal = document.getElementById('adj-trips').value;
  const minsVal = document.getElementById('adj-minutes').value;

  if (!/^\d{4}$/.test(code)) {
    showToast('대상 사원번호 4자리를 입력하세요.');
    return;
  }

  const updateObj = {};
  if (tripsVal !== '') updateObj.monthly_trips = Number(tripsVal);
  if (minsVal !== '') updateObj.total_work_minutes = Number(minsVal);

  if (Object.keys(updateObj).length === 0) {
    showToast('변경할 탕수 또는 근무시간을 입력하세요.');
    return;
  }

  await supabase.from('employees').update(updateObj).eq('emp_code', code);
  await writeAuditLog(adminEmp.emp_code, adminEmp.name, '근태관리', '탕수/근무시간 보정', `사번 ${code}: ${JSON.stringify(updateObj)}`);
  showToast('보정이 완료되었습니다.');
  await loadAllAdminData();
});

// 3. 급여정산 및 보너스 관리
async function loadPayroll() {
  const { data: period } = await supabase
    .from('settlement_periods')
    .select('*')
    .eq('status', 'open')
    .order('id', { ascending: false })
    .limit(1)
    .single();

  if (!period) return;
  document.getElementById('pay-period-info').textContent =
    `정산기간: ${period.title} (${period.start_date} ~ 지급일 ${period.pay_date})`;

  const { data: emps } = await supabase
    .from('employees')
    .select('*')
    .neq('status', 'resigned')
    .order('emp_code', { ascending: true });

  // 각 사원별 현재 정산기간 payroll_records 동기화
  for (const e of emps || []) {
    const trips = e.monthly_trips || 0;
    const isEligible = trips >= 10;
    const base = isEligible ? POSITION_SALARIES[e.position] || e.base_salary || 18000 : 0;

    const { data: existingRec } = await supabase
      .from('payroll_records')
      .select('*')
      .eq('period_id', period.id)
      .eq('emp_code', e.emp_code)
      .maybeSingle();

    const indBonus = existingRec?.individual_bonus || 0;
    const globBonus = period.global_bonus || 0;
    const totalPay = isEligible ? base + indBonus + globBonus : indBonus;

    await supabase.from('payroll_records').upsert(
      {
        period_id: period.id,
        emp_code: e.emp_code,
        emp_name: e.name,
        position: e.position,
        emp_status: e.status,
        completed_trips: trips,
        is_eligible: isEligible,
        base_salary: base,
        individual_bonus: indBonus,
        global_bonus: isEligible ? globBonus : 0,
        total_pay: totalPay
      },
      { onConflict: 'period_id,emp_code' }
    );
  }

  const { data: recs } = await supabase
    .from('payroll_records')
    .select('*')
    .eq('period_id', period.id)
    .order('emp_code', { ascending: true });

  const eligibleList = (recs || []).filter((r) => r.is_eligible);
  const totalScheduled = (recs || []).reduce((acc, r) => acc + (r.total_pay || 0), 0);

  document.getElementById('pay-eligible-count').textContent = `${eligibleList.length}명`;
  document.getElementById('pay-total-amount').textContent = `${totalScheduled.toLocaleString()}원`;
  document.getElementById('pay-global-bonus').textContent = `${(period.global_bonus || 0).toLocaleString()}원`;

  const tbody = document.getElementById('adm-pay-tbody');
  tbody.innerHTML = (recs || [])
    .map(
      (r) => `
      <tr>
        <td><strong>${r.emp_code}</strong> · ${r.emp_name}</td>
        <td>${r.emp_status === 'probation' ? '<span class="badge badge-warn">수습</span> ' : ''}${r.position}</td>
        <td><strong>${r.completed_trips}탕</strong></td>
        <td>${r.is_eligible ? '<span class="badge badge-working">충족</span>' : '<span class="badge badge-off">미달</span>'}</td>
        <td>${r.base_salary.toLocaleString()}원</td>
        <td>${(r.individual_bonus + r.global_bonus).toLocaleString()}원</td>
        <td><strong>${r.total_pay.toLocaleString()}원</strong></td>
        <td>${r.is_received ? `<span class="badge badge-completed">수령완료 (${formatTime(r.received_at)})</span>` : '<span class="badge badge-off">미수령</span>'}</td>
        <td style="display:flex; gap:6px;">
          <button type="button" class="btn btn-secondary btn-sm" data-ind-bonus="${r.id}">개별보너스</button>
          ${
            !r.is_received && r.total_pay > 0
              ? `<button type="button" class="btn btn-primary btn-sm" data-mark-paid="${r.id}">수령완료</button>`
              : ''
          }
        </td>
      </tr>
    `
    )
    .join('');

  tbody.querySelectorAll('[data-ind-bonus]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const val = prompt('설정할 개별 보너스 금액(원)을 입력하세요:', '5000');
      if (val === null) return;
      const bonus = Math.max(0, Number(val) || 0);
      await supabase.from('payroll_records').update({ individual_bonus: bonus }).eq('id', btn.dataset.indBonus);
      await writeAuditLog(adminEmp.emp_code, adminEmp.name, '급여정산', '개별 보너스 설정', `레코드 ID:${btn.dataset.indBonus} -> ${bonus}원`);
      showToast('개별 보너스가 반영되었습니다.');
      await loadPayroll();
    });
  });

  tbody.querySelectorAll('[data-mark-paid]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await supabase
        .from('payroll_records')
        .update({
          is_received: true,
          received_at: new Date().toISOString(),
          received_by: adminEmp.name
        })
        .eq('id', btn.dataset.markPaid);

      await writeAuditLog(adminEmp.emp_code, adminEmp.name, '급여정산', '급여 수령 완료 처리', `레코드 ID:${btn.dataset.markPaid}`);
      showToast('급여 수령 완료 처리되었습니다.');
      await loadPayroll();
    });
  });
}

document.getElementById('btn-set-global-bonus').addEventListener('click', async () => {
  const val = prompt('지급 대상자(10탕 이상) 전체 보너스 금액(원)을 입력하세요:', '10000');
  if (val === null) return;
  const bonus = Math.max(0, Number(val) || 0);
  await supabase.from('settlement_periods').update({ global_bonus: bonus }).eq('status', 'open');
  await writeAuditLog(adminEmp.emp_code, adminEmp.name, '급여정산', '전체 보너스 설정', `${bonus}원`);
  showToast('전체 보너스가 설정되었습니다.');
  await loadPayroll();
});

document.getElementById('btn-reset-bonus').addEventListener('click', async () => {
  await supabase.from('settlement_periods').update({ global_bonus: 0 }).eq('status', 'open');
  await supabase.from('payroll_records').update({ individual_bonus: 0, global_bonus: 0 }).gt('id', 0);
  await writeAuditLog(adminEmp.emp_code, adminEmp.name, '급여정산', '보너스 초기화', '전체/개별 보너스 0원 초기화');
  showToast('모든 보너스가 초기화되었습니다.');
  await loadPayroll();
});

document.getElementById('btn-confirm-payroll').addEventListener('click', async () => {
  if (!confirm('현재 정산기간의 실적을 확정하고, 모든 사원의 누적 탕수를 0으로 초기화하여 새 정산기간을 시작할까요?')) return;

  const { data: openPeriod } = await supabase
    .from('settlement_periods')
    .select('*')
    .eq('status', 'open')
    .order('id', { ascending: false })
    .limit(1)
    .single();

  if (openPeriod) {
    await supabase
      .from('settlement_periods')
      .update({
        status: 'confirmed',
        confirmed_at: new Date().toISOString(),
        confirmed_by: adminEmp.name
      })
      .eq('id', openPeriod.id);
  }

  const today = getKSTDateString();
  await supabase.from('settlement_periods').insert({
    title: `${today} 개시 정기 정산`,
    start_date: today,
    pay_date: today,
    status: 'open'
  });

  // 새 정산기간 시작을 위한 사원 누적 탕수 초기화 (과거 정산 내역은 payroll_records에 보존)
  await supabase.from('employees').update({ monthly_trips: 0 }).neq('emp_code', '');

  await writeAuditLog(adminEmp.emp_code, adminEmp.name, '급여정산', '정산 확정 및 새 기간 시작', '누적 탕수 초기화 완료');
  showToast('정산이 확정되었으며 새로운 정산기간이 시작되었습니다.');
  await loadAllAdminData();
});

// 4. 일일 운영현황 집계
async function loadDailySummary() {
  const today = getKSTDateString();
  const [{ data: emps }, { data: sessions }, { data: roundTrips }] = await Promise.all([
    supabase.from('employees').select('*').neq('status', 'resigned').order('emp_code'),
    supabase.from('attendance_sessions').select('*').eq('work_date', today),
    supabase.from('round_trips').select('*').eq('work_date', today)
  ]);

  const r101 = (roundTrips || []).filter((r) => r.route_no === '101번').length;
  const r202 = (roundTrips || []).filter((r) => r.route_no === '202번').length;
  let workingCnt = 0;
  let doneCnt = 0;
  let offCnt = 0;

  const rows = (emps || []).map((e) => {
    const mySess = (sessions || []).filter((s) => s.emp_code === e.emp_code);
    const isWorking = mySess.some((s) => s.status === 'working');
    let statusHtml = '<span class="badge badge-off">미근무</span>';
    if (isWorking) {
      workingCnt++;
      statusHtml = '<span class="badge badge-working">출근 중</span>';
    } else if (mySess.length > 0) {
      doneCnt++;
      statusHtml = '<span class="badge badge-completed">근무 완료</span>';
    } else {
      offCnt++;
    }

    const mins = mySess.reduce((acc, s) => acc + (s.work_minutes || 0), 0);
    const trips = (roundTrips || []).filter((r) => r.emp_code === e.emp_code).length;

    return `
      <tr>
        <td>${e.emp_code}</td>
        <td><strong>${e.name}</strong></td>
        <td>${e.assigned_route}</td>
        <td>${statusHtml}</td>
        <td>${formatMinutes(mins)}</td>
        <td><strong>${trips}탕</strong></td>
      </tr>
    `;
  });

  document.getElementById('daily-total-trips').textContent = `${(roundTrips || []).length}탕`;
  document.getElementById('daily-route-trips').textContent = `${r101} / ${r202}탕`;
  document.getElementById('daily-att-counts').textContent = `${workingCnt}명 / ${doneCnt}명`;
  document.getElementById('daily-off-count').textContent = `${offCnt}명`;
  document.getElementById('daily-emp-tbody').innerHTML = rows.join('');

  await supabase.from('daily_summaries').upsert({
    summary_date: today,
    total_trips: (roundTrips || []).length,
    route_101_trips: r101,
    route_202_trips: r202,
    working_count: workingCnt,
    completed_count: doneCnt,
    off_count: offCnt,
    updated_at: new Date().toISOString()
  });
}

document.getElementById('btn-run-daily-agg').addEventListener('click', async () => {
  await loadDailySummary();
  await writeAuditLog(adminEmp.emp_code, adminEmp.name, '운영현황', '일일 운영현황 수동 집계', getKSTDateString());
  showToast('일일 운영현황 집계가 갱신되었습니다.');
});

// 5. 근무보고서 · 관리자 전용 로그 · 백업
async function loadLogsAndReports() {
  const [{ data: reports }, { data: logs }] = await Promise.all([
    supabase.from('work_reports').select('*').order('created_at', { ascending: false }).limit(30),
    supabase.from('audit_logs').select('*').order('created_at', { ascending: false }).limit(60)
  ]);

  document.getElementById('adm-work-reports').innerHTML =
    !reports || reports.length === 0
      ? `<div class="empty-state">등록된 근무보고서가 없습니다.</div>`
      : `<div class="table-wrap"><table><thead><tr><th>날짜</th><th>사원</th><th>근무시간</th><th>완료탕수</th><th>사고여부</th><th>특이사항</th></tr></thead><tbody>
          ${reports
            .map(
              (r) => `<tr>
                <td>${r.work_date} (${r.session_no}차)</td>
                <td>${r.emp_name}(${r.emp_code})</td>
                <td>${formatMinutes(r.work_minutes)}</td>
                <td>${r.session_trips}탕</td>
                <td>${r.has_accident ? '<span class="badge badge-danger">사고발생</span>' : '정상'}</td>
                <td>${r.special_notes || '-'}</td>
              </tr>`
            )
            .join('')}
        </tbody></table></div>`;

  document.getElementById('adm-audit-tbody').innerHTML = (logs || [])
    .map(
      (l) => `
      <tr>
        <td>${formatDateTime(l.created_at)}</td>
        <td>${l.actor_name} (${l.actor_code})</td>
        <td><span class="badge badge-whale">${l.category}</span></td>
        <td><strong>${l.action}</strong></td>
        <td>${l.details || '-'}</td>
      </tr>
    `
    )
    .join('');
}

// 데이터 백업 JSON 다운로드
document.getElementById('btn-export-backup').addEventListener('click', async () => {
  const tables = [
    'employees',
    'route_timetables',
    'settlement_periods',
    'attendance_sessions',
    'dispatches',
    'dispatch_logs',
    'round_trips',
    'work_reports',
    'payroll_records',
    'daily_summaries'
  ];
  const backup = { exported_at: new Date().toISOString() };
  for (const t of tables) {
    const { data } = await supabase.from(t).select('*');
    backup[t] = data || [];
  }

  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `samsan_oms_backup_${getKSTDateString()}.json`;
  a.click();

  await writeAuditLog(adminEmp.emp_code, adminEmp.name, '시스템', '전체 데이터 백업 다운로드', a.download);
  showToast('백업 JSON 파일이 다운로드되었습니다.');
});

initAdminPage();