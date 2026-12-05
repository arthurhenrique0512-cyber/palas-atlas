import { isCurator } from "./curator.js?v=20261203";
/**
 * auth.js — Módulo de Autenticação Firebase (Palas Atlas Dashboard)
 * Carregado como módulo após os SDKs do Firebase via CDN.
 */

// Configuração Firebase compartilhada do Palas Atlas
window.__PALAS_FIREBASE_CONFIG__ = window.__PALAS_FIREBASE_CONFIG__ || {
  apiKey:            "AIzaSyAv68_VWTEPFoDOyKrvz-jmPRycVNek_2M",
  authDomain:        "palas-atlas.firebaseapp.com",
  projectId:         "palas-atlas",
  storageBucket:     "palas-atlas.firebasestorage.app",
  messagingSenderId: "668077173166",
  appId:             "1:668077173166:web:02fe56efa874f36dedc03f"
};

if (!firebase.apps.length) {
  firebase.initializeApp(window.__PALAS_FIREBASE_CONFIG__);
}

const _auth = firebase.auth();

let authorizedUser = null;
let authCheck = 0;
function initDashboardAuth() {
  const panel = document.getElementById('pgDashboard');
  const overlay = document.getElementById('dashLoginOverlay');
  _auth.onIdTokenChanged(async user => {
    const check = ++authCheck;
    const previous = authorizedUser;
    if (previous && previous !== user) {
      authorizedUser = null;
      panel?.removeAttribute('data-curator');
      overlay?.classList.remove('hidden');
      window.dispatchEvent(new Event('palas-curator-change'));
    }
    const allowed = await isCurator(user);
    if (authCheck !== check || _auth.currentUser !== user) return;
    const changed = authorizedUser !== (allowed ? user : null);
    authorizedUser = allowed ? user : null;
    if (allowed) panel?.setAttribute('data-curator', 'true');
    else panel?.removeAttribute('data-curator');
    overlay?.classList.toggle('hidden', allowed);
    if (!allowed && user) {
      _showAuthError('Esta conta pode estudar no atlas. Para editar, use uma conta de curadoria.');
    }
    if (changed) window.dispatchEvent(new Event('palas-curator-change'));
  });
}
async function dashboardLogin() {
  const email    = document.getElementById('dashLoginEmail')?.value?.trim();
  const password = document.getElementById('dashLoginPassword')?.value;
  const errorEl  = document.getElementById('dashLoginError');
  const btnText  = document.getElementById('dashLoginBtnText');
  const spinner  = document.getElementById('dashLoginSpinner');

  if (errorEl) { errorEl.textContent = ''; errorEl.classList.add('hidden'); }
  if (!email || !password) { _showAuthError('Preencha o e-mail e a senha.'); return; }

  if (btnText) btnText.textContent = 'Verificando...';
  if (spinner) spinner.classList.remove('hidden');

  try {
    await _auth.signInWithEmailAndPassword(email, password);
    const emailEl = document.getElementById('dashLoginEmail');
    const passEl  = document.getElementById('dashLoginPassword');
    if (emailEl) emailEl.value = '';
    if (passEl)  passEl.value  = '';
  } catch (err) {
    _showAuthError(_mapFirebaseError(err.code));
  } finally {
    if (btnText) btnText.textContent = 'Entrar no Painel';
    if (spinner) spinner.classList.add('hidden');
  }
}

async function dashboardLogout() {
  try { await _auth.signOut(); } catch (err) { console.error('[Auth] Erro logout:', err); }
}

function getCurrentUser() { return authorizedUser === _auth.currentUser ? authorizedUser : null; }

function _showAuthError(msg) {
  const el = document.getElementById('dashLoginError');
  if (el) { el.textContent = msg; el.classList.remove('hidden'); }
}

function _mapFirebaseError(code) {
  const m = {
    'auth/user-not-found':         'E-mail ou senha inválidos.',
    'auth/wrong-password':         'E-mail ou senha inválidos.',
    'auth/invalid-email':          'E-mail ou senha inválidos.',
    'auth/invalid-credential':     'E-mail ou senha inválidos.',
    'auth/too-many-requests':      'Muitas tentativas. Tente novamente mais tarde.',
    'auth/network-request-failed': 'Sem conexão. Verifique sua internet.',
  };
  return m[code] || 'Erro ao autenticar. Tente novamente.';
}

window.App = window.App || {};
window.App.dashboardLogin  = dashboardLogin;
window.App.dashboardLogout = dashboardLogout;
window.App.getCurrentUser  = getCurrentUser;

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initDashboardAuth);
} else {
  initDashboardAuth();
}
