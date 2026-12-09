import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

export const SUPABASE_URL = 'https://uawngkxblmhornrrdqyb.supabase.co';
export const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InVhd25na3hibG1ob3JucnJkcXliIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY3MjkyMTYsImV4cCI6MjExMjMwNTIxNn0.SVSxAigpVpvUVroPvRGK9mu2pq4VGFYxEzeel0chskg';

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true
  }
});

export const DEFAULT_AVATAR = 'basic.ping';
export const FALLBACK_AVATAR = 'basic.png';

export const POSITION_SALARIES = {
  '사장·대표이사': 55000,
  '반장': 50000,
  '주임': 40000,
  '선임': 30000,
  '사원': 25000,
  '수습사원': 20000
};

export const ROUTE_GUIDE = {
  '101번': {
    defaultInterval: 12,
    interval: '12분 간격',
    wolsong: '00 · 12 · 24 · 36 · 48',
    samsan: '12 · 24 · 36 · 48 · 00',
    stops: [
      '삼산터미널', '삼산리마을회관', '삼산항', '삼산중학교', '벼건조저장센터',
      '상수마을', '월송119안전센터', '월송2리마을회관', '월송1리', '월송항'
    ]
  },
  '202번': {
    defaultInterval: 10,
    interval: '10분 간격',
    wolsong: '05 · 15 · 25 · 35 · 45 · 55',
    samsan: '25 · 35 · 45 · 55 · 05 · 15',
    stops: [
      '삼산터미널', '부서자동차', '삼산낚시터·삼산교', '울진수렵장',
      '삼산운전면허시험장입구', '사하원전·갈매입구', '갈매',
      '구산2리마을회관', '월송항', '월송2리마을회관', '월송해수욕장'
    ]
  }
};

export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function getSafeImageUrl(src) {
  if (typeof src === 'string' && /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/i.test(src)) {
    return src;
  }
  return DEFAULT_AVATAR;
}

export function bindAvatarFallbacks(root = document) {
  root.querySelectorAll('img[data-avatar]').forEach((img) => {
    if (img.dataset.bound) return;
    img.dataset.bound = '1';
    img.addEventListener('error', () => {
      if (!img.dataset.fallbackUsed) {
        img.dataset.fallbackUsed = '1';
        img.src = FALLBACK_AVATAR;
      }
    });
  });
}

export function avatarImgTag(emp, extraClass = '') {
  const safeSrc = getSafeImageUrl(emp?.profile_image);
  return `<img src="${safeSrc}" alt="프로필" data-avatar="1" class="avatar ${escapeHtml(extraClass)}" />`;
}

export async function startDiscordLogin(targetPage = 'portal.html') {
  const redirectUrl = new URL(targetPage, window.location.href).href;
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'discord',
    options: { redirectTo: redirectUrl }
  });
  if (error) {
    showToast('디스코드 로그인을 시작하지 못했어요.');
  }
}

export function isProbationEmployee(emp) {
  return emp?.position === '수습사원' || emp?.status === 'probation';
}

export function calculatePay(emp, trips, isExceptionFullPay = false) {
  const fullBase = POSITION_SALARIES[emp.position] ?? emp.base_salary ?? 20000;
  const count = Math.max(0, Number(trips) || 0);
  const isNormal = count >= 10 || Boolean(isExceptionFullPay);
  const payRate = isNormal ? 100 : Math.min(90, count * 10);
  const basePay = Math.round((fullBase * payRate) / 100);
  return { fullBase, payRate, basePay, isNormal };
}

export function getThirdSaturday(year, month1Based) {
  let satCount = 0;
  for (let day = 1; day <= 31; day++) {
    const d = new Date(year, month1Based - 1, day);
    if (d.getMonth() !== month1Based - 1) break;
    if (d.getDay() === 6) {
      satCount++;
      if (satCount === 3) {
        return `${year}-${String(month1Based).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      }
    }
  }
  return `${year}-${String(month1Based).padStart(2, '0')}-21`;
}

export function resizeImageFile(file, maxSize = 240, quality = 0.82) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = reject;
    reader.onload = () => {
      const img = new Image();
      img.onerror = reject;
      img.onload = () => {
        const size = Math.min(img.width, img.height);
        const sx = (img.width - size) / 2;
        const sy = (img.height - size) / 2;
        const canvas = document.createElement('canvas');
        canvas.width = maxSize;
        canvas.height = maxSize;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, sx, sy, size, size, 0, 0, maxSize, maxSize);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

export function resizeReportPhoto(file, maxEdge = 900, quality = 0.78) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = reject;
    reader.onload = () => {
      const img = new Image();
      img.onerror = reject;
      img.onload = () => {
        const scale = Math.min(1, maxEdge / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

export function getKSTDateString(dateObj = new Date()) {
  const kst = new Date(dateObj.getTime() + 9 * 60 * 60 * 1000);
  return kst.toISOString().slice(0, 10);
}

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

export function formatMinutes(mins) {
  const total = Math.max(0, Math.floor(mins || 0));
  const h = Math.floor(total / 60);
  const m = total % 60;
  return h > 0 ? `${h}시간 ${m}분` : `${m}분`;
}

export function showToast(msg) {
  let el = document.getElementById('global-toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'global-toast';
    el.className = 'toast';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(el._timer);
  el._timer = setTimeout(() => el.classList.remove('show'), 3000);
}

export async function writeAuditLog(actorDiscordId, actorName, category, action, details = '') {
  await supabase.from('audit_logs').insert({
    actor_discord_id: actorDiscordId || null,
    actor_name: actorName || '관리자',
    category,
    action,
    details
  });
}
