import {
  supabase,
  ADMIN_CODES,
  POSITION_SALARIES,
  isProbationEmployee,
  calculatePay,
  getThirdSaturday,
  getKSTDateString,
  formatDateTime,
  formatMinutes,
  runAutoMaintenance,
  writeAuditLog,
  showToast
} from './supabase-client.js';

let adminEmp = null;

document.querySelectorAll('.seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.seg-btn').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById(btn.dataset.tab).classList.add('active');
  });
});

document.getElementById('f-emp-pos').addEventListener('change', (e) => {
  const statusEl = document.getElementById('f-emp-status');
  if (e.target.value === '수습사원') {
    statusEl.value = 'probation';
  } else if (statusEl.value === 'probation') {
    statusEl.value = 'active';
  }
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

  document.getElementById('admin-badge').textContent = `${emp.name}`;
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
  if (!ok) showToast('권한이 없는 번호예요.');
});

document.getElementById('admin-pin-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') document.getElementById('btn-admin-verify').click();
});

async function loadAllAdminData() {
  await runAutoMaintenance();
  await Promise.all([
    loadEmployees(),
    loadTrainings(),
    loadWorkingAndTimetables(),
    loadPayroll(),
    loadDailySummary(),
    loadLogsAndReports()
  ]);
}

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
    .map((e) => {
      const abMonths = e.abnormal_pay_months || 0;
      const abBadge =
        abMonths >= 2
          ? `<span class="badge badge-danger">${abMonths}개월 (해임 검토)</span>`
          : abMonths === 1
          ? `<span class="badge badge-warn">1개월</span>`
          : '<span style="color:var(--text-3);">-</span>';

      return `
        <tr>
          <td><strong>${e.emp_code}</strong></td>
          <td>${e.name} ${e.nickname && e.nickname !== e.name ? `(${e.nickname})` : ''}</td>
          <td>${e.position}</td>
          <td>${e.assigned_route} · ${e.department || '-'}</td>
          <td>${statusBadge[e.status] || e.status}</td>
          <td><strong>${e.monthly_trips || 0}탕</strong></td>
          <td>${abBadge}</td>
          <td style="display:flex; gap:6px;">
            <button type="button" class="btn btn-soft btn-sm" data-fill-emp="${e.emp_code}">수정</button>
            ${e.status !== 'resigned' ? `<button type="button" class="btn btn-gray btn-sm" data-resign-emp="${e.emp_code}">퇴사</button>` : ''}
          </td>
        </tr>
      `;
    })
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
      showToast(`${target.name}님 정보를 불러왔어요.`);
    });
  });

  tbody.querySelectorAll('[data-resign-emp]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const code = btn.dataset.resignEmp;
      if (!confirm(`${code}번 사원을 퇴사 처리할까요?`)) return;
      await supabase
        .from('employees')
        .update({ status: 'resigned', resigned_at: getKSTDateString() })
        .eq('emp_code', code);

      await writeAuditLog(adminEmp.emp_code, adminEmp.name, '사원관리', '퇴사 처리', `사번 ${code}`);
      showToast('퇴사 처리했어요.');
      await loadAllAdminData();
    });
  });
}

document.getElementById('btn-save-emp').addEventListener('click', async () => {
  const emp_code = document.getElementById('f-emp-code').value.trim();
  const name = document.getElementById('f-emp-name').value.trim();
  const nickname = document.getElementById('f-emp-nick').value.trim() || name;
  const position = document.getElementById('f-emp-pos').value;
  const assigned_route = document.getElementById('f-emp-route').value;
  const department = document.getElementById('f-emp-dept').value.trim() || '운수부';
  const status = document.getElementById('f-emp-status').value;
  const base_salary = POSITION_SALARIES[position] ?? 20000;

  if (!/^\d{4}$/.test(emp_code) || !name) {
    showToast('사원번호 4자리와 이름을 입력해 주세요.');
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
    showToast('저장에 실패했어요.');
    return;
  }

  if (position === '수습사원' || status === 'probation') {
    await supabase.from('employee_trainings').upsert({ emp_code }, { onConflict: 'emp_code', ignoreDuplicates: true });
  }

  await writeAuditLog(adminEmp.emp_code, adminEmp.name, '사원관리', '사원 저장', `${name}(${emp_code}) / ${position}`);
  showToast(`${name}님 정보를 저장했어요.`);
  await loadAllAdminData();
});

async function loadTrainings() {
  const [{ data: emps }, { data: trainings }] = await Promise.all([
    supabase.from('employees').select('*').neq('status', 'resigned').order('emp_code'),
    supabase.from('employee_trainings').select('*')
  ]);

  const trainees = (emps || []).filter((e) => isProbationEmployee(e));
  const eduMap = new Map((trainings || []).map((t) => [t.emp_code, t]));
  const box = document.getElementById('adm-edu-list');

  if (trainees.length === 0) {
    box.innerHTML = `<div class="empty-box">현재 교육 대상 수습사원이 없어요</div>`;
    return;
  }

  box.innerHTML = trainees
    .map((e) => {
      const tr = eduMap.get(e.emp_code) || {
        route_edu_status: 'pending',
        route_edu_date: '',
        route_edu_instructor: '',
        route_edu_note: '',
        practice_status: 'pending',
        practice_date: '',
        practice_instructor: '',
        practice_note: ''
      };
      const allDone = tr.route_edu_status === 'completed' && tr.practice_status === 'completed';

      return `
        <div style="border:1.5px solid var(--line); border-radius:18px; padding:20px; margin-bottom:14px;">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:16px;">
            <div style="display:flex; align-items:center; gap:8px;">
              <strong style="font-size:17px;">${e.name} (${e.emp_code})</strong>
              <span class="badge badge-warn">수습사원</span>
              <span style="font-size:13.5px; color:var(--text-3);">${e.assigned_route}</span>
            </div>
            <div style="display:flex; gap:6px;">
              <button type="button" class="btn btn-whale btn-sm" data-save-edu="${e.emp_code}">교육정보 저장</button>
              <button type="button" class="btn ${allDone ? 'btn-soft' : 'btn-gray'} btn-sm" data-promote-emp="${e.emp_code}">
                사원 승급할게요
              </button>
            </div>
          </div>

          <div class="form-grid" style="margin-bottom:14px;">
            <div class="field">
              <label>1단계 · 노선교육 상태</label>
              <select id="edu-r-st-${e.emp_code}">
                <option value="pending" ${tr.route_edu_status === 'pending' ? 'selected' : ''}>대기</option>
                <option value="in_progress" ${tr.route_edu_status === 'in_progress' ? 'selected' : ''}>진행 중</option>
                <option value="completed" ${tr.route_edu_status === 'completed' ? 'selected' : ''}>이수 완료</option>
              </select>
            </div>
            <div class="field">
              <label>노선교육 일정</label>
              <input type="text" id="edu-r-dt-${e.emp_code}" value="${tr.route_edu_date || ''}" placeholder="예: 12/10 20:00" />
            </div>
            <div class="field">
              <label>노선교육 담당자</label>
              <input type="text" id="edu-r-ins-${e.emp_code}" value="${tr.route_edu_instructor || ''}" placeholder="교육관 이름" />
            </div>
            <div class="field">
              <label>노선교육 안내 · 메모</label>
              <input type="text" id="edu-r-note-${e.emp_code}" value="${tr.route_edu_note || ''}" placeholder="수습사원에게 보일 안내" />
            </div>
          </div>

          <div class="form-grid">
            <div class="field">
              <label>2단계 · 운행실습 상태</label>
              <select id="edu-p-st-${e.emp_code}">
                <option value="pending" ${tr.practice_status === 'pending' ? 'selected' : ''}>대기</option>
                <option value="in_progress" ${tr.practice_status === 'in_progress' ? 'selected' : ''}>진행 중</option>
                <option value="completed" ${tr.practice_status === 'completed' ? 'selected' : ''}>이수 완료</option>
              </select>
            </div>
            <div class="field">
              <label>운행실습 일정</label>
              <input type="text" id="edu-p-dt-${e.emp_code}" value="${tr.practice_date || ''}" placeholder="예: 12/12 21:00" />
            </div>
            <div class="field">
              <label>운행실습 담당자</label>
              <input type="text" id="edu-p-ins-${e.emp_code}" value="${tr.practice_instructor || ''}" placeholder="교육관 이름" />
            </div>
            <div class="field">
              <label>운행실습 안내 · 평가</label>
              <input type="text" id="edu-p-note-${e.emp_code}" value="${tr.practice_note || ''}" placeholder="실습 노선 및 피드백" />
            </div>
          </div>
        </div>
      `;
    })
    .join('');

  box.querySelectorAll('[data-save-edu]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const code = btn.dataset.saveEdu;
      const payload = {
        emp_code: code,
        route_edu_status: document.getElementById(`edu-r-st-${code}`).value,
        route_edu_date: document.getElementById(`edu-r-dt-${code}`).value.trim(),
        route_edu_instructor: document.getElementById(`edu-r-ins-${code}`).value.trim(),
        route_edu_note: document.getElementById(`edu-r-note-${code}`).value.trim(),
        practice_status: document.getElementById(`edu-p-st-${code}`).value,
        practice_date: document.getElementById(`edu-p-dt-${code}`).value.trim(),
        practice_instructor: document.getElementById(`edu-p-ins-${code}`).value.trim(),
        practice_note: document.getElementById(`edu-p-note-${code}`).value.trim(),
        updated_at: new Date().toISOString()
      };

      const { error } = await supabase.from('employee_trainings').upsert(payload);
      if (error) {
        showToast('교육정보 저장에 실패했어요.');
        return;
      }

      await writeAuditLog(adminEmp.emp_code, adminEmp.name, '교육관리', '수습 교육정보 갱신', `사번 ${code}`);
      showToast('교육정보를 저장했어요.');
      await loadTrainings();
    });
  });

  box.querySelectorAll('[data-promote-emp]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const code = btn.dataset.promoteEmp;
      if (!confirm(`${code}번 수습사원을 정규 '사원' 직급으로 승급할까요?`)) return;

      await supabase
        .from('employees')
        .update({
          position: '사원',
          status: 'active',
          base_salary: POSITION_SALARIES['사원'],
          updated_at: new Date().toISOString()
        })
        .eq('emp_code', code);

      await writeAuditLog(adminEmp.emp_code, adminEmp.name, '교육관리', '정규 사원 승급', `사번 ${code}`);
      showToast('정규 사원으로 승급했어요!');
      await loadAllAdminData();
    });
  });
}

async function loadWorkingAndTimetables() {
  const { data: working } = await supabase
    .from('attendance_sessions')
    .select('*, employees(name)')
    .eq('status', 'working');

  const workBox = document.getElementById('adm-working-list');
  if (!working || working.length === 0) {
    workBox.innerHTML = `<div class="empty-box">지금 출근 중인 사원이 없어요</div>`;
  } else {
    workBox.innerHTML = working
      .map(
        (w) => `
        <div class="list-item">
          <div>
            <strong>${w.employees?.name || w.emp_code} (${w.emp_code})</strong>
            <div style="font-size:13px; color:var(--text-3);">${formatDateTime(w.clock_in)} 출근 · ${w.session_no}차</div>
          </div>
          <button type="button" class="btn btn-danger btn-sm" data-force-out="${w.id}">강제 퇴근</button>
        </div>
      `
      )
      .join('');

    workBox.querySelectorAll('[data-force-out]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const sess = working.find((x) => String(x.id) === btn.dataset.forceOut);
        if (!sess || !confirm('강제 퇴근 처리할까요?')) return;
        const now = new Date();
        const mins = Math.max(1, Math.floor((now - new Date(sess.clock_in)) / 60000));

        await supabase
          .from('dispatches')
          .update({ status: 'expired', expired_reason: '강제 퇴근 정리' })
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

        await writeAuditLog(adminEmp.emp_code, adminEmp.name, '근태관리', '강제 퇴근', `사번 ${sess.emp_code}`);
        showToast('강제 퇴근 처리했어요.');
        await loadAllAdminData();
      });
    });
  }

  const { data: tts } = await supabase.from('route_timetables').select('*').order('id', { ascending: true });
  document.getElementById('adm-timetable-list').innerHTML = `
    <div class="table-wrap">
      <table>
        <thead><tr><th>노선</th><th>방면</th><th>상태</th><th>출발 분(Minute)</th><th>저장</th></tr></thead>
        <tbody>
          ${(tts || [])
            .map(
              (t) => `<tr>
                <td><strong>${t.route_no}</strong></td>
                <td>${t.direction}</td>
                <td>${t.is_active ? '<span class="badge badge-working">운영</span>' : '<span class="badge badge-danger">폐지</span>'}</td>
                <td><input type="text" id="tt-mins-${t.id}" value="${(t.minutes_list || []).join(', ')}" ${!t.is_active ? 'disabled' : ''} /></td>
                <td>${t.is_active ? `<button type="button" class="btn btn-soft btn-sm" data-save-tt="${t.id}">수정</button>` : '-'}</td>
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
      const arr = document
        .getElementById(`tt-mins-${id}`)
        .value.split(',')
        .map((v) => Number(v.trim()))
        .filter((n) => !Number.isNaN(n) && n >= 0 && n <= 59);

      await supabase.from('route_timetables').update({ minutes_list: arr }).eq('id', id);
      await writeAuditLog(adminEmp.emp_code, adminEmp.name, '배차관리', '시간표 변경', `ID:${id} -> [${arr.join(',')}]`);
      showToast('시간표를 저장했어요.');
    });
  });
}

document.getElementById('btn-apply-adjust').addEventListener('click', async () => {
  const code = document.getElementById('adj-emp-code').value.trim();
  const tripsVal = document.getElementById('adj-trips').value;
  const minsVal = document.getElementById('adj-minutes').value;

  if (!/^\d{4}$/.test(code)) {
    showToast('사원번호 4자리를 입력해 주세요.');
    return;
  }

  const updateObj = {};
  if (tripsVal !== '') updateObj.monthly_trips = Number(tripsVal);
  if (minsVal !== '') updateObj.total_work_minutes = Number(minsVal);
  if (Object.keys(updateObj).length === 0) {
    showToast('바꿀 값을 입력해 주세요.');
    return;
  }

  await supabase.from('employees').update(updateObj).eq('emp_code', code);
  await writeAuditLog(adminEmp.emp_code, adminEmp.name, '근태관리', '기록 보정', `사번 ${code}: ${JSON.stringify(updateObj)}`);
  showToast('보정을 반영했어요.');
  await loadAllAdminData();
});

// 급여정산 (1~9탕 10%~90% 비례지급 + 사장 재량 예외 정상지급)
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
    `${period.title} (${period.start_date} ~ 지급일 ${period.pay_date} · 매달 셋째주 토요일)`;

  const { data: emps } = await supabase
    .from('employees')
    .select('*')
    .neq('status', 'resigned')
    .order('emp_code', { ascending: true });

  for (const e of emps || []) {
    const trips = e.monthly_trips || 0;

    const { data: existingRec } = await supabase
      .from('payroll_records')
      .select('*')
      .eq('period_id', period.id)
      .eq('emp_code', e.emp_code)
      .maybeSingle();

    const isException = Boolean(existingRec?.is_exception_full_pay);
    const { payRate, basePay, isNormal } = calculatePay(e, trips, isException);

    const indBonus = existingRec?.individual_bonus || 0;
    const globBonus = isNormal ? period.global_bonus || 0 : 0;
    const totalPay = basePay + indBonus + globBonus;

    await supabase.from('payroll_records').upsert(
      {
        period_id: period.id,
        emp_code: e.emp_code,
        emp_name: e.name,
        position: e.position,
        emp_status: e.status,
        completed_trips: trips,
        is_eligible: isNormal,
        pay_rate: payRate,
        is_exception_full_pay: isException,
        base_salary: basePay,
        individual_bonus: indBonus,
        global_bonus: globBonus,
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

  const normalList = (recs || []).filter((r) => r.pay_rate === 100);
  const totalScheduled = (recs || []).reduce((acc, r) => acc + (r.total_pay || 0), 0);

  document.getElementById('pay-eligible-count').textContent = `${normalList.length}명`;
  document.getElementById('pay-total-amount').textContent = `${totalScheduled.toLocaleString()}원`;
  document.getElementById('pay-global-bonus').textContent = `${(period.global_bonus || 0).toLocaleString()}원`;

  const tbody = document.getElementById('adm-pay-tbody');
  tbody.innerHTML = (recs || [])
    .map((r) => {
      const rateBadge = r.is_exception_full_pay
        ? '<span class="badge badge-whale">예외 100%</span>'
        : r.pay_rate === 100
        ? '<span class="badge badge-working">100%</span>'
        : r.pay_rate > 0
        ? `<span class="badge badge-warn">${r.pay_rate}%</span>`
        : '<span class="badge badge-off">0%</span>';

      return `
        <tr>
          <td><strong>${r.emp_name}</strong> (${r.emp_code})</td>
          <td>${r.position}</td>
          <td><strong>${r.completed_trips}탕</strong></td>
          <td>${rateBadge}</td>
          <td>${r.base_salary.toLocaleString()}원</td>
          <td>${(r.individual_bonus + r.global_bonus).toLocaleString()}원</td>
          <td><strong>${r.total_pay.toLocaleString()}원</strong></td>
          <td>${r.is_received ? '<span class="badge badge-completed">완료</span>' : '<span class="badge badge-off">대기</span>'}</td>
          <td style="display:flex; gap:6px; flex-wrap:wrap;">
            ${
              r.completed_trips < 10
                ? `<button type="button" class="btn btn-gray btn-sm" data-toggle-exc="${r.id}" data-cur-exc="${r.is_exception_full_pay ? '1' : '0'}">${r.is_exception_full_pay ? '예외해제' : '예외정상'}</button>`
                : ''
            }
            <button type="button" class="btn btn-soft btn-sm" data-ind-bonus="${r.id}">추가수당</button>
            ${!r.is_received && r.total_pay > 0 ? `<button type="button" class="btn btn-whale btn-sm" data-mark-paid="${r.id}">수령완료</button>` : ''}
          </td>
        </tr>
      `;
    })
    .join('');

  tbody.querySelectorAll('[data-toggle-exc]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const next = btn.dataset.curExc !== '1';
      await supabase
        .from('payroll_records')
        .update({ is_exception_full_pay: next })
        .eq('id', btn.dataset.toggleExc);
      await writeAuditLog(adminEmp.emp_code, adminEmp.name, '급여정산', next ? '예외 정상지급 적용' : '예외 정상지급 해제', `ID:${btn.dataset.toggleExc}`);
      showToast(next ? '사장 재량 예외 정상지급으로 바꿨어요.' : '예외 정상지급을 해제했어요.');
      await loadPayroll();
    });
  });

  tbody.querySelectorAll('[data-ind-bonus]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const val = prompt('추가수당 금액(원)을 입력해 주세요:', '5000');
      if (val === null) return;
      const bonus = Math.max(0, Number(val) || 0);
      await supabase.from('payroll_records').update({ individual_bonus: bonus }).eq('id', btn.dataset.indBonus);
      await writeAuditLog(adminEmp.emp_code, adminEmp.name, '급여정산', '추가수당 설정', `${bonus}원`);
      showToast('추가수당을 반영했어요.');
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

      await writeAuditLog(adminEmp.emp_code, adminEmp.name, '급여정산', '수령 완료', `ID:${btn.dataset.markPaid}`);
      showToast('수령 완료 처리했어요.');
      await loadPayroll();
    });
  });
}

document.getElementById('btn-set-global-bonus').addEventListener('click', async () => {
  const val = prompt('전체 보너스 금액(원)을 입력해 주세요:', '10000');
  if (val === null) return;
  const bonus = Math.max(0, Number(val) || 0);
  await supabase.from('settlement_periods').update({ global_bonus: bonus }).eq('status', 'open');
  await writeAuditLog(adminEmp.emp_code, adminEmp.name, '급여정산', '전체 보너스', `${bonus}원`);
  showToast('전체 보너스를 반영했어요.');
  await loadPayroll();
});

document.getElementById('btn-reset-bonus').addEventListener('click', async () => {
  if (!confirm('보너스를 모두 0원으로 초기화할까요?')) return;
  await supabase.from('settlement_periods').update({ global_bonus: 0 }).eq('status', 'open');
  await supabase.from('payroll_records').update({ individual_bonus: 0, global_bonus: 0 }).gt('id', 0);
  await writeAuditLog(adminEmp.emp_code, adminEmp.name, '급여정산', '보너스 초기화', '0원');
  showToast('보너스를 초기화했어요.');
  await loadPayroll();
});

document.getElementById('btn-confirm-payroll').addEventListener('click', async () => {
  if (!confirm('정산을 확정하고 새 기간을 시작할까요? 누적 탕수가 0으로 초기화돼요.')) return;

  const { data: openPeriod } = await supabase
    .from('settlement_periods')
    .select('*')
    .eq('status', 'open')
    .order('id', { ascending: false })
    .limit(1)
    .single();

  if (openPeriod) {
    // 비정상 월급 수령 개월수 자동 갱신 (100% 미만 시 +1, 정상지급 시 0 초기화)
    const { data: recs } = await supabase
      .from('payroll_records')
      .select('emp_code, pay_rate')
      .eq('period_id', openPeriod.id);

    for (const r of recs || []) {
      const { data: cur } = await supabase
        .from('employees')
        .select('abnormal_pay_months')
        .eq('emp_code', r.emp_code)
        .single();

      const nextAbnormal = r.pay_rate < 100 ? (cur?.abnormal_pay_months || 0) + 1 : 0;
      await supabase
        .from('employees')
        .update({ abnormal_pay_months: nextAbnormal })
        .eq('emp_code', r.emp_code);
    }

    await supabase
      .from('settlement_periods')
      .update({
        status: 'confirmed',
        confirmed_at: new Date().toISOString(),
        confirmed_by: adminEmp.name
      })
      .eq('id', openPeriod.id);
  }

  // 다음 달 셋째주 토요일을 지급일로 새 정산기간 생성
  const now = new Date();
  const nextMonthDate = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  const nextYear = nextMonthDate.getFullYear();
  const nextMonth = nextMonthDate.getMonth() + 1;
  const nextPayDate = getThirdSaturday(nextYear, nextMonth);
  const today = getKSTDateString();

  await supabase.from('settlement_periods').insert({
    title: `${nextYear}년 ${nextMonth}월 정기 정산`,
    start_date: today,
    pay_date: nextPayDate,
    status: 'open'
  });

  await supabase.from('employees').update({ monthly_trips: 0 }).neq('emp_code', '');
  await writeAuditLog(adminEmp.emp_code, adminEmp.name, '급여정산', '정산 확정', `다음 지급일 ${nextPayDate}`);
  showToast('정산을 확정했어요.');
  await loadAllAdminData();
});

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
  document.getElementById('daily-route-trips').textContent = `${r101} / ${r202}`;
  document.getElementById('daily-att-counts').textContent = `${workingCnt} / ${doneCnt}`;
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
  await writeAuditLog(adminEmp.emp_code, adminEmp.name, '운영현황', '일일 집계 갱신', getKSTDateString());
  showToast('오늘 현황을 갱신했어요.');
});

async function loadLogsAndReports() {
  const [{ data: reports }, { data: logs }] = await Promise.all([
    supabase.from('work_reports').select('*').order('created_at', { ascending: false }).limit(30),
    supabase.from('audit_logs').select('*').order('created_at', { ascending: false }).limit(60)
  ]);

  document.getElementById('adm-work-reports').innerHTML =
    !reports || reports.length === 0
      ? `<div class="empty-box">보고서가 없어요</div>`
      : `<div class="table-wrap"><table><thead><tr><th>날짜</th><th>사원</th><th>근무</th><th>탕수</th><th>사고</th><th>특이사항</th></tr></thead><tbody>
          ${reports
            .map(
              (r) => `<tr>
                <td>${r.work_date} (${r.session_no}차)</td>
                <td>${r.emp_name}</td>
                <td>${formatMinutes(r.work_minutes)}</td>
                <td>${r.session_trips}탕</td>
                <td>${r.has_accident ? '<span class="badge badge-danger">사고</span>' : '정상'}</td>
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
        <td>${l.actor_name}</td>
        <td><span class="badge badge-whale">${l.category}</span></td>
        <td><strong>${l.action}</strong></td>
        <td>${l.details || '-'}</td>
      </tr>
    `
    )
    .join('');
}

document.getElementById('btn-export-backup').addEventListener('click', async () => {
  const tables = [
    'employees',
    'employee_trainings',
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
  a.download = `samsan_backup_${getKSTDateString()}.json`;
  a.click();

  await writeAuditLog(adminEmp.emp_code, adminEmp.name, '시스템', '데이터 백업', a.download);
  showToast('백업 파일을 내려받았어요.');
});

initAdminPage();
