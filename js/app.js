// Main App Entry Point for Voxo
import { auth, onAuthStateChanged } from './firebase.js?v=75';
import { customAuth } from './auth.js?v=75';
import chatEngine from './chat.js?v=75';

function applyTheme(mode) {
  let effective = mode;
  if (mode === 'system') {
    effective = window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }
  document.documentElement.setAttribute('data-theme', effective);
  localStorage.setItem('voxo-theme', mode);
  document.querySelectorAll('input[name="theme"]').forEach((r) => {
    r.checked = r.value === mode;
  });
}

document.addEventListener('DOMContentLoaded', () => {
  // Init theme (default: Light)
  const savedTheme = localStorage.getItem('voxo-theme') || 'light';
  applyTheme(savedTheme);

  document.getElementById('header-theme-btn')?.addEventListener('click', () => {
    const curr = document.documentElement.getAttribute('data-theme');
    applyTheme(curr === 'light' ? 'dark' : 'light');
    document.getElementById('drawer')?.classList.add('hidden');
  });

  document.querySelectorAll('input[name="theme"]').forEach((radio) => {
    radio.addEventListener('change', (e) => applyTheme(e.target.value));
  });

  // Init chat UI
  chatEngine.init();

  // Fail-safe: never leave boot-splash stuck > 3.5s
  setTimeout(() => {
    const splash = document.getElementById('boot-splash');
    if (splash && !splash.classList.contains('hidden')) {
      chatEngine.showScreen(auth.currentUser ? 'chat-screen' : 'auth-screen');
    }
  }, 3500);

  // Auth state listener (with TelecomHub-style 4h idle / 12h max session check)
  onAuthStateChanged(auth, (user) => {
    if (user) {
      if (!customAuth.validateSessionTimeout()) {
        customAuth.signOut();
        return;
      }
      chatEngine.onUserSignedIn(user);
    } else {
      chatEngine.onUserSignedOut();
    }
  });

  // Online / Offline banners
  const offlineBanner = document.getElementById('offline-banner');
  const syncNetwork = () => {
    const online = navigator.onLine;
    offlineBanner?.classList.toggle('hidden', online);
    customAuth.updateOnlineStatus(!document.hidden && online);
  };
  window.addEventListener('online', syncNetwork);
  window.addEventListener('offline', syncNetwork);
  if (!navigator.onLine) offlineBanner?.classList.remove('hidden');

  document.addEventListener('visibilitychange', () => {
    customAuth.updateOnlineStatus(!document.hidden && navigator.onLine);
  });

  window.addEventListener('pagehide', () => {
    customAuth.updateOnlineStatus(false);
  });

  window.addEventListener('beforeunload', () => {
    customAuth.updateOnlineStatus(false);
  });

  setInterval(() => {
    if (auth.currentUser && !customAuth.validateSessionTimeout(false)) {
      customAuth.signOut();
      return;
    }
    if (!document.hidden && navigator.onLine) {
      customAuth.updateOnlineStatus(true);
    }
  }, 30000);

  ['pointerdown', 'keydown', 'touchstart'].forEach((evt) => {
    document.addEventListener(evt, () => {
      if (auth.currentUser) customAuth.touchSessionActivity();
    }, { passive: true });
  });

  // PWA Service Worker registration (always check for latest version on load + auto-reload on update)
  if ('serviceWorker' in navigator) {
    let hadController = Boolean(navigator.serviceWorker.controller);
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController && !reloading) {
        reloading = true;
        window.location.reload();
      }
      hadController = true;
    });
    navigator.serviceWorker.register('./sw.js')
      .then((reg) => reg.update().catch(() => {}))
      .catch((err) => {
        console.warn('[SW] Registration skipped:', err);
      });
  }

  // PWA Install Prompt
  let deferredPrompt = null;
  const installBanner = document.getElementById('install-banner');
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    installBanner?.classList.remove('hidden');
  });
  document.getElementById('install-btn')?.addEventListener('click', async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    await deferredPrompt.userChoice;
    deferredPrompt = null;
    installBanner?.classList.add('hidden');
  });
  document.getElementById('dismiss-install')?.addEventListener('click', () => {
    installBanner?.classList.add('hidden');
  });
});
