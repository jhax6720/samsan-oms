import { supabase, startDiscordLogin } from './supabase-client.js';

const params = new URLSearchParams(window.location.search);
const isHomeIntent = params.get('home') === '1';

const modal = document.getElementById('discord-modal');
const portalHint = document.getElementById('portal-card-hint');
const topNav = document.getElementById('top-nav-actions');

let authStatus = { authenticated: false, registered: false, is_admin: false };

async function initLauncher() {
  const { data: { session } } = await supabase.auth.getSession();

  if (session) {
    const { data } = await supabase.rpc('rpc_get_auth_status');
    if (data) authStatus = data;

    if (authStatus.registered && !isHomeIntent) {
      window.location.replace('portal.html');
      return;
    }

    if (authStatus.registered) {
      portalHint.textContent = `${authStatus.name}님 포털로 갈게요 →`;
      if (authStatus.is_admin) {
        const link = document.createElement('a');
        link.href = 'admin.html';
        link.className = 'nav-chip primary';
        link.textContent = '관리자 포털';
        topNav.appendChild(link);
      }
    }
  }
}

document.getElementById('btn-open-portal').addEventListener('click', () => {
  if (authStatus.registered) {
    window.location.href = 'portal.html';
    return;
  }
  modal.classList.add('open');
});

document.getElementById('btn-close-modal').addEventListener('click', () => modal.classList.remove('open'));
modal.addEventListener('click', (e) => {
  if (e.target === modal) modal.classList.remove('open');
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') modal.classList.remove('open');
});

document.getElementById('btn-discord-login').addEventListener('click', () => {
  startDiscordLogin('portal.html');
});

initLauncher();
