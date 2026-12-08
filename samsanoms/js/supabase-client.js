import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

export const SUPABASE_URL = 'https://uawngkxblmhornrrdqyb.supabase.co';
export const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InVhd25na3hibG1ob3JucnJkcXliIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY3MjkyMTYsImV4cCI6MjExMjMwNTIxNn0.SVSxAigpVpvUVroPvRGK9mu2pq4VGFYxEzeel0chskg';

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// 관리자 허용 사원번호 (이호선: 6710, 오겸경: 7028, 어드민: 9134)
export const ADMIN_CODES = ['6710', '7028', '9134'];

// 직책별 기본 급여표
export const POSITION_SALARIES = {
  '사장·대표이사': 35000,
  '반장': 30000,
  '주임': 25000,
  '선임': 21000,
  '사원': 18000
};

// 한국 표준시(KST) 기준 오늘 날짜 문자열 (YYYY-MM-DD)
export function getKSTDateString(dateObj = new Date()) {
  const kst = new Date(dateObj.getTime() + 9 * 60 * 60 * 1000);
  return kst.toISOString().slice(0, 10);
}

// KST 시각 포맷 (HH:MM)
export function formatTime(isoString) {
  if (!isoString) return '-';
  const d = new Date(isoString);
  return d.toLocaleTimeString('ko-KR', {
    timeZone: 'Asia/Seoul',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  });
}

// KST 날짜+시각 포맷
export function formatDateTime(isoString) {
  if (!isoString) return '-';
  const d = new Date(isoString);
  return d.toLocaleString('ko-KR', {
    timeZone: 'Asia/Seoul',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  });
}

// 분을 "X시간 Y분"으로 변환
export function formatMinutes(mins) {
  const total = Math.max(0, Math.floor(mins || 0));
  const h = Math.floor(total / 60);
  const m = total % 60;
  return h > 0 ? `${h}시간 ${m}분` : `${m}분`;
}

// 토스트 알림
export function showToast(msg) {
  let el = document.getElementById('global-toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'global-toast';
    el.className = 'toast';
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(el._timer);
  el._timer = setTimeout(() => el.classList.remove('show'), 3000);
}

// 관리자 전용 감사 로그 기록
export async function writeAuditLog(actorCode, actorName, category, action, details = '') {
  await supabase.from('audit_logs').insert({
    actor_code: actorCode || 'SYSTEM',
    actor_name: actorName || '시스템',
    category,
    action,
    details
  });
}

// 40분 경과 미종료 운행 자동 만료 및 자정 이후 미종료 운행 자동 정리
export async function runAutoMaintenance() {
  const now = new Date();
  const todayKST = getKSTDateString(now);

  const { data: activeTrips } = await supabase
    .from('dispatches')
    .select('*, employees(name)')
    .eq('status', 'active');

  if (!activeTrips || activeTrips.length === 0) return;

  for (const trip of activeTrips) {
    const depTime = new Date(trip.departure_time);
    const diffMinutes = (now - depTime) / (1000 * 60);
    let expireReason = null;

    if (trip.operation_date < todayKST) {
      expireReason = '자정 이후 미종료 운행 자동 정리';
    } else if (diffMinutes >= 40) {
      expireReason = '출발 후 40분 경과 자동 만료';
    }

    if (expireReason) {
      await supabase
        .from('dispatches')
        .update({
          status: 'expired',
          expired_reason: expireReason,
          updated_at: now.toISOString()
        })
        .eq('id', trip.id);

      await supabase.from('dispatch_logs').insert({
        dispatch_id: trip.id,
        emp_code: trip.emp_code,
        emp_name: trip.employees?.name || trip.emp_code,
        route_no: trip.route_no,
        direction: trip.direction,
        vehicle_no: trip.vehicle_no,
        action_type: 'EXPIRE',
        before_info: `운행중 (${formatTime(trip.departure_time)} 출발)`,
        after_info: '자동 만료 (과거 기록 보존)',
        reason: expireReason,
        actor_name: '자동관리시스템'
      });
    }
  }
}