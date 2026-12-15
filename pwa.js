// ============================================================================
//  pwa.js — Registro do Service Worker e Botão Discreto de Instalação do App
// ============================================================================
(function (globalScope) {
    'use strict';

    const DISMISS_KEY = 'frotalink_pwa_dismissed_v1';
    const INSTALL_PAGES = ['login.html', 'home.html', 'condutor.html'];

    function detectPlatform(userAgent = '', maxTouchPoints = 0) {
        const ua = String(userAgent || '');
        const isIOS = /iPad|iPhone|iPod/i.test(ua) || (/Macintosh/i.test(ua) && Number(maxTouchPoints) > 1);
        const isAndroid = /Android/i.test(ua);
        const isMobile = isIOS || isAndroid || /Mobile/i.test(ua);
        return { isIOS, isAndroid, isMobile };
    }

    function isStandaloneMode(matchMediaFn, navStandalone) {
        try {
            if (navStandalone === true) return true;
            if (typeof matchMediaFn === 'function') {
                return !!(matchMediaFn('(display-mode: standalone)').matches || matchMediaFn('(display-mode: fullscreen)').matches);
            }
        } catch (_) {}
        return false;
    }

    function shouldShowInstallPrompt({ currentPage = '', isStandalone = false, dismissed = false, hasDeferredPrompt = false, isIOS = false, isMobile = false }) {
        if (isStandalone || dismissed) return false;
        const normalizedPage = String(currentPage || '').split('/').pop().toLowerCase() || 'home.html';
        const isEligiblePage = INSTALL_PAGES.some(p => normalizedPage === p);
        if (!isEligiblePage) return false;
        return !!(hasDeferredPrompt || isIOS || isMobile);
    }

    const HELPERS = {
        detectPlatform,
        isStandaloneMode,
        shouldShowInstallPrompt
    };

    globalScope.__pwaHelpers = HELPERS;
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = HELPERS;
    }

    if (typeof document === 'undefined') return;

    let deferredPrompt = null;

    // 1. Registrar Service Worker (HTTPS ou localhost)
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
        window.addEventListener('load', () => {
            navigator.serviceWorker.register('./sw.js?v=20261215_logo').catch((err) => {
                console.warn('[PWA] Falha ao registrar Service Worker:', err);
            });
        });
    }

    function getCurrentHtmlName() {
        return (location.pathname.split('/').pop() || 'home.html').toLowerCase();
    }

    function removeInstallBanner() {
        const existing = document.getElementById('frotalink-pwa-pill');
        if (existing) existing.remove();
    }

    function openIosInstallModal() {
        let modal = document.getElementById('frotalink-ios-install-modal');
        if (modal) {
            modal.style.display = 'flex';
            return;
        }
        modal = document.createElement('div');
        modal.id = 'frotalink-ios-install-modal';
        modal.style.cssText = 'position:fixed;inset:0;z-index:10050;background:rgba(15,23,42,0.72);backdrop-filter:blur(6px);display:flex;align-items:flex-end;justify-content:center;padding:1rem;';
        modal.innerHTML = `
            <div style="width:100%;max-width:420px;background:#0f172a;color:#f8fafc;border:1px solid rgba(56,189,248,0.3);border-radius:20px;padding:1.25rem;box-shadow:0 20px 50px rgba(0,0,0,0.45);font-family:Inter,sans-serif;">
                <div style="display:flex;align-items:center;gap:0.85rem;margin-bottom:1rem;">
                    <img src="img/icons/apple-touch-icon.png?v=20261215_logo" alt="FrotaLink" style="width:52px;height:52px;border-radius:12px;border:1px solid rgba(255,255,255,0.15);">
                    <div style="flex:1;">
                        <div style="font-weight:800;font-size:1rem;">Instalar FrotaLink no iPhone</div>
                        <div style="font-size:0.78rem;color:#94a3b8;">Adicione o aplicativo à tela inicial com nosso ícone oficial</div>
                    </div>
                    <button type="button" id="pwaIosCloseBtn" style="background:rgba(255,255,255,0.08);border:none;color:#cbd5e1;width:30px;height:30px;border-radius:8px;cursor:pointer;font-size:1.1rem;">×</button>
                </div>
                <ol style="margin:0 0 1rem 1.15rem;padding:0;font-size:0.84rem;line-height:1.6;color:#e2e8f0;">
                    <li>Toque no botão <strong>Compartilhar</strong> (ícone de quadrado com seta para cima) na barra do Safari.</li>
                    <li>Role as opções e toque em <strong>Adicionar à Tela de Início</strong>.</li>
                    <li>Confirme tocando em <strong>Adicionar</strong> no canto superior direito.</li>
                </ol>
                <button type="button" id="pwaIosOkBtn" style="width:100%;padding:0.7rem;border-radius:12px;border:none;background:linear-gradient(135deg,#0ea5e9,#10b981);color:#fff;font-weight:700;font-size:0.86rem;cursor:pointer;">Entendi</button>
            </div>
        `;
        document.body.appendChild(modal);
        const closeFn = () => { modal.style.display = 'none'; };
        modal.addEventListener('click', (e) => { if (e.target === modal) closeFn(); });
        document.getElementById('pwaIosCloseBtn')?.addEventListener('click', closeFn);
        document.getElementById('pwaIosOkBtn')?.addEventListener('click', closeFn);
    }

    function openBrowserManualInstallModal() {
        let modal = document.getElementById('frotalink-manual-install-modal');
        if (modal) {
            modal.style.display = 'flex';
            return;
        }
        modal = document.createElement('div');
        modal.id = 'frotalink-manual-install-modal';
        modal.style.cssText = 'position:fixed;inset:0;z-index:10050;background:rgba(15,23,42,0.72);backdrop-filter:blur(6px);display:flex;align-items:center;justify-content:center;padding:1rem;';
        modal.innerHTML = `
            <div style="width:100%;max-width:420px;background:#0f172a;color:#f8fafc;border:1px solid rgba(56,189,248,0.3);border-radius:20px;padding:1.25rem;box-shadow:0 20px 50px rgba(0,0,0,0.45);font-family:Inter,sans-serif;">
                <div style="display:flex;align-items:center;gap:0.85rem;margin-bottom:0.9rem;">
                    <img src="img/icons/icon-192x192.png?v=20261215_logo" alt="FrotaLink" style="width:48px;height:48px;border-radius:12px;">
                    <div style="flex:1;">
                        <div style="font-weight:800;font-size:0.98rem;">Instalar FrotaLink</div>
                        <div style="font-size:0.78rem;color:#94a3b8;">Atalho direto com ícone oficial na tela inicial</div>
                    </div>
                    <button type="button" id="pwaManualCloseBtn" style="background:rgba(255,255,255,0.08);border:none;color:#cbd5e1;width:30px;height:30px;border-radius:8px;cursor:pointer;font-size:1.1rem;">×</button>
                </div>
                <p style="font-size:0.84rem;line-height:1.55;color:#e2e8f0;margin-bottom:1rem;">
                    No menu do navegador (<strong>⋮</strong> no canto superior direito), selecione <strong>Instalar aplicativo</strong> ou <strong>Adicionar à tela inicial</strong>.
                </p>
                <button type="button" id="pwaManualOkBtn" style="width:100%;padding:0.65rem;border-radius:12px;border:none;background:linear-gradient(135deg,#0ea5e9,#10b981);color:#fff;font-weight:700;font-size:0.85rem;cursor:pointer;">Fechar</button>
            </div>
        `;
        document.body.appendChild(modal);
        const closeFn = () => { modal.style.display = 'none'; };
        modal.addEventListener('click', (e) => { if (e.target === modal) closeFn(); });
        document.getElementById('pwaManualCloseBtn')?.addEventListener('click', closeFn);
        document.getElementById('pwaManualOkBtn')?.addEventListener('click', closeFn);
    }

    function renderInstallPillIfNeeded() {
        const platform = detectPlatform(navigator.userAgent, navigator.maxTouchPoints);
        const standalone = isStandaloneMode(window.matchMedia ? window.matchMedia.bind(window) : null, navigator.standalone);
        let dismissed = false;
        try { dismissed = sessionStorage.getItem(DISMISS_KEY) === '1'; } catch (_) {}

        const show = shouldShowInstallPrompt({
            currentPage: getCurrentHtmlName(),
            isStandalone: standalone,
            dismissed,
            hasDeferredPrompt: !!deferredPrompt,
            isIOS: platform.isIOS,
            isMobile: platform.isMobile
        });

        if (!show) {
            removeInstallBanner();
            return;
        }
        if (document.getElementById('frotalink-pwa-pill')) return;

        const isCondutor = getCurrentHtmlName() === 'condutor.html';
        const bottomPos = isCondutor ? 'calc(84px + env(safe-area-inset-bottom, 0px))' : '16px';

        const pill = document.createElement('div');
        pill.id = 'frotalink-pwa-pill';
        pill.style.cssText = `
            position: fixed;
            left: 50%;
            bottom: ${bottomPos};
            transform: translateX(-50%);
            z-index: 9500;
            display: flex;
            align-items: center;
            gap: 0.6rem;
            background: rgba(15, 23, 42, 0.94);
            backdrop-filter: blur(12px);
            -webkit-backdrop-filter: blur(12px);
            color: #f8fafc;
            border: 1px solid rgba(56, 189, 248, 0.38);
            border-radius: 999px;
            padding: 0.42rem 0.55rem 0.42rem 0.45rem;
            box-shadow: 0 12px 28px rgba(0, 0, 0, 0.32);
            font-family: Inter, sans-serif;
            max-width: calc(100vw - 24px);
        `;
        pill.innerHTML = `
            <img src="img/icons/icon-192x192.png?v=20261215_logo" alt="FrotaLink" style="width:28px;height:28px;border-radius:8px;flex-shrink:0;">
            <button type="button" id="frotalink-pwa-install-btn" style="background:linear-gradient(135deg,#0ea5e9,#10b981);color:#fff;border:none;border-radius:999px;padding:0.36rem 0.85rem;font-size:0.78rem;font-weight:700;cursor:pointer;white-space:nowrap;">
                Instalar App
            </button>
            <button type="button" id="frotalink-pwa-dismiss-btn" title="Ocultar" style="background:transparent;border:none;color:#94a3b8;font-size:1rem;line-height:1;padding:0 0.25rem;cursor:pointer;">×</button>
        `;
        document.body.appendChild(pill);

        document.getElementById('frotalink-pwa-install-btn')?.addEventListener('click', async () => {
            if (deferredPrompt) {
                deferredPrompt.prompt();
                try {
                    const choice = await deferredPrompt.userChoice;
                    if (choice && choice.outcome === 'accepted') {
                        removeInstallBanner();
                    }
                } catch (_) {}
                deferredPrompt = null;
            } else if (platform.isIOS) {
                openIosInstallModal();
            } else {
                openBrowserManualInstallModal();
            }
        });

        document.getElementById('frotalink-pwa-dismiss-btn')?.addEventListener('click', () => {
            try { sessionStorage.setItem(DISMISS_KEY, '1'); } catch (_) {}
            removeInstallBanner();
        });
    }

    window.addEventListener('beforeinstallprompt', (e) => {
        e.preventDefault();
        deferredPrompt = e;
        renderInstallPillIfNeeded();
    });

    window.addEventListener('appinstalled', () => {
        deferredPrompt = null;
        removeInstallBanner();
    });

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', renderInstallPillIfNeeded);
    } else {
        renderInstallPillIfNeeded();
    }
})(typeof window !== 'undefined' ? window : globalThis);
