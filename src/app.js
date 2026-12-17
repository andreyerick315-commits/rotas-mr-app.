// Rotas Mr — telas e integração com o celular (GPS, avisos, links).
import { Capacitor, CapacitorHttp, SystemBars, SystemBarsStyle, SystemBarType } from '@capacitor/core';
import { Geolocation } from '@capacitor/geolocation';
import { LocalNotifications } from '@capacitor/local-notifications';
import { Preferences } from '@capacitor/preferences';
import { AppLauncher } from '@capacitor/app-launcher';
import { App } from '@capacitor/app';
import * as maplibregl from 'maplibre-gl';
import * as L from './logica.js';

const URL_DADOS = 'https://raw.githubusercontent.com/andreyerick315-commits/rotas-mr-app./main/data/rotas.json';
const LINK_APP = 'https://github.com/andreyerick315-commits/rotas-mr-app./releases/latest/download/RotasMr.apk';
const ESTILO_MAPA = 'https://tiles.openfreemap.org/styles/liberty';
const NATIVO = Capacitor.isNativePlatform();
const ID_FAV0 = 100000;

const S = {
  dados: null, aba: 'inicio', sentido: 'Ida', data: L.soDia(new Date()), horaMin: 420,
  gps: null, gpsEstado: 'nada', origem: 'gps', casa: null, turno: null,
  cfg: { aviso: 20, maxKm: 1.5, janela: 90 }, favs: [], lembretes: [], sel: null, resultado: null,
  mapa: null, mapaPronto: false, mapaOnline: false, mapaFalhou: false, marcadores: [], exato: 'granted', versaoApp: '',
};

// ---------------------------------------------------------------- utilidades
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const DIAS_SEM = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const pref = {
  async get(k, def) {
    try { const { value } = await Preferences.get({ key: k }); return value ? JSON.parse(value) : def; } catch { return def; }
  },
  async set(k, v) { try { await Preferences.set({ key: k, value: JSON.stringify(v) }); } catch { /* sem espaço */ } },
};
const chaveOnibus = (o) => `${o.sentido}|${o.saida}|${o.paradas[0] || 'porta'}|${o.dias}`;
const acharOnibus = (k) => S.dados.onibus.find((o) => chaveOnibus(o) === k) || null;
const nomeDia = (d) => {
  const hoje = L.soDia(new Date());
  const dif = Math.round((L.soDia(d) - hoje) / 86400000);
  if (dif === 0) return 'hoje';
  if (dif === 1) return 'amanhã';
  return `${DIAS_SEM[d.getDay()]} ${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
};
function quandoTexto(quando) {
  const min = Math.round((quando - new Date()) / 60000);
  if (min < 0) return 'já passou';
  if (min < 24 * 60 && L.soDia(quando).getTime() === L.soDia(new Date()).getTime()) return `em ${L.duracao(min)}`;
  return `${nomeDia(quando)} às ${L.hhmm(quando.getHours() * 60 + quando.getMinutes())}`;
}
let toastTimer = null;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 3500);
}
async function abrirLink(url) {
  try { if (NATIVO) { await AppLauncher.openUrl({ url }); return; } } catch { /* tenta pelo navegador */ }
  window.open(url, '_blank');
}

const IC = {
  casa: '<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/>',
  mapa: '<path d="M9 4L3 6v14l6-2 6 2 6-2V4l-6 2z"/><path d="M9 4v14M15 6v14"/>',
  sino: '<path d="M6 16V11a6 6 0 1112 0v5l2 2H4z"/><path d="M10 20a2 2 0 004 0"/>',
  estrela: '<path d="M12 3l2.8 5.8 6.2.9-4.5 4.4 1 6.2L12 17.4 6.5 20.3l1-6.2L3 9.7l6.2-.9z"/>',
  pin: '<path d="M12 21s-7-6.2-7-11.5A7 7 0 0119 9.5C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
  alvo: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.5"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>',
  zap: '<path d="M20 12a8 8 0 01-11.8 7L4 20l1.1-4A8 8 0 1120 12z"/><path d="M9 9.5c.5 2.5 2.5 4.5 5 5l1.3-1.3 2 1-1 2c-4 0-8.3-4.3-8.3-8.3l2-1 1 2z"/>',
  ape: '<circle cx="13" cy="4" r="2"/><path d="M10 21l2-6 3 3v3M7 12l3-4 4 1 2 3 3 1M12 15l-1-5"/>',
  rota: '<circle cx="6" cy="18" r="2"/><circle cx="18" cy="6" r="2"/><path d="M8 18h6a3 3 0 000-6h-4a3 3 0 010-6h6"/>',
  lixo: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  engr: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 01-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 010-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 014 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 010 4h-.1a1.7 1.7 0 00-1.5 1z"/>',
  relogio: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
};
const icone = (n, cls = '') => `<svg class="ic ${cls}" viewBox="0 0 24 24" aria-hidden="true">${IC[n]}</svg>`;

// ---------------------------------------------------------------- dados
function valido(d) { return d && Array.isArray(d.onibus) && d.pontos && d.brf && d.versao; }
async function carregarDados() {
  const cache = await pref.get('dados', null);
  let base = null;
  try { base = await (await fetch('dados.json')).json(); } catch { /* sem cópia */ }
  const ok = [cache, base].filter(valido).sort((a, b) => (a.versao < b.versao ? 1 : -1));
  S.dados = ok[0];
}
async function atualizarDados(manual = false) {
  try {
    let novo;
    const url = `${URL_DADOS}?t=${Date.now()}`;
    if (NATIVO) {
      const r = await CapacitorHttp.get({ url, connectTimeout: 8000, readTimeout: 8000 });
      novo = typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
    } else {
      const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 8000);
      novo = await (await fetch(url, { signal: ctrl.signal })).json(); clearTimeout(t);
    }
    if (!valido(novo)) throw new Error('inválido');
    if (novo.versao > S.dados.versao) {
      S.dados = novo; await pref.set('dados', novo);
      toast(`Horários atualizados (${novo.atualizado}).`);
      renderTudo(); reagendarFavoritos();
    } else if (manual) toast('Você já tem os horários mais novos.');
  } catch {
    if (manual) toast('Sem internet agora. Continuo com os horários salvos.');
  }
}

// ---------------------------------------------------------------- GPS
async function pegarGPS(fresco = false) {
  S.gpsEstado = 'buscando'; renderLugar();
  try {
    if (NATIVO) {
      let p = await Geolocation.checkPermissions();
      if (p.location !== 'granted' && p.coarseLocation !== 'granted') {
        p = await Geolocation.requestPermissions();
        if (p.location !== 'granted' && p.coarseLocation !== 'granted') throw new Error('negado');
      }
    }
    const pos = await Geolocation.getCurrentPosition({ enableHighAccuracy: true, timeout: 20000, maximumAge: fresco ? 0 : 120000 });
    S.gps = { lat: pos.coords.latitude, lng: pos.coords.longitude, prec: pos.coords.accuracy, quando: Date.now() };
    S.gpsEstado = 'ok';
  } catch (e) {
    const m = String((e && e.message) || e).toLowerCase();
    S.gpsEstado = m.includes('negado') || m.includes('denied') || m.includes('permission') ? 'negado' : m.includes('not enabled') || m.includes('disabled') ? 'desligado' : 'erro';
  }
  renderLugar(); renderResultado(); if (S.aba === 'mapa') renderMapa();
  return S.gps;
}

function lugarAtual() {
  if (S.sentido === 'Volta') {
    if (S.origem === 'casa' && S.casa) return { ...S.casa, rotulo: 'Minha casa' };
    return S.gps ? { ...S.gps, rotulo: 'onde você está' } : null;
  }
  if (S.origem === 'casa' && S.casa) return { ...S.casa, rotulo: 'Minha casa' };
  return S.gps ? { ...S.gps, rotulo: 'onde você está' } : null;
}
const perto = (lugar) => { const m = L.lugarMaisPerto(S.dados, lugar); return m ? m.nome : ''; };

// ---------------------------------------------------------------- Início
function renderLugar() {
  const el = $('campo-lugar');
  const ida = S.sentido === 'Ida';
  const chips = [];
  if (ida || !S.casa) chips.push(`<button class="chip ${S.origem === 'gps' || !S.casa ? 'on' : ''}" data-origem="gps">${icone('alvo')}Onde estou agora</button>`);
  if (S.casa) chips.push(`<button class="chip ${S.origem === 'casa' ? 'on' : ''}" data-origem="casa">${icone('casa')}Minha casa</button>`);
  if (!ida && S.casa) chips.push(`<button class="chip ${S.origem === 'gps' ? 'on' : ''}" data-origem="gps">${icone('alvo')}Onde estou</button>`);
  let status = '';
  const usaGps = S.origem === 'gps' || !S.casa;
  if (usaGps) {
    status = {
      nada: 'Toque em "Onde estou agora" para usar o GPS.',
      buscando: 'Procurando sua localização…',
      ok: S.gps ? `Perto de <b>${esc(perto(S.gps))}</b> · precisão de ${Math.round(S.gps.prec || 0)} m` : '',
      negado: 'O app precisa da sua localização para achar os pontos perto de você. <button class="link" data-acao="gps">Permitir</button>',
      desligado: 'A localização do celular está desligada. Ligue e <button class="link" data-acao="gps">tente de novo</button>.',
      erro: 'Não consegui pegar sua localização. <button class="link" data-acao="gps">Tentar de novo</button>',
    }[S.gpsEstado];
  } else status = `Saindo da Minha casa, perto de <b>${esc(perto(S.casa))}</b>`;
  if (!ida && !S.casa) status += '<div class="dica">Salve sua casa para o app saber onde você desce na volta. Faça isso quando estiver em casa. <button class="link" data-acao="salvar-casa">Salvar minha casa agora</button></div>';
  if (!ida && S.casa && S.origem === 'casa') status = `Indo para a Minha casa, perto de <b>${esc(perto(S.casa))}</b>`;
  $('rot-lugar').textContent = ida ? 'DE ONDE VOCÊ SAI' : 'PARA ONDE VOCÊ VAI';
  el.innerHTML = `<div class="chips">${chips.join('')}</div><div class="status">${status}</div>`;
}

function renderForm() {
  document.querySelectorAll('[data-sentido]').forEach((b) => b.classList.toggle('on', b.dataset.sentido === S.sentido));
  $('rot-hora').textContent = S.sentido === 'Ida' ? 'CHEGAR NA MBRF ATÉ' : 'SAIO DA MBRF ÀS';
  $('hora').value = L.hhmm(S.horaMin);
  const hoje = L.soDia(new Date());
  const dif = Math.round((S.data - hoje) / 86400000);
  document.querySelectorAll('[data-dia]').forEach((b) => b.classList.toggle('on', Number(b.dataset.dia) === dif));
  $('data').value = L.chaveDia(S.data);
  $('data').classList.toggle('on', dif < 0 || dif > 1);
  $('dia-nome').textContent = nomeDia(S.data);
  const t = S.turno;
  $('turno-chip').innerHTML = t
    ? `<button class="chip turno" data-acao="usar-turno">${icone('relogio')}Meu turno: ${esc(t.entrada)}–${esc(t.saida)} · usar</button>`
    : '<button class="link" data-acao="ajustes">Salvar meu turno (o app já abre no ônibus certo)</button>';
}

function bannerDia() {
  const f = L.feriadoDe(S.dados, S.data);
  if (!f) return '';
  if (f.tipo === 'feriado') return `<div class="faixa feriado"><b>${esc(nomeDia(S.data))}: ${esc(f.nome)}.</b> As rotas de segunda a sexta e de segunda a sábado não rodam em feriado.</div>`;
  return `<div class="faixa facultativo"><b>${esc(f.nome)}</b> é ponto facultativo. A MR pode mudar os horários: confirme.</div>`;
}

function cartao(it, i) {
  const o = it.o, ida = o.sentido === 'Ida', p = it.parada;
  const fav = S.favs.some((f) => f.chave === chaveOnibus(o) && f.parada === (p ? p.nome : null));
  const lin1 = p
    ? `${ida ? 'Pegue no ponto' : 'Desça no ponto'} <b>${esc(p.nome)}</b> · ${p.ordem}º de ${o.paradas.length}${p.min != null ? ` · ${ida ? 'passa' : 'chega'} ~${L.hhmm(p.min)}` : ''}`
    : 'Porta a porta: deixa cada um onde estiver (em Vitória)';
  const chip = ida ? `chega ${o.chegada}` : o.chegada ? `fim ${o.chegada}` : 'volta';
  const avisos = [it.aviso, o.nota].filter(Boolean).map((a) => `<div class="aviso">${esc(a)}</div>`).join('');
  return `<article class="bus" data-i="${i}">
    <div class="t"><b>${o.saida}</b><span class="tag">${chip}</span></div>
    <div class="l1">${lin1}</div>
    <div class="l2">${p ? esc(L.distTexto(it.dist)) + ' · ' : ''}${L.diasTexto(o)} · ${esc(o.regiao)}</div>
    <div class="rel">${esc(L.relacaoTexto(it, o.sentido))}</div>${avisos}
    <div class="acoes">
      <button data-acao="fav" data-i="${i}" class="${fav ? 'on' : ''}">${icone('estrela')}${fav ? 'Salvo' : 'Salvar'}</button>
      <button data-acao="avisar" data-i="${i}">${icone('sino')}Avisar</button>
      <button data-acao="ver-mapa" data-i="${i}">${icone('mapa')}Mapa</button>
      <button data-acao="zap" data-i="${i}">${icone('zap')}WhatsApp</button>
    </div></article>`;
}

function renderResultado() {
  const el = $('resultado');
  if (!S.dados) return;
  const lugar = lugarAtual();
  const banner = bannerDia();
  if (!lugar) {
    S.resultado = null;
    el.innerHTML = banner + `<div class="vazio">${S.sentido === 'Volta' && !S.casa ? 'Salve a Minha casa ou use "Onde estou agora" para ver os ônibus de volta.' : 'Assim que o GPS achar você, os ônibus aparecem aqui.'}</div>`;
    return;
  }
  const r = L.buscar({ dados: S.dados, sentido: S.sentido, lugar, data: S.data, horaMin: S.horaMin, janela: S.cfg.janela, maxKm: S.cfg.maxKm });
  S.resultado = r;
  const ida = S.sentido === 'Ida';
  let resumo;
  if (r.modo === 'ok') resumo = `${r.total} ${r.total > 1 ? 'ônibus' : 'ônibus'} para você ${ida ? `(chegam até ${L.duracao(S.cfg.janela)} antes)` : `(saem em até ${L.duracao(S.cfg.janela)})`}${r.total > 8 ? ' · mostrando os 8 mais perto do seu horário' : ''}`;
  else if (r.modo === 'perto') resumo = 'Nenhum ônibus no seu horário. Os mais perto dele:';
  else {
    const mp = r.maisPerto;
    resumo = `Nenhum ônibus passa a até ${String(S.cfg.maxKm).replace('.', ',')} km de você ${nomeDia(S.data)}.`
      + (mp && mp.p ? ` O ponto com ônibus mais perto é <b>${esc(mp.p.nome)}</b> (${esc(L.distTexto(mp.dist))}). <button class="link" data-acao="ajustes">Aumentar a distância</button>` : '');
  }
  el.innerHTML = banner + `<h2 class="resumo">${resumo}</h2>` + r.itens.map(cartao).join('');
}

// ---------------------------------------------------------------- seleção
function selecionar(it, data = S.data) {
  S.sel = { chave: chaveOnibus(it.o), parada: it.parada ? it.parada.nome : null, data };
}
function itemSelecionado() {
  if (!S.sel && S.resultado && S.resultado.itens.length) selecionar(S.resultado.itens[0]);
  if (!S.sel) return null;
  const o = acharOnibus(S.sel.chave);
  if (!o) { S.sel = null; return null; }
  const paradas = L.paradasComHora(o, S.dados);
  const parada = paradas.find((p) => p.nome === S.sel.parada) || null;
  const base = L.naHora(S.sel.data, L.minutoDoAviso(o, S.sel.parada, S.dados));
  return { o, paradas, parada, data: S.sel.data, base };
}

// ---------------------------------------------------------------- Mapa
async function estiloMapa() {
  try {
    const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 7000);
    const r = await fetch(ESTILO_MAPA, { signal: ctrl.signal }); clearTimeout(t);
    if (!r.ok) throw new Error('estilo');
    S.mapaOnline = true;
    return await r.json();
  } catch {
    S.mapaOnline = false;
    return { version: 8, sources: {}, layers: [{ id: 'fundo', type: 'background', paint: { 'background-color': '#EFE7DE' } }] };
  }
}
async function garantirMapa() {
  if (S.mapa || S.mapaFalhou) return;
  try {
    const style = await estiloMapa();
    S.mapa = new maplibregl.Map({ container: 'mapa', style, center: [-35.295, -8.115], zoom: 12.5, attributionControl: { compact: true } });
    S.mapa.on('load', () => { S.mapaPronto = true; desenharRota(); });
  } catch {
    S.mapaFalhou = true;
  }
  renderNotaMapa();
}
function renderNotaMapa() {
  const n = $('mapa-nota');
  if (S.mapaFalhou) n.innerHTML = '<div class="nota-mapa">Este celular não conseguiu abrir o mapa. Use o botão do Google Maps abaixo.</div>';
  else if (S.mapa && !S.mapaOnline) n.innerHTML = '<div class="nota-mapa">Sem internet: o mapa de ruas não carregou. A rota e os pontos aparecem mesmo assim.</div>';
  else n.innerHTML = '';
}
function desenharRota() {
  const m = S.mapa;
  if (!m || !S.mapaPronto) return;
  S.marcadores.forEach((k) => k.remove()); S.marcadores = [];
  const sel = itemSelecionado();
  const coords = sel ? sel.paradas.map((p) => [p.lng, p.lat]) : [];
  const geo = { type: 'Feature', geometry: { type: 'LineString', coordinates: coords.length > 1 ? coords : [] }, properties: {} };
  if (m.getSource('rota')) m.getSource('rota').setData(geo);
  else {
    m.addSource('rota', { type: 'geojson', data: geo });
    m.addLayer({ id: 'rota-borda', type: 'line', source: 'rota', paint: { 'line-color': '#FFFFFF', 'line-width': 9, 'line-opacity': 0.9 }, layout: { 'line-join': 'round', 'line-cap': 'round' } });
    m.addLayer({ id: 'rota-linha', type: 'line', source: 'rota', paint: { 'line-color': '#C8102E', 'line-width': 5 }, layout: { 'line-join': 'round', 'line-cap': 'round' } });
  }
  const b = new maplibregl.LngLatBounds();
  if (sel) {
    sel.paradas.forEach((p) => {
      const d = document.createElement('div');
      const meu = sel.parada && p.nome === sel.parada.nome;
      d.className = 'pt' + (p.brf ? ' brf' : '') + (meu ? ' meu' : '');
      if (p.brf) d.textContent = 'MBRF';
      d.title = p.nome;
      if (meu || p.brf) {
        const r = document.createElement('span'); r.className = 'rot'; r.textContent = p.brf ? '' : p.nome; if (!p.brf) d.appendChild(r);
      }
      S.marcadores.push(new maplibregl.Marker({ element: d }).setLngLat([p.lng, p.lat]).addTo(m));
      b.extend([p.lng, p.lat]);
    });
  }
  const lugar = lugarAtual();
  if (lugar) {
    const d = document.createElement('div'); d.className = 'voce'; d.title = 'Você';
    S.marcadores.push(new maplibregl.Marker({ element: d }).setLngLat([lugar.lng, lugar.lat]).addTo(m));
    b.extend([lugar.lng, lugar.lat]);
  }
  if (!b.isEmpty()) {
    const folha = $('folha').getBoundingClientRect().height;
    m.fitBounds(b, { padding: { top: 110, bottom: Math.min(folha + 20, window.innerHeight * 0.6), left: 36, right: 36 }, maxZoom: 15.5, duration: 0 });
  }
}
function renderMapa() {
  const sel = itemSelecionado();
  const lugar = lugarAtual();
  const ida = S.sentido === 'Ida';
  $('mapa-busca').innerHTML = lugar
    ? (ida ? `${icone('pin')}${esc(lugar.rotulo === 'Minha casa' ? 'Minha casa' : perto(lugar))} → MBRF · ${L.hhmm(S.horaMin)}` : `${icone('pin')}MBRF → ${esc(lugar.rotulo === 'Minha casa' ? 'Minha casa' : perto(lugar))} · ${L.hhmm(S.horaMin)}`)
    : `${icone('pin')}Procurando você…`;
  const f = $('folha');
  if (!sel) {
    f.innerHTML = '<div class="alca"></div><div class="vazio">Escolha um ônibus no Início para ver a rota aqui.</div>';
  } else {
    const { o, parada, base } = sel;
    const vIda = o.sentido === 'Ida';
    const falta = Math.round((base - new Date()) / 60000);
    const cont = falta >= 0 && falta < 24 * 60 ? `<div class="cont"><b>${falta < 60 ? falta : L.duracao(falta)}</b><small>${falta < 60 ? 'min' : ''}</small></div>` : '';
    const tit = vIda ? `PRÓXIMO ÔNIBUS · PONTO ${esc((parada && parada.nome) || '').toUpperCase()}` : 'VOLTA · SAI DA MBRF';
    const hora = vIda ? (parada && parada.min != null ? L.hhmm(parada.min) : o.saida) : o.saida;
    const sub = vIda ? `${nomeDia(sel.data)} · ônibus das ${o.saida} · chega na MBRF ${o.chegada}`
      : `${nomeDia(sel.data)} · ${parada ? `desça no ${esc(parada.nome)}${parada.min != null ? ` ~${L.hhmm(parada.min)}` : ''}` : 'porta a porta'}`;
    const outros = (S.resultado ? S.resultado.itens : []).filter((it) => !(chaveOnibus(it.o) === S.sel.chave && (it.parada ? it.parada.nome : null) === S.sel.parada));
    f.innerHTML = `<div class="alca"></div>
      <div class="grande"><div><small>${tit}</small><b class="hora">${hora}</b><div class="sub">${sub}</div></div>${cont}</div>
      <div class="botoes">
        ${vIda && parada ? `<button class="btn claro" data-acao="ape">${icone('ape')}Ir a pé até o ponto</button>` : ''}
        <button class="btn ouro" data-acao="rota-google">${icone('rota')}Rota no Google Maps</button>
      </div>
      ${outros.length ? `<h3>Outros horários</h3>${outros.map((it) => `<button class="linha-hor" data-acao="trocar" data-i="${S.resultado.itens.indexOf(it)}"><span>${it.o.sentido === 'Ida' ? `Passa <b>~${it.parada && it.parada.min != null ? L.hhmm(it.parada.min) : it.o.saida}</b> no ${esc(it.parada ? it.parada.nome : 'seu ponto')}` : `Sai <b>${it.o.saida}</b> · desce no ${esc(it.parada ? it.parada.nome : 'porta a porta')}`}</span><small>${it.o.sentido === 'Ida' ? `chega ${it.o.chegada}` : it.o.chegada ? `fim ${it.o.chegada}` : ''}</small></button>`).join('')}` : ''}
      <p class="mini">A linha vermelha liga os pontos na ordem da rota; o caminho exato pelas ruas está no Google Maps. Horário no ponto é estimado.</p>`;
  }
  renderNotaMapa();
  desenharRota();
}

// ---------------------------------------------------------------- Avisos
async function prepararAvisos() {
  if (!NATIVO) return;
  try { await LocalNotifications.createChannel({ id: 'onibus', name: 'Avisos do ônibus', description: 'Lembretes antes de o ônibus passar', importance: 5, visibility: 1, vibration: true }); } catch { /* ok */ }
  try { const ex = await LocalNotifications.checkExactNotificationSetting(); S.exato = ex.exact_alarm; } catch { /* ok */ }
}
async function permissaoAvisos() {
  try {
    let p = await LocalNotifications.checkPermissions();
    if (p.display !== 'granted') p = await LocalNotifications.requestPermissions();
    if (p.display !== 'granted') { toast('Permita as notificações do Rotas Mr para receber os avisos.'); return false; }
    return true;
  } catch { return true; }
}
function textoAviso(o, parada, antes) {
  if (o.sentido === 'Ida') {
    return {
      title: `🚌 Ônibus das ${o.saida} em ${antes} min`,
      body: `Passa no ponto ${parada ? parada.nome : ''}${parada && parada.min != null ? ` por volta das ${L.hhmm(parada.min)}` : ''}. Chega na MBRF ${o.chegada}.`,
    };
  }
  return {
    title: `🚌 Volta das ${o.saida} em ${antes} min`,
    body: `Sai da MBRF às ${o.saida}.${parada ? ` Desça no ${parada.nome}${parada.min != null ? ` (~${L.hhmm(parada.min)})` : ''}.` : ' Porta a porta.'}`,
  };
}
async function agendar(lista) {
  if (!lista.length) return;
  try {
    await LocalNotifications.schedule({
      notifications: lista.map((n) => ({
        id: n.nid, title: n.title, body: n.body, channelId: 'onibus', smallIcon: 'ic_stat_onibus', iconColor: '#C8102E',
        schedule: { at: new Date(n.quando), allowWhileIdle: true }, extra: { chave: n.chave, parada: n.parada },
      })),
    });
  } catch { /* no navegador de teste o aviso pode não sair */ }
}
async function avisarUmaVez(sel) {
  if (!(await permissaoAvisos())) return;
  const antes = S.cfg.aviso;
  let quando = new Date(sel.base.getTime() - antes * 60000);
  if (sel.base <= new Date()) { toast('Esse horário já passou.'); return; }
  if (quando <= new Date()) quando = new Date(Date.now() + 5000);
  const nid = 1 + (Math.floor(Date.now() / 1000) % 90000);
  const t = textoAviso(sel.o, sel.parada, Math.max(1, Math.round((sel.base - quando) / 60000)));
  const item = { nid, chave: chaveOnibus(sel.o), parada: sel.parada ? sel.parada.nome : null, base: sel.base.toISOString(), quando: quando.toISOString(), ...t };
  await agendar([item]);
  S.lembretes = S.lembretes.filter((l) => !(l.chave === item.chave && l.parada === item.parada && l.base === item.base)).concat(item);
  await pref.set('lembretes', S.lembretes);
  toast(`Aviso marcado: ${quandoTexto(quando)}.`);
  if (S.exato === 'denied') toast('Para o aviso sair na hora certa, permita "Alarmes e lembretes" para o Rotas Mr.');
  renderLembretes();
}
async function cancelarIds(ids) {
  if (!ids.length) return;
  try { await LocalNotifications.cancel({ notifications: ids.map((id) => ({ id })) }); } catch { /* ok */ }
}
async function reagendarFavoritos() {
  if (!S.dados) return;
  try {
    const pend = await LocalNotifications.getPending();
    await cancelarIds(pend.notifications.map((n) => n.id).filter((id) => id >= ID_FAV0));
  } catch { /* ok */ }
  const lista = []; let nid = ID_FAV0;
  const agora = new Date();
  for (const f of S.favs.filter((x) => x.avisar)) {
    const o = acharOnibus(f.chave); if (!o) continue;
    const parada = L.paradasComHora(o, S.dados).find((p) => p.nome === f.parada) || null;
    for (const base of L.proximasVezes(o, f.parada, S.dados, agora, 30)) {
      const quando = new Date(base.getTime() - S.cfg.aviso * 60000);
      if (quando <= agora) continue;
      lista.push({ nid: nid++, chave: f.chave, parada: f.parada, quando: quando.toISOString(), ...textoAviso(o, parada, S.cfg.aviso) });
      if (lista.length >= 400) break;
    }
  }
  await agendar(lista);
}
function proximoDoFavorito(f) {
  const o = acharOnibus(f.chave); if (!o) return null;
  const v = L.proximasVezes(o, f.parada, S.dados, new Date(), 14);
  return v.length ? { o, base: v[0] } : { o, base: null };
}
function proximoAlvo() {
  const cands = [];
  const agora = new Date();
  for (const l of S.lembretes) if (new Date(l.base) > agora) cands.push({ chave: l.chave, parada: l.parada, base: new Date(l.base) });
  for (const f of S.favs.filter((x) => x.avisar)) { const p = proximoDoFavorito(f); if (p && p.base) cands.push({ chave: f.chave, parada: f.parada, base: p.base }); }
  cands.sort((a, b) => a.base - b.base);
  return cands[0] || null;
}

function renderLembretes() {
  const el = $('lembretes');
  if (!S.dados) return;
  let alvo = null;
  if (S.sel) alvo = itemSelecionado();
  if (!alvo) {
    const p = proximoAlvo();
    if (p) { S.sel = { chave: p.chave, parada: p.parada, data: L.soDia(p.base) }; alvo = itemSelecionado(); }
  }
  const agora = new Date();
  let hero, linha = '', botoes = '';
  if (alvo) {
    const { o, parada, base, paradas } = alvo;
    const ida = o.sentido === 'Ida';
    const falta = Math.round((base - agora) / 60000);
    const grande = falta >= 0 && falta < 24 * 60 ? `${falta < 60 ? falta : L.duracao(falta)}<span>${falta < 60 ? ' min' : ''}</span>` : `<span class="dia">${esc(nomeDia(alvo.data))}</span>`;
    hero = `<h1>${ida ? 'Seu ônibus passa em' : 'Sua volta sai em'}</h1>
      <div class="k"><div class="num">${falta < 0 ? '<span class="dia">já passou</span>' : grande}</div>
      <div class="info">${ida ? `Ponto <b>${esc(parada ? parada.nome : '')}</b> · ${parada && parada.min != null ? L.hhmm(parada.min) : o.saida}<br>Ônibus das ${o.saida} · chega na MBRF ${o.chegada}` : `Sai da MBRF às <b>${o.saida}</b><br>${parada ? `Desça no ${esc(parada.nome)}${parada.min != null ? ` ~${L.hhmm(parada.min)}` : ''}` : 'Porta a porta'}`}</div></div>`;
    const jaTem = S.lembretes.some((l) => l.chave === chaveOnibus(o) && l.parada === (parada ? parada.nome : null) && l.base === base.toISOString());
    const fav = S.favs.find((f) => f.chave === chaveOnibus(o) && f.parada === (parada ? parada.nome : null));
    botoes = `<button class="btn vermelho" data-acao="avisar-sel" ${jaTem || falta < 0 ? 'disabled' : ''}>${icone('sino')}${jaTem ? `Aviso marcado (${S.cfg.aviso} min antes)` : `Me avisar ${S.cfg.aviso} min antes`}</button>
      <button class="btn contorno" data-acao="todo-dia">${fav && fav.avisar ? 'Avisando todo dia que ele roda ✓' : 'Avisar todo dia que ele roda'}</button>`;
    linha = `<div class="k linha-tempo">${paradas.map((p) => `<div class="st ${parada && p.nome === parada.nome ? 'me' : ''} ${p.brf ? 'brf' : ''}"><span class="h">${p.min != null ? L.hhmm(p.min) : '—'}</span><i></i><span>${esc(p.nome)}</span></div>`).join('')}</div>`;
  } else {
    hero = '<h1>Nenhum aviso marcado</h1><div class="k"><div class="info">No Início, toque em <b>Avisar</b> num ônibus. Ou salve um favorito e ligue "avisar todo dia".</div></div>';
  }
  const ativos = [];
  for (const l of S.lembretes.filter((x) => new Date(x.base) > agora).sort((a, b) => new Date(a.base) - new Date(b.base))) {
    const o = acharOnibus(l.chave);
    if (o) ativos.push(`<div class="lem"><div><b>${o.sentido === 'Ida' ? `Ônibus das ${o.saida}` : `Volta das ${o.saida}`}</b><small>${esc(l.parada || 'porta a porta')} · aviso ${esc(quandoTexto(new Date(l.quando)))}</small></div><button class="ic-btn" data-acao="apagar-lem" data-nid="${l.nid}" aria-label="Apagar aviso">${icone('lixo')}</button></div>`);
  }
  for (const f of S.favs.filter((x) => x.avisar)) {
    const p = proximoDoFavorito(f);
    if (p) ativos.push(`<div class="lem"><div><b>${p.o.sentido === 'Ida' ? `Ônibus das ${p.o.saida}` : `Volta das ${p.o.saida}`} · todo dia</b><small>${esc(f.parada || 'porta a porta')} · próximo ${p.base ? esc(quandoTexto(p.base)) : '—'}</small></div><button class="ic-btn" data-acao="parar-fav" data-chave="${esc(f.chave)}" data-parada="${esc(f.parada || '')}" aria-label="Parar aviso diário">${icone('lixo')}</button></div>`);
  }
  el.innerHTML = `<div class="hero"><div class="hero-in"><img src="img/logo.png" class="logo" alt="">${hero}</div></div>
    <div class="corpo">${botoes ? `<div class="btns">${botoes}</div>` : ''}${linha}
    <h2>Avisos marcados</h2>${ativos.length ? ativos.join('') : '<p class="mini">Nenhum aviso marcado.</p>'}
    ${S.exato === 'denied' ? '<div class="faixa facultativo">Para o aviso sair na hora certa, permita "Alarmes e lembretes". <button class="link" data-acao="exato">Abrir permissão</button></div>' : ''}
    <button class="link claro" data-acao="testar">Testar aviso agora</button></div>`;
}

// ---------------------------------------------------------------- Favoritos
function renderFavoritos() {
  const el = $('favoritos');
  if (!S.dados) return;
  const casa = S.casa ? `Salva perto de <b>${esc(perto(S.casa))}</b>` : 'Ainda não salva';
  const turno = S.turno ? `Entrada ${esc(S.turno.entrada)} · saída ${esc(S.turno.saida)} · ${esc(S.turno.dias.toLowerCase())}` : 'Ainda não salvo';
  const lista = S.favs.map((f, i) => {
    const o = acharOnibus(f.chave);
    if (!o) return `<article class="fav"><b>Ônibus que não existe mais na planilha</b><button class="link" data-acao="rem-fav" data-f="${i}">Remover</button></article>`;
    const parada = L.paradasComHora(o, S.dados).find((p) => p.nome === f.parada) || null;
    const p = proximoDoFavorito(f);
    const ida = o.sentido === 'Ida';
    return `<article class="fav">
      <div class="t"><b>${ida ? 'Ida' : 'Volta'} · ${o.saida}</b><span class="tag">${L.diasTexto(o)}</span></div>
      <div class="l1">${ida ? `Ponto <b>${esc(f.parada || '')}</b>${parada && parada.min != null ? ` · passa ~${L.hhmm(parada.min)}` : ''} · chega ${o.chegada}` : `Desce no <b>${esc(f.parada || 'porta a porta')}</b>${parada && parada.min != null ? ` ~${L.hhmm(parada.min)}` : ''}`}</div>
      <div class="l2">Próximo: ${p && p.base ? esc(quandoTexto(p.base)) : 'sem dia nas próximas 2 semanas'}</div>
      <label class="troca"><input type="checkbox" data-acao="fav-avisar" data-f="${i}" ${f.avisar ? 'checked' : ''}><span>Avisar todo dia que ele roda (${S.cfg.aviso} min antes)</span></label>
      <div class="acoes"><button data-acao="fav-mapa" data-f="${i}">${icone('mapa')}Mapa</button><button data-acao="fav-zap" data-f="${i}">${icone('zap')}WhatsApp</button><button data-acao="rem-fav" data-f="${i}">${icone('lixo')}Remover</button></div>
    </article>`;
  }).join('');
  el.innerHTML = `<div class="cartao meus">
      <div class="lin"><span>${icone('casa')}</span><div><b>Minha casa</b><small>${casa}</small></div><button class="link" data-acao="salvar-casa">${S.casa ? 'Atualizar' : 'Salvar agora'}</button></div>
      <div class="lin"><span>${icone('relogio')}</span><div><b>Meu turno</b><small>${turno}</small></div><button class="link" data-acao="ajustes">Editar</button></div>
    </div>
    <h2 class="sec">Ônibus salvos</h2>
    ${lista || '<div class="vazio">Toque em <b>Salvar</b> num ônibus do Início para ele aparecer aqui.</div>'}`;
}

// ---------------------------------------------------------------- Ajustes
function abrirAjustes() {
  const t = S.turno || { entrada: '07:00', saida: '16:48', dias: 'Seg a Sex' };
  const op = (v, atual, txt) => `<option value="${v}" ${String(v) === String(atual) ? 'selected' : ''}>${txt}</option>`;
  $('ajustes').innerHTML = `<div class="painel" role="dialog" aria-label="Ajustes">
    <div class="cab"><h2>Ajustes</h2><button class="ic-btn" data-acao="fechar" aria-label="Fechar">✕</button></div>
    <h3>Minha casa</h3>
    <p class="mini">${S.casa ? `Salva perto de <b>${esc(perto(S.casa))}</b>.` : 'Ainda não salva.'} Salve quando estiver em casa: o app usa esse lugar na volta.</p>
    <button class="btn claro" data-acao="salvar-casa">${icone('casa')}Salvar onde estou agora como Minha casa</button>
    <h3>Meu turno</h3>
    <div class="grade"><label>Entrada<input id="aj-entrada" type="time" value="${esc(t.entrada)}"></label><label>Saída<input id="aj-saida" type="time" value="${esc(t.saida)}"></label></div>
    <label>Dias<select id="aj-dias">${op('Seg a Sex', t.dias, 'Segunda a sexta')}${op('Seg a Sáb', t.dias, 'Segunda a sábado')}${op('Todos os dias', t.dias, 'Todos os dias')}</select></label>
    <div class="grade"><button class="btn vermelho" data-acao="salvar-turno">Salvar turno</button>${S.turno ? '<button class="btn claro" data-acao="apagar-turno">Apagar turno</button>' : ''}</div>
    <h3>Avisos e busca</h3>
    <label>Avisar antes de o ônibus passar<select id="aj-aviso">${[5, 10, 15, 20, 30, 45].map((v) => op(v, S.cfg.aviso, v + ' min')).join('')}</select></label>
    <label>Andar no máximo até o ponto<select id="aj-km">${[0.5, 1, 1.5, 2, 3, 5].map((v) => op(v, S.cfg.maxKm, String(v).replace('.', ',') + ' km')).join('')}</select></label>
    <label>Na ida, chegar no máximo antes<select id="aj-janela">${[30, 60, 90, 120, 180].map((v) => op(v, S.cfg.janela, L.duracao(v))).join('')}</select></label>
    <button class="btn vermelho" data-acao="salvar-cfg">Salvar</button>
    <h3>Horários</h3>
    <p class="mini">Versão ${esc(S.dados.versao)} · atualizada em ${esc(S.dados.atualizado)}. O app procura horários novos sozinho quando tem internet.</p>
    <button class="btn claro" data-acao="atualizar">Procurar atualização agora</button>
    <h3>Compartilhar o app</h3>
    <button class="btn claro" data-acao="zap-app">${icone('zap')}Mandar o Rotas Mr no WhatsApp</button>
    <h3>Sobre</h3>
    <p class="mini">Rotas Mr ${esc(S.versaoApp)} é um app <b>não oficial</b>, feito por colaboradores para consultar os horários da MR Transportes até a MBRF. Horários da planilha da MR; a hora em cada ponto é estimada. ${esc(S.dados.feriados_fonte || '')}</p>
    <p class="mini">Mapa: OpenFreeMap · © OpenMapTiles · dados © colaboradores do OpenStreetMap.</p>
  </div>`;
  $('ajustes').hidden = false;
}
const fecharAjustes = () => { $('ajustes').hidden = true; };

async function salvarCasa() {
  toast('Pegando sua localização…');
  const g = await pegarGPS(true);
  if (!g) { toast('Não consegui sua localização. Ligue o GPS e tente de novo.'); return; }
  S.casa = { lat: g.lat, lng: g.lng, quando: Date.now() };
  await pref.set('casa', S.casa);
  toast(`Minha casa salva perto de ${perto(S.casa)}.`);
  if (S.sentido === 'Volta') S.origem = 'casa';
  if (!$('ajustes').hidden) abrirAjustes();
  renderTudo();
}

// ---------------------------------------------------------------- WhatsApp
function mensagem(o, paradaNome) {
  const p = L.paradasComHora(o, S.dados).find((x) => x.nome === paradaNome) || null;
  const dias = L.diasTexto(o);
  if (o.sentido === 'Ida') {
    return `🚌 Pega o ônibus das ${o.saida} da MR no ponto ${paradaNome || ''}${p && p.min != null ? ` (passa ~${L.hhmm(p.min)})` : ''}. Chega na MBRF ${o.chegada}. Roda ${dias}.\n\nBaixe o Rotas Mr: ${LINK_APP}`;
  }
  return `🚌 Volta das ${o.saida} da MR saindo da MBRF. ${paradaNome ? `Desce no ${paradaNome}${p && p.min != null ? ` (~${L.hhmm(p.min)})` : ''}` : 'Porta a porta'}. Roda ${dias}.\n\nBaixe o Rotas Mr: ${LINK_APP}`;
}
const zap = (txt) => abrirLink('https://wa.me/?text=' + encodeURIComponent(txt));

// ---------------------------------------------------------------- abas e eventos
function irPara(aba) {
  S.aba = aba;
  document.querySelectorAll('.aba').forEach((s) => s.classList.toggle('ativa', s.id === 'aba-' + aba));
  document.querySelectorAll('.nav button').forEach((b) => b.classList.toggle('on', b.dataset.aba === aba));
  if (aba === 'mapa') { renderMapa(); garantirMapa().then(() => { if (S.mapa) { S.mapa.resize(); desenharRota(); } }); }
  if (aba === 'lembretes') renderLembretes();
  if (aba === 'favoritos') renderFavoritos();
  window.scrollTo(0, 0);
}
function renderTudo() {
  renderForm(); renderLugar(); renderResultado();
  if (S.aba === 'mapa') renderMapa();
  if (S.aba === 'lembretes') renderLembretes();
  if (S.aba === 'favoritos') renderFavoritos();
}
function aplicarTurno() {
  const p = L.padraoDoTurno(S.turno, new Date(), S.dados);
  S.sentido = p.sentido; S.horaMin = p.horaMin; S.data = p.data;
  if (S.sentido === 'Volta' && S.casa) S.origem = 'casa';
  else if (S.sentido === 'Ida') S.origem = 'gps';
  S.sel = null;
}

async function alternarFav(chave, parada, ligarAviso = null) {
  const i = S.favs.findIndex((f) => f.chave === chave && f.parada === parada);
  if (ligarAviso === null) {
    if (i >= 0) { S.favs.splice(i, 1); toast('Removido dos favoritos.'); } else { S.favs.push({ chave, parada, avisar: false }); toast('Salvo nos favoritos.'); }
  } else {
    if (ligarAviso && !(await permissaoAvisos())) return;
    if (i >= 0) S.favs[i].avisar = ligarAviso; else S.favs.push({ chave, parada, avisar: ligarAviso });
    toast(ligarAviso ? 'Aviso diário ligado.' : 'Aviso diário desligado.');
  }
  await pref.set('favs', S.favs);
  await reagendarFavoritos();
  renderTudo();
}

async function aoClicar(ev) {
  const b = ev.target.closest('[data-acao],[data-sentido],[data-dia],[data-origem],[data-aba],.bus');
  if (!b) return;
  if (b.dataset.aba) { irPara(b.dataset.aba); return; }
  if (b.dataset.sentido) {
    S.sentido = b.dataset.sentido; S.sel = null;
    S.origem = S.sentido === 'Volta' && S.casa ? 'casa' : 'gps';
    if (S.turno) S.horaMin = L.paraMin(S.sentido === 'Ida' ? S.turno.entrada : S.turno.saida);
    renderTudo(); return;
  }
  if (b.dataset.dia !== undefined) { S.data = L.maisDias(L.soDia(new Date()), Number(b.dataset.dia)); S.sel = null; renderTudo(); return; }
  if (b.dataset.origem) {
    S.origem = b.dataset.origem; S.sel = null;
    if (S.origem === 'gps' && S.gpsEstado !== 'ok') pegarGPS(); else renderTudo();
    return;
  }
  const a = b.dataset.acao;
  const it = b.dataset.i !== undefined && S.resultado ? S.resultado.itens[Number(b.dataset.i)] : null;
  if (!a && b.classList.contains('bus')) { const k = S.resultado.itens[Number(b.dataset.i)]; selecionar(k); irPara('mapa'); return; }
  ev.stopPropagation();
  switch (a) {
    case 'gps': pegarGPS(true); break;
    case 'ajustes': abrirAjustes(); break;
    case 'fechar': fecharAjustes(); break;
    case 'usar-turno': aplicarTurno(); renderTudo(); toast('Ônibus do seu turno.'); break;
    case 'fav': if (it) alternarFav(chaveOnibus(it.o), it.parada ? it.parada.nome : null); break;
    case 'avisar': if (it) { selecionar(it); const s = itemSelecionado(); await avisarUmaVez(s); } break;
    case 'ver-mapa': if (it) { selecionar(it); irPara('mapa'); } break;
    case 'zap': if (it) zap(mensagem(it.o, it.parada ? it.parada.nome : null)); break;
    case 'trocar': if (it) { selecionar(it); renderMapa(); } break;
    case 'ape': { const s = itemSelecionado(); if (s && s.parada) abrirLink(L.linkAPe(s.parada)); break; }
    case 'rota-google': { const s = itemSelecionado(); const u = s && L.linkRotaGoogle(s.paradas); if (u) abrirLink(u); break; }
    case 'avisar-sel': { const s = itemSelecionado(); if (s) await avisarUmaVez(s); break; }
    case 'todo-dia': { const s = itemSelecionado(); if (s) { const f = S.favs.find((x) => x.chave === chaveOnibus(s.o) && x.parada === (s.parada ? s.parada.nome : null)); await alternarFav(chaveOnibus(s.o), s.parada ? s.parada.nome : null, !(f && f.avisar)); } break; }
    case 'apagar-lem': {
      const nid = Number(b.dataset.nid); await cancelarIds([nid]);
      S.lembretes = S.lembretes.filter((l) => l.nid !== nid); await pref.set('lembretes', S.lembretes); renderLembretes(); toast('Aviso apagado.'); break;
    }
    case 'parar-fav': await alternarFav(b.dataset.chave, b.dataset.parada || null, false); break;
    case 'testar': {
      if (!(await permissaoAvisos())) break;
      await agendar([{ nid: 99999, chave: '', parada: '', quando: new Date(Date.now() + 5000).toISOString(), title: '🚌 Rotas Mr', body: 'Teste: os avisos estão funcionando.' }]);
      toast('Aviso de teste em 5 segundos.'); break;
    }
    case 'exato': try { const r = await LocalNotifications.changeExactNotificationSetting(); S.exato = r.exact_alarm; renderLembretes(); } catch { /* ok */ } break;
    case 'fav-avisar': break;
    case 'fav-mapa': { const f = S.favs[Number(b.dataset.f)]; const p = f && proximoDoFavorito(f); if (p) { S.sel = { chave: f.chave, parada: f.parada, data: p.base ? L.soDia(p.base) : S.data }; S.sentido = p.o.sentido; renderForm(); irPara('mapa'); } break; }
    case 'fav-zap': { const f = S.favs[Number(b.dataset.f)]; const o = f && acharOnibus(f.chave); if (o) zap(mensagem(o, f.parada)); break; }
    case 'rem-fav': { const f = S.favs[Number(b.dataset.f)]; if (f) await alternarFav(f.chave, f.parada); break; }
    case 'salvar-casa': await salvarCasa(); break;
    case 'salvar-turno': {
      S.turno = { entrada: $('aj-entrada').value || '07:00', saida: $('aj-saida').value || '16:48', dias: $('aj-dias').value };
      await pref.set('turno', S.turno); aplicarTurno(); fecharAjustes(); renderTudo(); toast('Turno salvo.'); break;
    }
    case 'apagar-turno': S.turno = null; await pref.set('turno', null); fecharAjustes(); renderTudo(); break;
    case 'salvar-cfg': {
      S.cfg = { aviso: Number($('aj-aviso').value), maxKm: Number($('aj-km').value), janela: Number($('aj-janela').value) };
      await pref.set('cfg', S.cfg); await reagendarFavoritos(); fecharAjustes(); renderTudo(); toast('Ajustes salvos.'); break;
    }
    case 'atualizar': await atualizarDados(true); if (!$('ajustes').hidden) abrirAjustes(); break;
    case 'zap-app': zap(`🚌 Rotas Mr: horários e pontos dos ônibus da MR até a MBRF, com aviso antes de o ônibus passar.\nBaixe aqui (Android): ${LINK_APP}`); break;
    default: break;
  }
}

function ligarEventos() {
  document.addEventListener('click', aoClicar);
  document.addEventListener('change', async (ev) => {
    const t = ev.target;
    if (t.id === 'hora' && t.value) { S.horaMin = L.paraMin(t.value); S.sel = null; renderResultado(); }
    if (t.id === 'data' && t.value) { const [y, m, d] = t.value.split('-').map(Number); S.data = new Date(y, m - 1, d); S.sel = null; renderTudo(); }
    if (t.dataset && t.dataset.acao === 'fav-avisar') { const f = S.favs[Number(t.dataset.f)]; if (f) await alternarFav(f.chave, f.parada, t.checked); }
  });
  $('ajustes').addEventListener('click', (ev) => { if (ev.target.id === 'ajustes') fecharAjustes(); });
  if (NATIVO) {
    App.addListener('backButton', () => {
      if (!$('ajustes').hidden) fecharAjustes();
      else if (S.aba !== 'inicio') irPara('inicio');
      else App.exitApp();
    });
    App.addListener('resume', () => {
      if (!S.gps || Date.now() - S.gps.quando > 5 * 60000) pegarGPS();
      renderTudo(); atualizarDados();
    });
    LocalNotifications.addListener('localNotificationActionPerformed', (a) => {
      const ex = (a.notification && a.notification.extra) || {};
      if (ex.chave && acharOnibus(ex.chave)) {
        const o = acharOnibus(ex.chave);
        S.sentido = o.sentido; S.sel = { chave: ex.chave, parada: ex.parada || null, data: L.soDia(new Date()) };
        irPara('lembretes');
      }
    });
  }
  setInterval(() => { if (S.aba === 'mapa') renderMapa(); if (S.aba === 'lembretes') renderLembretes(); }, 30000);
}

async function iniciar() {
  ligarEventos();
  if (NATIVO) {
    try { await SystemBars.setStyle({ style: SystemBarsStyle.Dark, bar: SystemBarType.StatusBar }); } catch { /* ok */ }
    try { await SystemBars.setStyle({ style: SystemBarsStyle.Light, bar: SystemBarType.NavigationBar }); } catch { /* ok */ }
    try { const info = await App.getInfo(); S.versaoApp = info.version; } catch { /* ok */ }
  }
  await carregarDados();
  if (!S.dados) { $('resultado').innerHTML = '<div class="vazio">Não consegui abrir os horários. Feche e abra o app de novo.</div>'; return; }
  S.casa = await pref.get('casa', null);
  S.turno = await pref.get('turno', null);
  S.cfg = { ...S.cfg, ...(await pref.get('cfg', {})) };
  S.favs = await pref.get('favs', []);
  S.lembretes = (await pref.get('lembretes', [])).filter((l) => new Date(l.base) > new Date());
  aplicarTurno();
  renderTudo();
  await prepararAvisos();
  pegarGPS();
  reagendarFavoritos();
  atualizarDados();
}

iniciar();
