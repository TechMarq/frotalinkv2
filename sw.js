// ============================================================================
//  sw.js — Service Worker leve da FrotaLink (apenas suporte PWA / ícones)
//  Network-first estrito para nunca prender HTML/JS/CSS em cache obsoleto.
// ============================================================================

const CACHE_NAME = 'frotalink-pwa-v20261215';
const STATIC_ASSETS = [
    './manifest.json?v=20261215_logo',
    './favicon.ico?v=20261215_logo',
    './img/icons/favicon-32x32.png?v=20261215_logo',
    './img/icons/apple-touch-icon.png?v=20261215_logo',
    './img/icons/icon-192x192.png?v=20261215_logo',
    './img/icons/icon-512x512.png?v=20261215_logo'
];

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_NAME)
            .then((cache) => cache.addAll(STATIC_ASSETS).catch(() => null))
            .then(() => self.skipWaiting())
    );
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys().then((keys) => Promise.all(
            keys
                .filter((k) => k.startsWith('frotalink-pwa-') && k !== CACHE_NAME)
                .map((k) => caches.delete(k))
        )).then(() => self.clients.claim())
    );
});

self.addEventListener('fetch', (event) => {
    const req = event.request;
    if (req.method !== 'GET') return;

    const url = new URL(req.url);
    if (url.origin !== self.location.origin) return;

    // Para ícones/manifesto: network-first com fallback no cache offline
    if (url.pathname.includes('/img/icons/') || url.pathname.endsWith('/favicon.ico') || url.pathname.endsWith('/manifest.json')) {
        event.respondWith(
            fetch(req)
                .then((resp) => {
                    if (resp && resp.ok) {
                        const clone = resp.clone();
                        caches.open(CACHE_NAME).then((c) => c.put(req, clone)).catch(() => null);
                    }
                    return resp;
                })
                .catch(() => caches.match(req))
        );
        return;
    }

    // Demais arquivos do sistema seguem direto para a rede (nunca bloqueia atualizações)
});
