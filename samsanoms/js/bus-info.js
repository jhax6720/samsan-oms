import {
  supabase,
  formatTime,
  formatDateTime,
  runAutoMaintenance,
  showToast
} from './supabase-client.js';

function renderRouteTable(trips) {
  if (!trips || trips.length === 0) {
    return `<div class="empty-state">현재 운행 중인 차량이 없습니다.</div>`;
  }

  return `
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>방면 구분</th>
            <th>차량번호</th>
            <th>출발시각</th>
            <th>담당 사원</th>
          </tr>
        </thead>
        <tbody>
          ${trips
            .map((t) => {
              const dirLabel =
                t.direction === '월송 방면'
                  ? '<span class="badge badge-whale">기점 · 월송 방면</span>'
                  : '<span class="badge badge-completed">종점 · 삼산 방면</span>';
              const driverName = t.employees?.nickname || t.employees?.name || t.emp_code;
              return `
                <tr>
                  <td>${dirLabel}</td>
                  <td><strong>${t.vehicle_no}호</strong></td>
                  <td>${formatTime(t.departure_time)}</td>
                  <td>${driverName}</td>
                </tr>
              `;
            })
            .join('')}
        </tbody>
      </table>
    </div>
  `;
}

export async function loadBusInfo(manual = false) {
  await runAutoMaintenance();

  const { data: activeTrips } = await supabase
    .from('dispatches')
    .select('*, employees(name, nickname)')
    .eq('status', 'active')
    .order('departure_time', { ascending: true });

  const list101 = (activeTrips || []).filter((t) => t.route_no === '101번');
  const list202 = (activeTrips || []).filter((t) => t.route_no === '202번');

  document.getElementById('count-101').textContent = `운행중 ${list101.length}대`;
  document.getElementById('count-202').textContent = `운행중 ${list202.length}대`;
  document.getElementById('list-101').innerHTML = renderRouteTable(list101);
  document.getElementById('list-202').innerHTML = renderRouteTable(list202);

  // 배차 변동·취소·만료 내역 조회
  const { data: logs } = await supabase
    .from('dispatch_logs')
    .select('*')
    .in('action_type', ['CHANGE', 'CANCEL', 'EXPIRE', 'REGISTER'])
    .order('created_at', { ascending: false })
    .limit(40);

  const typeBadge = {
    REGISTER: '<span class="badge badge-working">배차등록</span>',
    CHANGE: '<span class="badge badge-warn">시각변경</span>',
    CANCEL: '<span class="badge badge-danger">배차취소</span>',
    EXPIRE: '<span class="badge badge-off">자동만료</span>'
  };

  const logBody = document.getElementById('dispatch-log-body');
  if (!logs || logs.length === 0) {
    logBody.innerHTML = `<tr><td colspan="7" class="empty-state">기록된 내역이 없습니다.</td></tr>`;
  } else {
    logBody.innerHTML = logs
      .map(
        (l) => `
        <tr>
          <td>${formatDateTime(l.created_at)}</td>
          <td>${typeBadge[l.action_type] || l.action_type}</td>
          <td>${l.route_no || '-'} · ${l.direction || '-'}</td>
          <td><strong>${l.vehicle_no || '-'}</strong></td>
          <td>${l.emp_name || '-'}</td>
          <td>${l.before_info} → <strong>${l.after_info}</strong></td>
          <td>${l.reason || '-'}</td>
        </tr>
      `
      )
      .join('');
  }

  document.getElementById('last-updated').textContent = `갱신 시각: ${formatTime(new Date().toISOString())}`;
  if (manual) showToast('실시간 버스운행정보가 갱신되었습니다.');
}

document.getElementById('btn-refresh').addEventListener('click', () => loadBusInfo(true));
loadBusInfo(false);
setInterval(() => loadBusInfo(false), 30000);