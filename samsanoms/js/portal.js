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

let currentEmp = null;
let activeSession = null;
let todayDispatches = [];

// 관리자 권한 버튼 노출 (이호선 6710, 오겸경 7028, 어드민 9134)
if (ADMIN_CODES.includes(empCode)) {
  document.getElementById('btn-admin-link').style.display = 'inline-flex';
}

// 기기 등록 해제
document.getElementById('btn-reset-device').addEventListener('click', () => {
  if (confirm('이 컴퓨터의 사원 등록을 해제하고 메인화면으로 이동할까요?')) {
    localStorage.removeItem(STORAGE_KEY);
    window.location.href = 'index.html?home=1';
  }
});

// 탭 전환
document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById(btn.dataset.tab).classList.add('active');
  });
});

async function refreshPortal() {
  await runAutoMaintenance();
  const today = getKSTDateString();

  // 1. 사원 정보 조회
  const { data: emp, error } = await supabase
    .from('employees')
    .select('*')
    .eq('emp_code', empCode)
    .single();

  if (error || !emp || emp.status === 'resigned') {
    localStorage.removeItem(STORAGE_KEY);
    alert('유효하지 않거나 퇴사 처리된 사원번호입니다.');
    window.location.replace('index.html');
    return;
  }
  currentEmp = emp;

  document.getElementById('emp-header-name').textContent = `${emp.name} (${emp.emp_code})`;
  document.getElementById('emp-header-meta').textContent =
    `${emp.department || '운수부'} · ${emp.position} · 담당노선: ${emp.assigned_route}`;
  document.getElementById('emp-probation-badge').style.display =
    emp.status === 'probation' ? 'inline-flex' : 'none';

  // 2. 오늘 출퇴근 세션 조회
  const { data: sessions } = await supabase
    .from('attendance_sessions')
    .select('*')
    .eq('emp_code', empCode)
    .eq('work_date', today)
    .order('session_no', { ascending: true });

  const allTodaySessions = sessions || [];
  activeSession = allTodaySessions.find((s) => s.status === 'working') || null;

  const badgeEl = document.getElementById('emp-status-badge');
  const btnIn = document.getElementById('btn-clock-in');
  const btnOut = document.getElementById('btn-clock-out');
  const btn30m = document.getElementById('btn-check-30m');

  if (activeSession) {
    badgeEl.className = 'badge badge-working';
    badgeEl.textContent = `출근 중 (${activeSession.session_no}차 근무)`;
    btnIn.disabled = true;
    btnOut.disabled = false;

    // 출근 후 30분 경과 시 근무 확인 버튼 활성화
    const elapsedMins = (Date.now() - new Date(activeSession.clock_in).getTime()) / 60000;
    if (elapsedMins >= 30 && activeSession.check_30m_status === 'pending') {
      btn30m.style.display = 'inline-flex';
    } else {
      btn30m.style.display = 'none';
    }
  } else if (allTodaySessions.length > 0) {
    badgeEl.className = 'badge badge-completed';
    badgeEl.textContent = '근무 완료';
    btnIn.disabled = false; // 다회 출근 지원
    btnOut.disabled = true;
    btn30m.style.display = 'none';
  } else {
    badgeEl.className = 'badge badge-off';
    badgeEl.textContent = '미근무';
    btnIn.disabled = false;
    btnOut.disabled = true;
    btn30m.style.display = 'none';
  }

  // 오늘 총 근무시간 및 완료 탕수
  let todayWorkMins = 0;
  let todayTrips = 0;
  allTodaySessions.forEach((s) => {
    if (s.status === 'working') {
      todayWorkMins += Math.floor((Date.now() - new Date(s.clock_in).getTime()) / 60000);
    } else {
      todayWorkMins += s.work_minutes || 0;
    }
    todayTrips += s.session_trips || 0;
  });

  document.getElementById('stat-today-time').textContent = formatMinutes(todayWorkMins);
  document.getElementById('stat-today-trips').textContent = `${todayTrips}탕`;
  document.getElementById('stat-month-trips').textContent = `${emp.monthly_trips || 0}탕`;
  const eligible = (emp.monthly_trips || 0) >= 10;
  document.getElementById('stat-pay-eligible').innerHTML = eligible
    ? '<span style="color:#15803D;">충족 (지급대상)</span>'
    : `<span style="color:#B45309;">${10 - (emp.monthly_trips || 0)}탕 부족</span>`;

  // 기본 담당 노선 자동 선택
  if (emp.assigned_route === '101번' || emp.assigned_route === '202번') {
    document.getElementById('disp-route').value = emp.assigned_route;
  }

  // 3. 오늘 내 배차/운행 내역 로드
  const { data: disps } = await supabase
    .from('dispatches')
    .select('*')
    .eq('emp_code', empCode)
    .eq('operation_date', today)
    .order('departure_time', { ascending: false });

  todayDispatches = disps || [];
  renderDispatches();
  await renderReportsAndHistory();
}

function renderDispatches() {
  const activeList = todayDispatches.filter((d) => d.status === 'active');
  const activeBox = document.getElementById('my-active-dispatches');

  if (activeList.length === 0) {
    activeBox.innerHTML = `<div class="empty-state">현재 운행 중인 배차가 없습니다.</div>`;
  } else {
    activeBox.innerHTML = `
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>노선</th>
              <th>방면</th>
              <th>차량번호</th>
              <th>배정 출발시각</th>
              <th>운행 제어</th>
            </tr>
          </thead>
          <tbody>
            ${activeList
              .map(
                (d) => `
              <tr>
                <td><strong>${d.route_no}</strong></td>
                <td>${d.direction}</td>
                <td>${d.vehicle_no}호</td>
                <td>${formatTime(d.departure_time)}</td>
                <td style="display:flex; gap:6px; flex-wrap:wrap;">
                  <button type="button" class="btn btn-primary btn-sm" data-complete-id="${d.id}">운행종료</button>
                  <button type="button" class="btn btn-secondary btn-sm" data-edit-id="${d.id}">변경/취소</button>
                </td>
              </tr>
            `
              )
              .join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  // 운행종료 버튼 이벤트
  activeBox.querySelectorAll('[data-complete-id]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const target = activeList.find((d) => String(d.id) === btn.dataset.completeId);
      if (!target) return;
      try {
        const res = await completeDispatchTrip(target, currentEmp);
        showToast(
          res.roundTripCreated
            ? '운행종료 완료! 왕복 1탕이 자동 인정되었습니다.'
            : '운행종료 처리되었습니다. (반대 방면 운행 완료 시 1탕 인정)'
        );
        await refreshPortal();
      } catch (err) {
        showToast(err.message);
      }
    });
  });

  // 변경/취소 모달 열기
  activeBox.querySelectorAll('[data-edit-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = activeList.find((d) => String(d.id) === btn.dataset.editId);
      if (!target) return;
      document.getElementById('edit-disp-id').value = target.id;
      document.getElementById('edit-disp-reason').value = '';
      document.getElementById('disp-edit-modal').classList.add('open');
    });
  });

  // 오늘 전체 배차 및 왕복 매칭 상태
  const todayBox = document.getElementById('my-today-dispatches');
  if (todayDispatches.length === 0) {
    todayBox.innerHTML = `<div class="empty-state">오늘 등록된 운행 내역이 없습니다.</div>`;
  } else {
    todayBox.innerHTML = `
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>노선 / 방면</th>
              <th>차량</th>
              <th>출발시각</th>
              <th>상태</th>
              <th>왕복(탕수) 연결</th>
            </tr>
          </thead>
          <tbody>
            ${todayDispatches
              .map((d) => {
                const statusMap = {
                  active: '<span class="badge badge-working">운행중</span>',
                  completed: '<span class="badge badge-completed">운행종료</span>',
                  canceled: '<span class="badge badge-danger">취소됨</span>',
                  expired: '<span class="badge badge-off">만료됨</span>'
                };
                const pairBadge = d.is_paired
                  ? '<span class="badge badge-whale">왕복 1탕 반영완료</span>'
                  : d.status === 'completed'
                  ? '<span class="badge badge-warn">편도 대기 (미연결)</span>'
                  : '-';
                return `
                  <tr>
                    <td>${d.route_no} · ${d.direction}</td>
                    <td>${d.vehicle_no}호</td>
                    <td>${formatTime(d.departure_time)}</td>
                    <td>${statusMap[d.status] || d.status}</td>
                    <td>${pairBadge}</td>
                  </tr>
                `;
              })
              .join('')}
          </tbody>
        </table>
      </div>
    `;
  }
}

async function renderReportsAndHistory() {
  // 근무보고서 목록
  const { data: reports } = await supabase
    .from('work_reports')
    .select('*')
    .eq('emp_code', empCode)
    .order('created_at', { ascending: false })
    .limit(15);

  const reportBox = document.getElementById('work-report-list');
  if (!reports || reports.length === 0) {
    reportBox.innerHTML = `<div class="empty-state">퇴근 처리 시 근무기록이 자동으로 생성됩니다.</div>`;
  } else {
    reportBox.innerHTML = reports
      .map(
        (r) => `
        <div style="border:1px solid var(--border-light); border-radius:12px; padding:16px; margin-bottom:12px;">
          <div style="display:flex; justify-content:space-between; flex-wrap:wrap; gap:8px; margin-bottom:10px;">
            <strong>${r.work_date} (${r.session_no}차 근무) · ${r.assigned_route}</strong>
            <span class="badge ${r.is_locked ? 'badge-completed' : 'badge-warn'}">
              ${r.is_locked ? '보고서 제출완료 (수정잠금)' : '사고·특이사항 미작성'}
            </span>
          </div>
          <p style="font-size:13px; color:var(--text-sub); margin-bottom:10px;">
            출근 ${formatTime(r.clock_in)} ~ 퇴근 ${formatTime(r.clock_out)} · 근무시간 ${formatMinutes(r.work_minutes)} · 해당근무 ${r.session_trips}탕 (누적 ${r.cumulative_trips}탕)
          </p>
          ${
            r.is_locked
              ? `<div style="background:var(--bg-page); padding:12px; border-radius:8px; font-size:13.5px;">
                  <div><strong>사고 발생 여부:</strong> ${r.has_accident ? '사고 발생' : '특이사고 없음'}</div>
                  <div style="margin-top:4px;"><strong>특이사항:</strong> ${r.special_notes || '없음'}</div>
                  ${r.photo_data ? `<img src="${r.photo_data}" alt="첨부사진" style="max-width:220px; border-radius:8px; margin-top:8px;" />` : ''}
                </div>`
              : `<div class="form-grid" style="margin-top:8px;">
                  <div class="form-group">
                    <label>사고 발생 여부</label>
                    <select id="rep-acc-${r.id}">
                      <option value="false">없음 (정상 운행)</option>
                      <option value="true">사고 발생</option>
                    </select>
                  </div>
                  <div class="form-group">
                    <label>사진 첨부 (선택)</label>
                    <input type="file" accept="image/*" id="rep-file-${r.id}" />
                  </div>
                  <div class="form-group" style="grid-column: 1 / -1;">
                    <label>기타 특이사항</label>
                    <textarea id="rep-note-${r.id}" rows="2" placeholder="운행 중 특이사항이나 사고 내용을 입력하세요."></textarea>
                  </div>
                </div>
                <button type="button" class="btn btn-primary btn-sm" data-submit-report="${r.id}">보고서 등록 확정</button>`
          }
        </div>
      `
      )
      .join('');

    reportBox.querySelectorAll('[data-submit-report]').forEach((btn) => {
      btn.addEventListener('click', async () => {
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
          showToast('보고서 저장 중 오류가 발생했습니다.');
          return;
        }
        await writeAuditLog(empCode, currentEmp.name, '근무보고', '근무보고서 제출', `보고서 ID:${id}`);
        showToast('근무보고서가 확정되었습니다. 이후 수정이 제한됩니다.');
        await refreshPortal();
      });
    });
  }

  // 출퇴근 기록
  const { data: sessHist } = await supabase
    .from('attendance_sessions')
    .select('*')
    .eq('emp_code', empCode)
    .order('created_at', { ascending: false })
    .limit(15);

  document.getElementById('my-session-history').innerHTML =
    !sessHist || sessHist.length === 0
      ? `<div class="empty-state">출퇴근 기록이 없습니다.</div>`
      : `<div class="table-wrap"><table><thead><tr><th>날짜/세션</th><th>출근~퇴근</th><th>근무시간</th><th>탕수</th></tr></thead><tbody>
          ${sessHist
            .map(
              (s) => `<tr>
                <td>${s.work_date} (${s.session_no}차)</td>
                <td>${formatTime(s.clock_in)} ~ ${s.clock_out ? formatTime(s.clock_out) : '근무중'}</td>
                <td>${s.status === 'working' ? '진행중' : formatMinutes(s.work_minutes)}</td>
                <td>${s.session_trips}탕</td>
              </tr>`
            )
            .join('')}
        </tbody></table></div>`;

  // 예상 급여 현황
  const basePay = POSITION_SALARIES[currentEmp.position] || currentEmp.base_salary || 18000;
  const trips = currentEmp.monthly_trips || 0;
  const isEligible = trips >= 10;
  document.getElementById('my-payroll-summary').innerHTML = `
    <div style="display:flex; flex-direction:column; gap:10px; font-size:14px;">
      <div style="display:flex; justify-content:space-between;"><span>직책</span><strong>${currentEmp.position}</strong></div>
      <div style="display:flex; justify-content:space-between;"><span>직책 기본 급여</span><strong>${basePay.toLocaleString()}원</strong></div>
      <div style="display:flex; justify-content:space-between;"><span>현재 누적 완료 탕수</span><strong>${trips}탕 (기준: 10탕 이상)</strong></div>
      <div style="display:flex; justify-content:space-between;"><span>지급 기준 충족 여부</span>
        <strong>${isEligible ? '충족 (지급 예정)' : '미충족 (0원)'}</strong>
      </div>
      <hr style="border:none; border-top:1px solid var(--border-light);" />
      <div style="display:flex; justify-content:space-between; font-size:16px; color:var(--whale-primary);">
        <span>예상 기본 지급액</span>
        <strong>${(isEligible ? basePay : 0).toLocaleString()}원 (+보너스 별도)</strong>
      </div>
    </div>
  `;
}

// 출근 처리
document.getElementById('btn-clock-in').addEventListener('click', async () => {
  if (activeSession) {
    showToast('이미 출근 중인 상태입니다. 중복 출근할 수 없습니다.');
    return;
  }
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
    showToast('출근 처리 실패: ' + error.message);
    return;
  }
  await writeAuditLog(empCode, currentEmp.name, '근태관리', '출근 처리', `${today} ${nextNo}차 출근`);
  showToast(`${nextNo}차 출근 처리가 완료되었습니다.`);
  await refreshPortal();
});

// 30분 경과 근무 확인
document.getElementById('btn-check-30m').addEventListener('click', async () => {
  if (!activeSession) return;
  await supabase
    .from('attendance_sessions')
    .update({ check_30m_status: 'confirmed', check_30m_at: new Date().toISOString() })
    .eq('id', activeSession.id);

  await writeAuditLog(empCode, currentEmp.name, '근태관리', '30분 근무 확인 완료', `세션 ID:${activeSession.id}`);
  showToast('근무 확인이 기록되었습니다.');
  await refreshPortal();
});

// 퇴근 처리 (미완료 운행 시 일반 퇴근 제한 + 자동 근무기록 생성)
document.getElementById('btn-clock-out').addEventListener('click', async () => {
  if (!activeSession) return;

  const uncompleted = todayDispatches.filter((d) => d.status === 'active');
  if (uncompleted.length > 0) {
    showToast(`미완료 운행(${uncompleted[0].route_no} ${uncompleted[0].vehicle_no}호)이 있어 일반 퇴근이 제한됩니다.`);
    return;
  }

  const now = new Date();
  const workMinutes = Math.max(1, Math.floor((now - new Date(activeSession.clock_in)) / 60000));

  await supabase
    .from('attendance_sessions')
    .update({
      clock_out: now.toISOString(),
      status: 'completed',
      work_minutes: workMinutes
    })
    .eq('id', activeSession.id);

  await supabase
    .from('employees')
    .update({ total_work_minutes: (currentEmp.total_work_minutes || 0) + workMinutes })
    .eq('emp_code', empCode);

  // 자동 근무기록 생성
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

  await writeAuditLog(empCode, currentEmp.name, '근태관리', '퇴근 처리 및 근무기록 자동생성', `근무시간 ${workMinutes}분`);
  showToast('퇴근 처리 및 자동 근무기록 생성이 완료되었습니다.');
  await refreshPortal();
});

// 신규 배차 등록
document.getElementById('btn-register-dispatch').addEventListener('click', async () => {
  if (!activeSession) {
    showToast('먼저 출근 처리를 진행한 후 배차를 등록해 주세요.');
    return;
  }
  const routeNo = document.getElementById('disp-route').value;
  const direction = document.getElementById('disp-direction').value;
  const vehicleNo = document.getElementById('disp-vehicle').value.trim();

  if (!vehicleNo) {
    showToast('차량번호를 입력해 주세요.');
    return;
  }

  try {
    const created = await registerDispatch({
      emp: currentEmp,
      sessionId: activeSession.id,
      routeNo,
      direction,
      vehicleNo
    });
    document.getElementById('disp-vehicle').value = '';
    showToast(`배차 등록 완료! 배정 출발시각: ${formatTime(created.departure_time)}`);
    await refreshPortal();
  } catch (err) {
    showToast(err.message);
  }
});

// 배차 변경/취소 모달 제어
document.getElementById('edit-disp-mode').addEventListener('change', (e) => {
  document.getElementById('edit-time-group').style.display =
    e.target.value === 'CHANGE' ? 'flex' : 'none';
});

document.getElementById('btn-close-disp-modal').addEventListener('click', () => {
  document.getElementById('disp-edit-modal').classList.remove('open');
});

document.getElementById('btn-save-disp-edit').addEventListener('click', async () => {
  const id = document.getElementById('edit-disp-id').value;
  const mode = document.getElementById('edit-disp-mode').value;
  const newTime = document.getElementById('edit-disp-time').value;
  const reason = document.getElementById('edit-disp-reason').value;
  const target = todayDispatches.find((d) => String(d.id) === String(id));
  if (!target) return;

  try {
    await modifyOrCancelDispatch({
      dispatch: target,
      actorName: currentEmp.name,
      actorCode: empCode,
      mode,
      newDepartureHHMM: newTime,
      reason
    });
    document.getElementById('disp-edit-modal').classList.remove('open');
    showToast(mode === 'CANCEL' ? '배차가 취소되었습니다.' : '출발시각이 변경되었습니다.');
    await refreshPortal();
  } catch (err) {
    showToast(err.message);
  }
});

refreshPortal();