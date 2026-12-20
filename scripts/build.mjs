// Monta a pasta www (o que vai dentro do app) a partir de src/ e data/.
import { build } from 'esbuild';
import fs from 'node:fs';

fs.rmSync('www', { recursive: true, force: true });
fs.mkdirSync('www/img', { recursive: true });
fs.mkdirSync('www/fonts', { recursive: true });

await build({
  entryPoints: ['src/app.js'],
  bundle: true,
  minify: true,
  format: 'esm',
  splitting: true, // o Firebase (sinal de chegada) fica num pedaço separado e só carrega se estiver configurado
  target: ['chrome100', 'safari15'], // Android (WebView) e iPhone (versão web)
  outdir: 'www',
  chunkNames: 'pedacos/[name]-[hash]',
  logLevel: 'warning',
  // push no Android só se o app tiver o google-services.json (sem ele o Firebase não existe e o app fecharia)
  define: {
    __PUSH_ANDROID__: JSON.stringify(fs.existsSync('android/app/google-services.json')),
    __DEMO__: JSON.stringify(process.env.DEMO === '1'), // só para as fotos de teste das telas
  },
});

for (const f of ['index.html', 'estilo.css']) fs.copyFileSync(`src/${f}`, `www/${f}`);
for (const f of fs.readdirSync('src/img')) fs.copyFileSync(`src/img/${f}`, `www/img/${f}`);
// letra Barlow (licença SIL OFL, em src/fonts/OFL.txt): vai dentro do app para funcionar sem internet
for (const f of fs.readdirSync('src/fonts')) fs.copyFileSync(`src/fonts/${f}`, `www/fonts/${f}`);
fs.copyFileSync('node_modules/maplibre-gl/dist/maplibre-gl.css', 'www/maplibre-gl.css');
fs.copyFileSync('node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs', 'www/maplibre-gl-worker.mjs');
fs.copyFileSync('data/rotas.json', 'www/dados.json');

// ---- versão web (iPhone): manifesto + service worker que guarda o app para abrir sem internet
fs.writeFileSync('www/manifest.webmanifest', JSON.stringify({
  name: 'Vai e Volta', short_name: 'Vai e Volta', lang: 'pt-BR', start_url: './', scope: './', display: 'standalone',
  background_color: '#020466', theme_color: '#020466',
  icons: [{ src: 'img/icone-192.png', sizes: '192x192', type: 'image/png' }, { src: 'img/icone-512.png', sizes: '512x512', type: 'image/png' }],
}, null, 2));
const arquivos = [];
const andar = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const c = `${d}/${f.name}`; if (f.isDirectory()) andar(c); else arquivos.push(c.slice(4)); } };
andar('www');
const { createHash } = await import('node:crypto');
const h = createHash('sha1'); for (const f of arquivos.sort()) h.update(f).update(fs.readFileSync(`www/${f}`));
const versao = h.digest('hex').slice(0, 10);
fs.writeFileSync('www/sw.js', `// Gerado pelo build. Guarda o app (cache) e pega os horários novos quando tem internet.
const CACHE = 'vaievolta-${versao}';
const ARQUIVOS = ${JSON.stringify(['./', ...arquivos.filter((f) => f !== 'sw.js')])};
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ARQUIVOS)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return; // mapa, Firebase e GitHub vão direto
  if (u.pathname.endsWith('dados.json')) { e.respondWith(fetch(e.request).then((r) => { const c = r.clone(); caches.open(CACHE).then((k) => k.put(e.request, c)); return r; }).catch(() => caches.match(e.request))); return; }
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((r) => r || fetch(e.request)));
});
// Notificação com o app fechado (Web Push pelo Firebase). O iPhone exige mostrar uma notificação a cada push.
self.addEventListener('push', (e) => {
  let j = {}; try { j = e.data ? e.data.json() : {}; } catch (_) { j = { notification: { body: e.data ? e.data.text() : '' } }; }
  const n = j.notification || {}; const d = j.data || {};
  e.waitUntil(self.registration.showNotification(n.title || d.titulo || 'Vai e Volta', { body: n.body || d.texto || '', icon: 'img/icone-192.png', badge: 'img/icone-192.png', tag: d.tipo || 'vaievolta', data: d }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const d = e.notification.data || {};
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((l) => {
    for (const c of l) { c.postMessage({ push: d }); if ('focus' in c) return c.focus(); }
    return self.clients.openWindow('./');
  }));
});
`);
console.log('www pronto');
