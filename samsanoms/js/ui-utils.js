import { supabase, escapeHtml, getKSTDateString, getThirdSaturday } from './supabase-client.js';

function isSafeUrl(url) {
  const u = url.trim();
  return /^https?:\/\/[^\s"'<>]+$/i.test(u) || /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(u);
}

function formatInline(text) {
  let out = text;
  out = out.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_, alt, url) => {
    if (!isSafeUrl(url)) return '';
    const u = url.trim();
    if (/\.(mp4|webm|mov)(\?.*)?$/i.test(u)) {
      return `<video controls playsinline class="md-video" src="${u}"></video>`;
    }
    return `<img src="${u}" alt="${alt || '첨부이미지'}" class="md-img" />`;
  });
  out = out.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label, url) => {
    const u = url.trim();
    if (!/^https?:\/\/[^\s"'<>]+$/i.test(u)) return label;
    if (/\.(mp4|webm|mov)(\?.*)?$/i.test(u)) {
      return `<video controls playsinline class="md-video" src="${u}"></video>`;
    }
    return `<a href="${u}" target="_blank" rel="noopener noreferrer" class="md-link">${label}</a>`;
  });
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  out = out.replace(/`([^`]+)`/g, '<code class="md-code">$1</code>');
  return out;
}

export function renderSafeMarkdown(rawText) {
  const safe = escapeHtml(rawText || '');
  const html = safe.split('\n').map((line) => {
    if (line.startsWith('### ')) return `<h4>${formatInline(line.slice(4))}</h4>`;
    if (line.startsWith('## ')) return `<h3>${formatInline(line.slice(3))}</h3>`;
    if (line.startsWith('# ')) return `<h2>${formatInline(line.slice(2))}</h2>`;
    if (line.startsWith('- ') || line.startsWith('* ')) return `<div class="md-li">• ${formatInline(line.slice(2))}</div>`;
    if (line.trim() === '') return '<div style="height:8px;"></div>';
    return `<p>${formatInline(line)}</p>`;
  }).join('');
  return `<div class="md-body">${html}</div>`;
}

export async function uploadCommunityMedia(file, folder = 'uploads') {
  const ext = (file.name.split('.').pop() || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '');
  const path = `${folder}/${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const { error } = await supabase.storage.from('media').upload(path, file, {
    contentType: file.type,
    upsert: false
  });
  if (error) throw new Error(error.message || '파일 업로드에 실패했어요.');
  return supabase.storage.from('media').getPublicUrl(path).data.publicUrl;
}

export function getNextPaydayInfo() {
  const todayStr = getKSTDateString();
  const [y, m] = todayStr.split('-').map(Number);
  let payDateStr = getThirdSaturday(y, m);
  if (payDateStr < todayStr) {
    const next = new Date(y, m, 1);
    payDateStr = getThirdSaturday(next.getFullYear(), next.getMonth() + 1);
  }
  const diffMs = new Date(`${payDateStr}T00:00:00+09:00`) - new Date(`${todayStr}T00:00:00+09:00`);
  const dDay = Math.max(0, Math.round(diffMs / 86400000));
  const [, pm, pd] = payDateStr.split('-').map(Number);
  return { payDateStr, label: `${pm}월 ${pd}일`, dDayText: dDay === 0 ? 'D-Day' : `D-${dDay}` };
}
