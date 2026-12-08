import {
  supabase,
  formatTime,
  formatDateTime,
  runAutoMaintenance,
  showToast
} from './supabase-client.js';

document.querySelectorAll('.seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.seg-btn').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById(btn.dataset.tab).classList.add('active');
  });
});

function renderRouteList(trips) {
  if (!trips || trips.length === 0) {
    return `<div class="empty-box">지금 운행 중인 차량이 없어요</div>`;
  }

  return trips
    .map((t) => {
      const isWolsong = t.direction === '월송 방면';
      const dirBadge = isWolsong
        ? '<span class="badge badge-whale">월송 방면</span>'
        : '<span class="badge badge-completed">삼산 방면</span>';
      const driver = t.employees?.nickname || t.employees?.name || t.emp_code;

      return `
        <div class="list-item">
          <div style="display:flex; align-items:center; gap:10px;">
            ${dirBadge}
            <strong style="font-size:17px;">${t.vehicle_no}호</strong>
            <span style="font-size:14px; color:var(--text-2);">${driver}</span>
          </div>
          <strong style="font-size:16px; color:var(--whale);">${formatTime(t.departure_time)} 출발</strong>
        </div>
      `;
    })
    .join('');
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

  document.getElementById('count-101').textContent = `${list101.length}대`;
  document.getElementById('count-202').textContent = `${list202.length}대`;
  document.getElementById('list-101').innerHTML = renderRouteList(list101);
  document.getElementById('list-202').innerHTML = renderRouteList(list202);

  const { data: logs } = await supabase
    .from('dispatch_logs')
    .select('*')
    .in('action_type', ['CHANGE', 'CANCEL', 'EXPIRE', 'REGISTER'])
    .order('created_at', { ascending: false })
    .limit(40);

  const typeBadge = {
    REGISTER: '<span class="badge badge-working">등록</span>',
    CHANGE: '<span class="badge badge-warn">변경</span>',
    CANCEL: '<span class="badge badge-danger">취소</span>',
    EXPIRE: '<span class="badge badge-off">만료</span>'
  };

  const logBox = document.getElementById('dispatch-log-list');
  if (!logs || logs.length === 0) {
    logBox.innerHTML = `<div class="empty-box">아직 변동이나 취소 내역이 없어요</div>`;
  } else {
    logBox.innerHTML = logs
      .map(
        (l) => `
        <div class="list-item">
          <div>
            <div style="display:flex; align-items:center; gap:8px; margin-bottom:4px;">
              ${typeBadge[l.action_type] || ''}
              <strong>${l.route_no || '-'} · ${l.direction || '-'} (${l.vehicle_no || '-'}호)</strong>
            </div>
            <div style="font-size:13.5px; color:var(--text-2);">
              ${l.before_info} → <strong>${l.after_info}</strong>
            </div>
            ${l.reason ? `<div style="font-size:13px; color:var(--text-3); margin-top:2px;">사유: ${l.reason}</div>` : ''}
          </div>
          <div style="text-align:right; font-size:12.5px; color:var(--text-3);">
            <div>${l.emp_name || '-'}</div>
            <div>${formatDateTime(l.created_at)}</div>
          </div>
        </div>
      `
      )
      .join('');
  }

  document.getElementById('last-updated').textContent = `${formatTime(new Date().toISOString())} 기준`;
  if (manual) showToast('운행정보를 새로 불러왔어요.');
}

document.getElementById('btn-refresh').addEventListener('click', () => loadBusInfo(true));
loadBusInfo(false);
setInterval(() => loadBusInfo(false), 30000);
