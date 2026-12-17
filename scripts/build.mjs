// Monta a pasta www (o que vai dentro do app) a partir de src/ e data/.
import { build } from 'esbuild';
import fs from 'node:fs';

fs.rmSync('www', { recursive: true, force: true });
fs.mkdirSync('www/img', { recursive: true });

await build({
  entryPoints: ['src/app.js'],
  bundle: true,
  minify: true,
  format: 'esm',
  splitting: true, // o Firebase (sinal de chegada) fica num pedaço separado e só carrega se estiver configurado
  target: ['chrome100'],
  outdir: 'www',
  chunkNames: 'pedacos/[name]-[hash]',
  logLevel: 'warning',
});

for (const f of ['index.html', 'estilo.css']) fs.copyFileSync(`src/${f}`, `www/${f}`);
for (const f of fs.readdirSync('src/img')) fs.copyFileSync(`src/img/${f}`, `www/img/${f}`);
fs.copyFileSync('node_modules/maplibre-gl/dist/maplibre-gl.css', 'www/maplibre-gl.css');
fs.copyFileSync('node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs', 'www/maplibre-gl-worker.mjs');
fs.copyFileSync('data/rotas.json', 'www/dados.json');
console.log('www pronto');
