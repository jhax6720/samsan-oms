import {
  supabase,
  ROUTE_GUIDE,
  escapeHtml,
  formatTime,
  formatDateTime,
  showToast
} from './supabase-client.js';

document.querySelectorAll('.seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.seg-btn').forEach((b) => {
      b.classList.remove('active');
      b.setAttribute('aria-selected', 'false');
    });
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
    btn.classList.add('active');
    btn.setAttribute('aria-selected', 'true');
    document.getElementById(btn.dataset.tab).classList.add('active');
  });
});

function calcRealTimeHeadway(routeNo, todayTrips, activeTrips) {
  const defaultMin = ROUTE_GUIDE[routeNo]?.defaultInterval || 12;
  const routeToday = todayTrips.filter((t) => t.route_no === routeNo);
  const routeActive = activeTrips.filter((t) => t.route_no === routeNo);

  const gaps = [];
  ['월송 방면', '삼산 방면'].forEach((dir) => {
    const times = routeToday
      .filter((t) => t.direction === dir)
      .map((t) => new Date(t.departure_time).getTime())
      .sort((a, b) => a - b);

    for (let i = 1; i < times.length; i++) {
      const diffMin = Math.round((times[i] - times[i - 1]) / 60000);
      if (diffMin > 0 && diffMin <= 120) gaps.push(diffMin);
    }
  });

  if (gaps.length > 0) {
    const recent = gaps.slice(-4);
    const avg = Math.round(recent.reduce((a, b) => a + b, 0) / recent.length);
    return `실시간 배차간격 ${avg}분`;
  }

  if (routeActive.length >= 2) {
    const times = routeActive.map((t) => new Date(t.departure_time).getTime()).sort((a, b) => a - b);
    const diffMin = Math.round((times[times.length - 1] - times[0]) / 60000);
    if (diffMin > 0) return `실시간 배차간격 약 ${diffMin}분`;
  }

  if (routeActive.length === 1) return `단독 운행 중 (기본 ${defaultMin}분)`;
  return `운행 대기 (기본 ${defaultMin}분)`;
}

function renderRouteList(trips) {
  if (!trips || trips.length === 0) {
    return `<div class="empty-box">지금 운행 중인 차량이 없어요</div>`;
  }

  return trips
    .map((t) => {
      const dirBadge =
        t.direction === '월송 방면'
          ? '<span class="badge badge-whale">월송 방면</span>'
          : '<span class="badge badge-completed">삼산 방면</span>';

      return `
        <div class="list-item">
          <div style="display:flex; align-items:center; gap:10px;">
            ${dirBadge}
            <strong style="font-size:17px;">${escapeHtml(t.vehicle_no)}호</strong>
            <span style="font-size:14px; color:var(--text-2);">${escapeHtml(t.driver_name || '-')}</span>
          </div>
          <strong style="font-size:16px; color:var(--whale);">${escapeHtml(formatTime(t.departure_time))} 출발</strong>
        </div>
      `;
    })
    .join('');
}

export async function loadBusInfo(manual = false) {
  const { data, error } = await supabase.rpc('rpc_get_public_bus_info');
  if (error || !data) {
    showToast('운행정보를 불러오지 못했어요.');
    return;
  }

  const activeList = data.activeTrips || [];
  const todayList = data.todayTrips || [];
  const logs = data.logs || [];

  const list101 = activeList.filter((t) => t.route_no === '101번');
  const list202 = activeList.filter((t) => t.route_no === '202번');

  document.getElementById('count-101').textContent = `${list101.length}대`;
  document.getElementById('count-202').textContent = `${list202.length}대`;
  document.getElementById('headway-101').textContent = calcRealTimeHeadway('101번', todayList, activeList);
  document.getElementById('headway-202').textContent = calcRealTimeHeadway('202번', todayList, activeList);
  document.getElementById('list-101').innerHTML = renderRouteList(list101);
  document.getElementById('list-202').innerHTML = renderRouteList(list202);

  const typeBadge = {
    REGISTER: '<span class="badge badge-working">등록</span>',
    CHANGE: '<span class="badge badge-warn">변경</span>',
    CANCEL: '<span class="badge badge-danger">취소</span>',
    EXPIRE: '<span class="badge badge-off">만료</span>'
  };

  const logBox = document.getElementById('dispatch-log-list');
  if (logs.length === 0) {
    logBox.innerHTML = `<div class="empty-box">아직 변동이나 취소 내역이 없어요</div>`;
  } else {
    logBox.innerHTML = logs
      .map(
        (l) => `
        <div class="list-item">
          <div>
            <div style="display:flex; align-items:center; gap:8px; margin-bottom:4px;">
              ${typeBadge[l.action_type] || ''}
              <strong>${escapeHtml(l.route_no || '-')} · ${escapeHtml(l.direction || '-')} (${escapeHtml(l.vehicle_no || '-')}호)</strong>
            </div>
            <div style="font-size:13.5px; color:var(--text-2);">
              ${escapeHtml(l.before_info)} → <strong>${escapeHtml(l.after_info)}</strong>
            </div>
            ${l.reason ? `<div style="font-size:13px; color:var(--text-3); margin-top:2px;">사유: ${escapeHtml(l.reason)}</div>` : ''}
          </div>
          <div style="text-align:right; font-size:12.5px; color:var(--text-3);">
            <div>${escapeHtml(l.emp_name || '-')}</div>
            <div>${escapeHtml(formatDateTime(l.created_at))}</div>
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
