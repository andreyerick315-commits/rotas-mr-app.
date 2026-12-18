// Rotas Mr — telas e integração com o celular (GPS, avisos, links).
import { Capacitor, CapacitorHttp, SystemBars, SystemBarsStyle, SystemBarType, registerPlugin } from '@capacitor/core';
import { Geolocation } from '@capacitor/geolocation';
import { LocalNotifications } from '@capacitor/local-notifications';
import { Preferences } from '@capacitor/preferences';
import { AppLauncher } from '@capacitor/app-launcher';
import { App } from '@capacitor/app';
import * as maplibregl from 'maplibre-gl';
import * as L from './logica.js';
import * as Sinal from './sinal.js';
import { VAPID_PUBLICA } from './push-config.js';

const SomAviso = registerPlugin('SomAviso'); // android/.../SomAvisoPlugin.java
const AvisoForte = registerPlugin('AvisoForte'); // android/.../AvisoFortePlugin.java (aviso sem som: vibrar e tela cheia)
const BG = registerPlugin('BackgroundGeolocation'); // @capacitor-community/background-geolocation (localização com a tela desligada)

const URL_DADOS = 'https://raw.githubusercontent.com/andreyerick315-commits/rotas-mr-app./main/data/rotas.json';
const LINK_APP = 'https://github.com/andreyerick315-commits/rotas-mr-app./releases/latest/download/RotasMr.apk';
const LINK_IPHONE = 'https://andreyerick315-commits.github.io/rotas-mr-app./'; // versão web (GitHub Pages)
const LINKS_TEXTO = `Android: ${LINK_APP}\niPhone (abra no Safari e toque em Compartilhar → Adicionar à Tela de Início): ${LINK_IPHONE}`;
const ESTILO_MAPA = 'https://tiles.openfreemap.org/styles/liberty';
const NATIVO = Capacitor.isNativePlatform();
const ID_FAV0 = 100000;
// Últimos erros técnicos (vão junto no "Reportar um erro").
const LOGS = [];
const anotar = (t) => { LOGS.push(`${new Date().toISOString().slice(11, 19)} ${String(t).slice(0, 220)}`); if (LOGS.length > 8) LOGS.shift(); };
window.addEventListener('error', (e) => anotar(`${e.message} @${String(e.filename || '').split('/').pop()}:${e.lineno}`));
window.addEventListener('unhandledrejection', (e) => anotar(`promessa: ${(e.reason && (e.reason.code || e.reason.message)) || e.reason}`));
const ID_SINAL0 = 90000; // avisos de sinal de chegada: 90000–99998
const PREFIXO_MINHA = '★ ';

const S = {
  dados: null, aba: 'inicio', sentido: 'Ida', data: L.soDia(new Date()), horaMin: 420,
  gps: null, gpsEstado: 'nada', origem: 'gps', casa: null, turno: null,
  cfg: { aviso: 20, maxKm: 1.5, janela: 90 }, favs: [], lembretes: [], sel: null, resultado: null,
  mapa: null, mapaPronto: false, mapaOnline: false, mapaFalhou: false, marcadores: [], exato: 'granted', versaoApp: '',
  dadosBase: null, minha: null, escolhendo: false, folgasEdit: null,
  erros: null, errosPendentes: [], reporte: null,
  fixo: null, comp: null, aoVivo: [], avisouChegando: {}, marcadorVivo: null, tour: null,
  msgs: [], chatAberto: null, lidas: {}, ultimaMsg: 0, versaoNova: null,
  paradaOnibus: {}, paradasProprias: [], escolhendoChave: null, acesso: false, admin: false, regs: {}, codigos: null, codigoNovo: null, ultimaChegada: {},
  nome: '', vou: [], sinais: [], sinalOn: false, sinalErro: false, contagem: {}, ultimoSinal: 0, vistos: new Set(), pararOuvir: null,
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
// ponto0: o 1º ponto original (Minha parada pode entrar antes dele e a chave não pode mudar).
const chaveOnibus = (o) => `${o.sentido}|${o.saida}|${o.ponto0 ?? (o.paradas[0] || 'porta')}|${o.dias}`;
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
  S.planilha = ok[0] || null;
  S.patch = await pref.get('patch', null);
  aplicarDados();
}
// dadosBase = planilha da MR + edições publicadas pelo administrador (rotas/patch no Firebase).
function aplicarDados() { S.dadosBase = S.planilha ? L.aplicarPatch(S.planilha, S.patch) : null; aplicarMinha(); }
async function buscarPatch() {
  try {
    const p = await Sinal.lerPatch();
    const v = p ? p.versao : 0, v0 = S.patch ? S.patch.versao : 0;
    if (v === v0) return;
    S.patch = p; await pref.set('patch', p); aplicarDados(); renderTudo();
    if (S.aba === 'mapa' && !S.escolhendo) renderMapa();
    if (v0 || v) toast('Rotas atualizadas pelo administrador.');
  } catch { /* sem internet: fica a última */ }
}
// S.dados = horários + Minha parada encaixada nas rotas que passam perto dela (L.comMinhaParada).
function aplicarMinha() { S.dados = S.dadosBase ? L.comMinhasParadas(S.dadosBase, [S.minha, ...S.paradasProprias], L.MAX_KM_MINHA_PARADA, chaveOnibus) : null; }
const preferida = (o) => S.paradaOnibus[chaveOnibus(o)] || null;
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
    if (novo.versao > S.planilha.versao) {
      S.planilha = novo; aplicarDados(); await pref.set('dados', novo);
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
  if (S.origem === 'minha' && S.minha) return { ...S.minha, rotulo: 'Minha parada' };
  if (S.sentido === 'Volta') {
    if (S.origem === 'casa' && S.casa) return { ...S.casa, rotulo: 'Minha casa' };
    return S.gps ? { ...S.gps, rotulo: 'onde você está' } : null;
  }
  if (S.origem === 'casa' && S.casa) return { ...S.casa, rotulo: 'Minha casa' };
  return S.gps ? { ...S.gps, rotulo: 'onde você está' } : null;
}
const perto = (lugar) => { const m = L.lugarMaisPerto(S.dadosBase, lugar); return m ? m.nome : ''; };
// Ida: Minha parada > GPS. Volta: Minha casa > Minha parada > GPS.
function origemPadrao() {
  if (S.sentido === 'Ida') return S.minha ? 'minha' : 'gps';
  return S.casa ? 'casa' : S.minha ? 'minha' : 'gps';
}
const nomeMinha = () => (S.minha ? S.minha.nome.slice(PREFIXO_MINHA.length) : '');

// ---------------------------------------------------------------- Início
function renderLugar() {
  const el = $('campo-lugar');
  const ida = S.sentido === 'Ida';
  const chips = [];
  if (ida || !S.casa) chips.push(`<button class="chip ${S.origem === 'gps' ? 'on' : ''}" data-origem="gps">${icone('alvo')}Onde estou agora</button>`);
  if (S.minha) chips.push(`<button class="chip ${S.origem === 'minha' ? 'on' : ''}" data-origem="minha">${icone('pin')}Minha parada</button>`);
  if (S.casa) chips.push(`<button class="chip ${S.origem === 'casa' ? 'on' : ''}" data-origem="casa">${icone('casa')}Minha casa</button>`);
  if (!ida && S.casa) chips.push(`<button class="chip ${S.origem === 'gps' ? 'on' : ''}" data-origem="gps">${icone('alvo')}Onde estou</button>`);
  let status = '';
  const usaGps = S.origem === 'gps' || (S.origem === 'casa' && !S.casa) || (S.origem === 'minha' && !S.minha);
  if (S.origem === 'minha' && S.minha) {
    status = `${ida ? 'Saindo da' : 'Descendo na'} Minha parada <b>${esc(nomeMinha())}</b> · <button class="link" data-acao="escolher-parada">mudar</button>`;
  } else if (usaGps) {
    status = {
      nada: 'Toque em "Onde estou agora" para usar o GPS.',
      buscando: 'Procurando sua localização…',
      ok: S.gps ? `Perto de <b>${esc(perto(S.gps))}</b> · precisão de ${Math.round(S.gps.prec || 0)} m` : '',
      negado: 'O app precisa da sua localização para achar os pontos perto de você. <button class="link" data-acao="gps">Permitir</button>',
      desligado: 'A localização do celular está desligada. Ligue e <button class="link" data-acao="gps">tente de novo</button>.',
      erro: 'Não consegui pegar sua localização. <button class="link" data-acao="gps">Tentar de novo</button>',
    }[S.gpsEstado];
  } else status = `Saindo da Minha casa, perto de <b>${esc(perto(S.casa))}</b>`;
  if (!ida && !S.casa && S.origem !== 'minha') status += '<div class="dica">Salve sua casa para o app saber onde você desce na volta. <button class="link" data-acao="casa-mapa">Marcar no mapa</button> ou, se estiver em casa, <button class="link" data-acao="salvar-casa">usar onde estou</button>.</div>';
  if (ida && !S.minha && S.origem === 'gps') status += ' <button class="link" data-acao="escolher-parada">Marcar minha parada</button>';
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
  let extra = '';
  if (t && L.escalaVencida(t)) extra = '<div class="dica">Faz 6 meses que você salvou suas folgas. A escala mudou? <button class="link" data-acao="ajustes">Conferir</button> · <button class="link" data-acao="escala-igual">Continua igual</button></div>';
  else if (t && !L.folgasDoTurno(t)) extra = '<div class="dica">Escolha seus 2 dias de folga para o app não marcar aviso neles. <button class="link" data-acao="ajustes">Escolher</button></div>';
  $('turno-chip').innerHTML = (t
    ? `<button class="chip turno" data-acao="usar-turno">${icone('relogio')}Meu turno: ${esc(t.entrada)}–${esc(t.saida)} · usar</button>`
    : '<button class="link" data-acao="ajustes">Salvar meu turno (o app já abre no ônibus certo)</button>') + extra;
}

function bannerDia() {
  const f = L.feriadoDe(S.dados, S.data);
  if (!f) return '';
  if (f.tipo === 'feriado') return `<div class="faixa feriado"><b>${esc(nomeDia(S.data))}: ${esc(f.nome)}.</b> As rotas de segunda a sexta e de segunda a sábado não rodam em feriado.</div>`;
  return `<div class="faixa facultativo"><b>${esc(f.nome)}</b> é ponto facultativo. A MR pode mudar os horários: confirme.</div>`;
}

// Explica quando o ponto sugerido não é o mais perto (ida: o ônibus passa mais tarde nele).
function dicaPonto(it, longo = false) {
  const q = it.pertoP, p = it.parada;
  if (!q || !p || it.escolhida || p.min == null || q.p.min == null) return '';
  const ida = it.o.sentido === 'Ida';
  const ganho = Math.round(ida ? p.min - q.p.min : q.p.min - p.min);
  if (ganho < 3) return ''; // diferença pequena não vale a explicação
  const m = (x) => (x < 1 ? `${Math.round(x * 100) * 10} m` : `${String(Math.round(x * 10) / 10).replace('.', ',')} km`);
  if (!longo) return `<div class="porque">💡 ${ida ? `Passa aqui ${ganho} min depois do ${esc(q.p.nome)}` : `Desce ${ganho} min antes que no ${esc(q.p.nome)}`}</div>`;
  return `<div class="porque">💡 <b>Por que este ponto?</b> ${esc(q.p.nome)} fica mais perto (${m(q.dist)}), mas ${ida
    ? `o ônibus passa lá ~${L.hhmm(q.p.min)} e ainda dá a volta. Em ${esc(p.nome)} (${m(it.dist)}) ele passa ~${L.hhmm(p.min)}: você sai de casa <b>${ganho} min depois</b>.`
    : `ele chega lá ~${L.hhmm(q.p.min)}. Em ${esc(p.nome)} (${m(it.dist)}) você desce ~${L.hhmm(p.min)}: <b>${ganho} min antes</b>.`}</div>`;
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
    <div class="rel">${esc(L.relacaoTexto(it, o.sentido))}</div>${dicaPonto(it)}${linhaVivo(o, it.parada)}${avisos}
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
  const banner = blocoInstalar() + blocoAtualizacao(true) + blocoContagem() + blocoFixo() + bannerDia();
  if (!lugar) {
    S.resultado = null;
    el.innerHTML = banner + `<div class="vazio">${S.sentido === 'Volta' && !S.casa ? 'Salve a Minha casa ou use "Onde estou agora" para ver os ônibus de volta.' : 'Assim que o GPS achar você, os ônibus aparecem aqui.'}</div>`;
    return;
  }
  // Na Minha parada: só os ônibus que passam nela (ou num ponto colado nela).
  const maxKm = S.origem === 'minha' && S.minha ? Math.min(S.cfg.maxKm, 0.35) : S.cfg.maxKm;
  const r = L.buscar({ dados: S.dados, sentido: S.sentido, lugar, data: S.data, horaMin: S.horaMin, janela: S.cfg.janela, maxKm, preferida });
  S.resultado = r;
  const ida = S.sentido === 'Ida';
  let resumo;
  if (r.modo === 'ok') resumo = `${r.total} ${r.total > 1 ? 'ônibus' : 'ônibus'} para você ${ida ? `(chegam até ${L.duracao(S.cfg.janela)} antes)` : `(saem em até ${L.duracao(S.cfg.janela)})`}${r.total > 8 ? ' · mostrando os 8 mais perto do seu horário' : ''}`;
  else if (r.modo === 'perto') resumo = 'Nenhum ônibus no seu horário. Os mais perto dele:';
  else {
    const mp = r.maisPerto;
    resumo = (S.origem === 'minha' ? `Nenhum ônibus passa na Minha parada ${nomeDia(S.data)}.` : `Nenhum ônibus passa a até ${String(S.cfg.maxKm).replace('.', ',')} km de você ${nomeDia(S.data)}.`)
      + (S.origem === 'minha' ? ' <button class="link" data-acao="escolher-parada">Mudar minha parada</button>' : '')
      + (mp && mp.p && S.origem !== 'minha' ? ` O ponto com ônibus mais perto é <b>${esc(mp.p.nome)}</b> (${esc(L.distTexto(mp.dist))}). <button class="link" data-acao="ajustes">Aumentar a distância</button>` : '');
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
    return { version: 8, sources: {}, layers: [{ id: 'fundo', type: 'background', paint: { 'background-color': '#E6ECF5' } }] };
  }
}
async function garantirMapa() {
  if (S.mapa || S.mapaFalhou) return;
  try {
    const style = await estiloMapa();
    S.mapa = new maplibregl.Map({ container: 'mapa', style, center: [-35.295, -8.115], zoom: 12.5, attributionControl: { compact: true } });
    S.mapa.on('load', () => { S.mapaPronto = true; desenharRota(); });
    S.mapa.on('moveend', () => { if (S.escolhendo) renderFolhaEscolha(); });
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
// Modo "Minha parada": todas as rotas em cinza e os pontos, para a pessoa ver por onde os ônibus passam.
function desenharTodas(mostrar) {
  const m = S.mapa;
  if (!m || !S.mapaPronto) return;
  if (!m.getSource('todas')) {
    // só os caminhos reais aprovados pelo administrador; sem linha reta ligando os pontos
    const linhas = S.dadosBase.onibus.filter((o) => !o.porta && o.caminho)
      .map((o) => L.decodificarTrilha(o.caminho).map((p) => [p.lng, p.lat])).filter((l) => l.length > 1);
    const pontos = Object.entries(S.dadosBase.pontos).map(([nome, p]) => ({ type: 'Feature', properties: { nome }, geometry: { type: 'Point', coordinates: [p.lng, p.lat] } }));
    m.addSource('todas', { type: 'geojson', data: { type: 'Feature', properties: {}, geometry: { type: 'MultiLineString', coordinates: linhas } } });
    m.addSource('todos-pontos', { type: 'geojson', data: { type: 'FeatureCollection', features: pontos } });
    m.addLayer({ id: 'todas-linha', type: 'line', source: 'todas', paint: { 'line-color': '#1FA2AE', 'line-width': 3, 'line-opacity': 0.5 }, layout: { 'line-join': 'round', 'line-cap': 'round' } });
    m.addLayer({ id: 'todos-pontos', type: 'circle', source: 'todos-pontos', paint: { 'circle-radius': 5, 'circle-color': '#fff', 'circle-stroke-color': '#020466', 'circle-stroke-width': 2.5 } });
  }
  for (const id of ['todas-linha', 'todos-pontos']) m.setLayoutProperty(id, 'visibility', mostrar ? 'visible' : 'none');
  for (const id of ['rota-borda', 'rota-linha']) if (m.getLayer(id)) m.setLayoutProperty(id, 'visibility', mostrar ? 'none' : 'visible');
}
function desenharRota() {
  const m = S.mapa;
  if (!m || !S.mapaPronto) return;
  S.marcadores.forEach((k) => k.remove()); S.marcadores = [];
  desenharTodas(S.escolhendo);
  if (S.escolhendo) return;
  const sel = itemSelecionado();
  // linha só com o caminho real (viagem de um colega aprovada pelo administrador); sem ele, só os pontos
  const coords = sel && sel.o.caminho ? L.decodificarTrilha(sel.o.caminho).map((p) => [p.lng, p.lat]) : [];
  const geo = { type: 'Feature', geometry: { type: 'LineString', coordinates: coords.length > 1 ? coords : [] }, properties: {} };
  if (m.getSource('rota')) m.getSource('rota').setData(geo);
  else {
    m.addSource('rota', { type: 'geojson', data: geo });
    m.addLayer({ id: 'rota-borda', type: 'line', source: 'rota', paint: { 'line-color': '#FFFFFF', 'line-width': 9, 'line-opacity': 0.9 }, layout: { 'line-join': 'round', 'line-cap': 'round' } });
    m.addLayer({ id: 'rota-linha', type: 'line', source: 'rota', paint: { 'line-color': '#1FA2AE', 'line-width': 5 }, layout: { 'line-join': 'round', 'line-cap': 'round' } });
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
  document.body.classList.toggle('escolhendo', S.escolhendo);
  if (S.admTraj && !S.escolhendo) { const a = analisarTrajetos(S.admTraj); if (a) { renderFolhaTrajeto(a); return; } }
  if (S.admSug && !S.escolhendo) { const a = analisarSugestao(S.admSug); if (a) { renderFolhaSugestao(a); return; } }
  if (S.escolhendo) {
    $('mapa-busca').innerHTML = `${icone('pin')}${S.escolhaModo === 'casa' ? 'Arraste até a sua casa' : S.escolhaModo === 'ponto' ? '🛠 Arraste até o lugar certo do ponto' : 'Arraste até a sua parada'}`;
    renderFolhaEscolha(); renderNotaMapa(); desenharRota();
    return;
  }
  const sel = itemSelecionado();
  const lugar = lugarAtual();
  const ida = S.sentido === 'Ida';
  const nomeLugar = (l) => (l.rotulo === 'Minha casa' ? 'Minha casa' : l.rotulo === 'Minha parada' ? nomeMinha() : perto(l));
  $('mapa-busca').innerHTML = lugar
    ? (ida ? `${icone('pin')}${esc(nomeLugar(lugar))} → MBRF · ${L.hhmm(S.horaMin)}` : `${icone('pin')}MBRF → ${esc(nomeLugar(lugar))} · ${L.hhmm(S.horaMin)}`)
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
        <button class="btn google" data-acao="rota-google">${icone('rota')}<span>Ver o caminho no Google Maps<small>rota pelas ruas, no app do Google</small></span></button>
        ${vIda && parada ? `<button class="btn claro" data-acao="ape">${icone('ape')}Ir a pé até o ponto</button>` : ''}
      </div>
      ${linhaVivo(sel.o, sel.parada)}
      ${blocoPonto(sel, lugar)}
      ${blocoSinal(sel)}
      ${blocoReal(sel)}
      ${Sinal.ATIVO ? `<button class="link" data-acao="er-onibus">⚠️ Reportar erro neste ônibus</button>` : ''}
      ${outros.length ? `<h3>Outros horários</h3>${outros.map((it) => `<button class="linha-hor" data-acao="trocar" data-i="${S.resultado.itens.indexOf(it)}"><span>${it.o.sentido === 'Ida' ? `Passa <b>~${it.parada && it.parada.min != null ? L.hhmm(it.parada.min) : it.o.saida}</b> no ${esc(it.parada ? it.parada.nome : 'seu ponto')}` : `Sai <b>${it.o.saida}</b> · desce no ${esc(it.parada ? it.parada.nome : 'porta a porta')}`}</span><small>${it.o.sentido === 'Ida' ? `chega ${it.o.chegada}` : it.o.chegada ? `fim ${it.o.chegada}` : ''}</small></button>`).join('')}` : ''}
      <p class="mini">${sel.o.caminho ? 'A linha turquesa é o caminho real do ônibus, gravado por um colega na viagem.' : 'Os círculos são os pontos da rota. A linha do caminho aparece quando um colega compartilhar a viagem e o administrador aprovar; até lá, veja o caminho no Google Maps (botão acima).'} Horário no ponto é estimado.</p>`;
  }
  renderNotaMapa();
  desenharRota();
}

// "Onde eu pego ESTE ônibus": pontos dele perto de você + marcar no mapa. Fica salvo só para esse ônibus.
function blocoPonto(sel, lugar) {
  if (!sel.parada && sel.o.porta) return '';
  const chave = chaveOnibus(sel.o);
  const ida = sel.o.sentido === 'Ida';
  const ps = sel.paradas.filter((p) => !p.brf);
  const auto = lugar ? L.escolherPonto(sel.paradas, lugar, sel.o.sentido) : null;
  const it = auto && sel.parada ? { o: sel.o, parada: sel.parada, dist: L.km(lugar, sel.parada) * L.FATOR_RUA, pertoP: auto.maisPerto.p !== sel.parada ? auto.maisPerto : null, escolhida: !!S.paradaOnibus[chave] } : null;
  const perto = lugar ? ps.filter((p) => L.km(lugar, p) * L.FATOR_RUA <= Math.max(2, S.cfg.maxKm) || (sel.parada && p.nome === sel.parada.nome)) : ps;
  const lista = (perto.length ? perto : ps).slice(0, 9);
  const chips = lista.map((p) => {
    const on = sel.parada && p.nome === sel.parada.nome;
    const sug = auto && auto.p.nome === p.nome;
    return `<button class="${on ? 'on' : ''}" data-acao="ponto-onibus" data-nome="${esc(p.nome)}">${esc(p.nome)}${sug ? ' · sugerido' : ''}${p.min != null ? ` <small>~${L.hhmm(p.min)}</small>` : ''}</button>`;
  }).join('');
  return `${it ? dicaPonto(it, true) : ''}
    <h3>Onde eu ${ida ? 'pego' : 'desço d'}${ida ? ' ' : ''}este ônibus</h3>
    <div class="ped">${chips}<button data-acao="ponto-mapa">${icone('pin')}Marcar no mapa</button></div>
    <p class="mini">${S.paradaOnibus[chave] ? `Escolhido por você, só para o ônibus das ${sel.o.saida}. <button class="link" data-acao="ponto-auto">Voltar ao sugerido</button>` : `Fica salvo só para o ônibus das ${sel.o.saida}. Os outros continuam com o ponto deles.`}</p>
    ${ida && Sinal.ATIVO ? `<button class="btn claro largo" data-acao="aguardando">🙋 Estou aguardando no ponto</button>
    <p class="mini">Manda onde você está esperando. Se o ponto do app estiver fora do lugar (até 100 m), o administrador confere e corrige para todos.</p>` : ''}`;
}
// "Estou aguardando no ponto": manda a localização como sugestão de posição do ponto mais perto (até 100 m)
async function enviarAguardando() {
  if (S.enviandoEspera) return; S.enviandoEspera = true;
  try {
    toast('Pegando sua localização…');
    await pegarGPS(true);
    const g = S.gps;
    if (S.gpsEstado !== 'ok' || !g || Date.now() - g.quando > 60000) { toast('Não consegui sua localização. Confira se o GPS está ligado.'); return; }
    if (g.prec > 40) { toast(`O GPS está impreciso agora (±${Math.round(g.prec)} m). Tente de novo em lugar aberto.`); return; }
    const pt = L.pontoParaEspera(S.dados.pontos, g, 0.1);
    if (!pt) { toast('Nenhum ponto do app a até 100 m de você. Se você espera num ponto novo, use "Reportar um erro".'); return; }
    const m = Math.round(pt.km * 1000);
    if (m <= 15) { toast(`Você está no ponto ${pt.nome} (a ${m} m). O ponto já está no lugar certo. Obrigado!`); return; }
    await Sinal.enviarEspera({ ponto: pt.nome, lat: g.lat, lng: g.lng, prec: g.prec, dist: m });
    toast(`Enviado! O administrador vai conferir o ponto ${pt.nome} (você está a ${m} m dele).`);
  } catch (e) {
    toast(e && e.code === 'permission-denied' ? 'O administrador ainda não liberou este recurso.' : 'Não consegui enviar. Confira a internet.');
  } finally { S.enviandoEspera = false; }
}
async function escolherPontoOnibus(nome) {
  const sel = itemSelecionado(); if (!sel) return;
  const chave = chaveOnibus(sel.o);
  const antigo = S.paradaOnibus[chave];
  if (nome) S.paradaOnibus[chave] = nome; else delete S.paradaOnibus[chave];
  // a parada própria deste ônibus que deixou de ser usada sai da lista
  if (antigo && antigo !== nome && S.paradasProprias.some((m) => m.nome === antigo)) {
    S.paradasProprias = S.paradasProprias.filter((m) => m.nome !== antigo);
    aplicarMinha();
  }
  await pref.set('paradaOnibus', S.paradaOnibus); await pref.set('paradasProprias', S.paradasProprias);
  renderResultado();
  const it = S.resultado && S.resultado.itens.find((x) => chaveOnibus(x.o) === chave);
  S.sel = { ...S.sel, parada: nome || (it && it.parada ? it.parada.nome : S.sel.parada) };
  renderMapa();
  toast(nome ? `Ônibus das ${sel.o.saida}: ${sel.o.sentido === 'Ida' ? 'pegar' : 'descer'} em ${nome}.` : 'Voltou para o ponto sugerido.');
}

// ---------------------------------------------------------------- Minha parada
function centroEscolha() {
  if (S.mapa && S.mapaPronto) { const c = S.mapa.getCenter(); return { lat: c.lat, lng: c.lng }; }
  return S.mpLugar || S.minha || S.gps || null;
}
// modo: 'minha' (Minha parada) · 'onibus' (parada de um ônibus) · 'casa' · 'ponto' (administrador move/cria ponto)
function abrirEscolha(chave = null, modo = null, lugar = null) {
  S.escolhendo = true;
  S.escolhendoChave = chave;
  S.escolhaModo = modo || (chave ? 'onibus' : 'minha');
  $('folha').dataset.modo = '';
  if (S.escolhaModo === 'casa' || S.escolhaModo === 'ponto') {
    S.mpLugar = lugar || S.gps || null;
    fecharAjustes(); $('admin').hidden = true;
    irPara('mapa');
    garantirMapa().then(() => {
      const ir = () => { const c = S.mpLugar; if (c) S.mapa.jumpTo({ center: [c.lng, c.lat], zoom: 16.5 }); else S.mapa.jumpTo({ center: [-35.295, -8.115], zoom: 13 }); renderMapa(); };
      if (!S.mapa) { renderMapa(); return; }
      if (S.mapaPronto) ir(); else S.mapa.once('load', ir);
    });
    return;
  }
  const propria = chave ? S.paradasProprias.find((m) => m.chave === chave) : null;
  S.mpNome = chave ? (propria ? propria.nome.slice(PREFIXO_MINHA.length) : '') : S.minha ? nomeMinha() : (S.mpNome || '');
  S.mpLugar = (chave ? propria : S.minha) || S.gps || null;
  fecharAjustes();
  irPara('mapa');
  garantirMapa().then(() => {
    const ir = () => { const c = S.mpLugar; if (c) S.mapa.jumpTo({ center: [c.lng, c.lat], zoom: 16.5 }); else S.mapa.jumpTo({ center: [-35.295, -8.115], zoom: 13 }); renderMapa(); };
    if (!S.mapa) { renderMapa(); return; }
    if (S.mapaPronto) ir(); else S.mapa.once('load', ir);
  });
}
function sairEscolha() {
  const voltarAdmin = S.escolhaModo === 'ponto';
  $('folha').dataset.modo = ''; S.escolhendo = false; S.escolhendoChave = null; S.escolhaModo = null;
  if (voltarAdmin) setTimeout(() => abrirAdmin(), 0); document.body.classList.remove('escolhendo'); soltarMapa(); renderMapa(); }
function soltarMapa() { folgaMapa = -1; if (S.mapa && S.mapaPronto) S.mapa.setPadding({ top: 0, bottom: 0, left: 0, right: 0 }); }
function renderFolhaEscolha() {
  if (!S.escolhendo) return;
  if (S.escolhaModo === 'casa') { renderFolhaCasa(); return; }
  if (S.escolhaModo === 'ponto') { renderFolhaPontoAdmin(); return; }
  if (S.escolhendoChave) { renderFolhaEscolhaOnibus(); return; }
  const f = $('folha');
  const c = centroEscolha();
  const lista = c ? L.onibusQuePassam(S.dadosBase, c) : [];
  const turno = L.onibusDoTurno(lista, S.turno);
  const doTurno = new Set([turno.ida, turno.volta].filter(Boolean).map((x) => x.o));
  let info;
  if (!c) info = '<div class="vazio">Não consegui o mapa nem sua localização. Toque em "Usar onde estou agora" quando estiver na parada.</div>';
  else if (!lista.length) info = `<div class="faixa facultativo">Nenhum ônibus passa a até ${Math.round(L.MAX_KM_MINHA_PARADA * 1000)} m daqui. Arraste o mapa para perto das linhas vermelhas.</div>`;
  else {
    const mp = lista.reduce((a, b) => (b.km < a.km ? b : a));
    const nomeP = (p) => (p.brf ? 'MBRF' : p.nome);
    info = `<p class="mini">A ${Math.round(mp.km * 1000)} m da rota · entre ${esc(nomeP(mp.a))} e ${esc(nomeP(mp.b))}</p>
      <p class="mini"><b>Ônibus que passam aqui (hora estimada):</b></p>
      ${[...lista].sort((x, y) => doTurno.has(y.o) - doTurno.has(x.o)).slice(0, 10).map((x) => {
        const ida = x.o.sentido === 'Ida', on = doTurno.has(x.o);
        return `<div class="det ${on ? 'on' : ''}"><span class="h">~${x.min != null ? L.hhmm(x.min) : '--'}</span><div>${ida ? 'Ida' : 'Volta'} das <b>${x.o.saida}</b>${ida ? ` · chega na MBRF ${x.o.chegada}` : ' · sai da MBRF'}<br><small class="mini">${L.diasTexto(x.o)}${on ? ' · <b>combina com seu turno</b>' : ''}</small></div></div>`;
      }).join('')}${lista.length > 10 ? `<p class="mini">e mais ${lista.length - 10}.</p>` : ''}`;
  }
  const nomeBotao = turno.ida || turno.volta
    ? `Salvar e usar ${[turno.ida && `a ida das ${turno.ida.o.saida}`, turno.volta && `a volta das ${turno.volta.o.saida}`].filter(Boolean).join(' e ')}`
    : 'Salvar minha parada';
  montarFolhaEscolha(f, 'minha', `<div class="alca"></div>
    <h3 style="margin-top:0">Minha parada</h3>
    <label class="mp-nome">Nome (ex.: Esquina da padaria)<input id="mp-nome" maxlength="30" value="${esc(S.mpNome || '')}" placeholder="Minha parada" enterkeyhint="done"></label>
    <button class="btn claro" data-acao="mp-aqui">${icone('alvo')}Usar onde estou agora</button>`,
  `${info}
    <div class="botoes"><button class="btn vermelho" data-acao="mp-salvar" ${lista.length ? '' : 'disabled'}>${esc(nomeBotao)}</button></div>`,
  `<div class="botoes"><button class="btn claro" data-acao="mp-cancelar">Cancelar</button>${S.minha ? '<button class="btn claro" data-acao="mp-apagar">Apagar minha parada</button>' : ''}</div>
    ${!S.turno ? '<p class="mini">Salve seu turno em Ajustes para o app escolher sozinho o ônibus certo.</p>' : ''}
    <p class="mini">A hora é estimada pela distância entre os pontos, e a rota é a linha reta entre eles (como no mapa). Confira no primeiro dia.</p>`);
}
// Monta a folha do "escolher parada". Se ela já está na tela, troca só a parte que muda (#mp-din):
// recriar o campo do nome fecharia o teclado (o mapa se mexe quando o teclado abre e redesenha a folha).
function montarFolhaEscolha(f, modo, topo, din, rodape) {
  const din0 = f.querySelector('#mp-din');
  if (f.dataset.modo === modo && din0) { din0.innerHTML = din; }
  else {
    f.dataset.modo = modo;
    f.innerHTML = `${topo}<div id="mp-din">${din}</div>${rodape}`;
  }
  ajustarMira();
}
// Minha casa pelo mapa (não só pela localização atual).
function renderFolhaCasa() {
  const c = centroEscolha();
  montarFolhaEscolha($('folha'), 'casa', `<div class="alca"></div>
    <h3 style="margin-top:0">${icone('casa')} Minha casa</h3>
    <p class="mini">Arraste o mapa até a sua casa (o pino amarelo) ou use onde você está.</p>
    <button class="btn claro" data-acao="mp-aqui">${icone('alvo')}Usar onde estou agora</button>`,
  `${c ? `<p class="mini">Perto de <b>${esc(perto(c))}</b>.</p>` : ''}
    <div class="botoes"><button class="btn vermelho" data-acao="mp-salvar" ${c ? '' : 'disabled'}>Salvar minha casa aqui</button></div>`,
  `<div class="botoes"><button class="btn claro" data-acao="mp-cancelar">Cancelar</button></div>
    <p class="mini">A casa fica só no seu celular. Serve para o app saber onde você desce na volta.</p>`);
}
async function salvarCasaNoMapa() {
  const c = centroEscolha(); if (!c) return;
  S.casa = { lat: Math.round(c.lat * 1e6) / 1e6, lng: Math.round(c.lng * 1e6) / 1e6, quando: Date.now() };
  await pref.set('casa', S.casa);
  sairEscolha();
  if (S.sentido === 'Volta') S.origem = 'casa';
  irPara('favoritos'); renderTudo();
  toast(`Minha casa salva perto de ${perto(S.casa)}.`);
}
// Parada própria de UM ônibus.
function onibusBase(chave) { return S.dadosBase.onibus.find((o) => chaveOnibus(o) === chave) || null; }
function renderFolhaEscolhaOnibus() {
  const f = $('folha');
  const o = onibusBase(S.escolhendoChave);
  const c = centroEscolha();
  const r = o && c ? L.lugarNaRota(o, S.dadosBase, c) : null;
  const ok = r && r.km <= L.MAX_KM_MINHA_PARADA;
  const nomeP = (p) => (p.brf ? 'MBRF' : p.nome);
  const info = !o ? '<div class="vazio">Ônibus não encontrado.</div>'
    : !c ? '<div class="vazio">Não consegui o mapa nem sua localização.</div>'
    : ok ? `<div class="det on"><span class="h">~${r.min != null ? L.hhmm(r.min) : '--'}</span><div>${o.sentido === 'Ida' ? 'Passa aqui' : 'Chega aqui'} · a ${Math.round(r.km * 1000)} m da rota<br><small class="mini">entre ${esc(nomeP(r.a))} e ${esc(nomeP(r.b))}</small></div></div>`
    : `<div class="faixa facultativo">O ônibus das ${o.saida} não passa a até ${Math.round(L.MAX_KM_MINHA_PARADA * 1000)} m daqui${r ? ` (está a ${Math.round(r.km * 1000)} m)` : ''}. Arraste para perto da linha vermelha.</div>`;
  montarFolhaEscolha(f, 'onibus:' + S.escolhendoChave, `<div class="alca"></div>
    <h3 style="margin-top:0">Onde eu ${o && o.sentido === 'Volta' ? 'desço do' : 'pego o'} ônibus das ${o ? o.saida : ''}</h3>
    <label class="mp-nome">Nome do lugar<input id="mp-nome" maxlength="30" value="${esc(S.mpNome || '')}" placeholder="Ex.: Esquina da padaria" enterkeyhint="done"></label>
    <button class="btn claro" data-acao="mp-aqui">${icone('alvo')}Usar onde estou agora</button>`,
  `${info}
    <div class="botoes"><button class="btn vermelho" data-acao="mp-salvar" ${ok ? '' : 'disabled'}>Salvar para este ônibus</button></div>`,
  `<div class="botoes"><button class="btn claro" data-acao="mp-cancelar">Cancelar</button></div>
    <p class="mini">Vale só para este ônibus. A hora é estimada pela distância entre os pontos.</p>`);
}
async function salvarParadaOnibus() {
  const chave = S.escolhendoChave;
  const o = onibusBase(chave);
  const c = centroEscolha();
  const r = o && c ? L.lugarNaRota(o, S.dadosBase, c) : null;
  if (!r || r.km > L.MAX_KM_MINHA_PARADA) { toast('O ônibus não passa aqui. Arraste para perto da rota.'); return; }
  const txt = (($('mp-nome') && $('mp-nome').value) || '').trim().replace(/\s+/g, ' ').slice(0, 30) || `Meu ponto das ${o.saida}`;
  let nome = PREFIXO_MINHA + txt;
  const velha = S.paradasProprias.find((m) => m.chave === chave);
  const ocupado = (n) => (S.minha && S.minha.nome === n) || S.paradasProprias.some((m) => m.nome === n && m.chave !== chave);
  for (let k = 2; ocupado(nome); k++) nome = `${PREFIXO_MINHA}${txt} (${k})`;
  S.paradasProprias = S.paradasProprias.filter((m) => m.chave !== chave)
    .concat({ nome, chave, lat: Math.round(c.lat * 1e6) / 1e6, lng: Math.round(c.lng * 1e6) / 1e6 });
  S.paradaOnibus[chave] = nome;
  aplicarMinha();
  if (velha && velha.nome !== nome) trocarNomeParada(velha.nome, nome);
  await pref.set('paradasProprias', S.paradasProprias); await pref.set('paradaOnibus', S.paradaOnibus);
  await pref.set('favs', S.favs); await pref.set('lembretes', S.lembretes);
  S.escolhendo = false; S.escolhendoChave = null; document.body.classList.remove('escolhendo'); soltarMapa();
  S.sel = { ...(S.sel || { data: S.data }), chave, parada: nome };
  await reagendarTudo();
  renderResultado(); renderMapa();
  toast(`Ônibus das ${o.saida}: ${o.sentido === 'Ida' ? 'pegar' : 'descer'} em ${txt} (~${L.hhmm(r.min)}).`);
}
// O pino fica no meio da parte do mapa que a folha não cobre; o centro do mapa acompanha (padding).
let folgaMapa = -1;
function ajustarMira() {
  const folha = $('folha').getBoundingClientRect().height;
  const caixa = $('aba-mapa').getBoundingClientRect().height;
  const topo = 70;
  $('mira').style.top = `${topo + (caixa - topo - folha) / 2}px`;
  const digitando = document.activeElement && document.activeElement.id === 'mp-nome';
  if (S.mapa && S.mapaPronto && !digitando && Math.abs(folha - folgaMapa) > 8) {
    folgaMapa = folha;
    S.mapa.setPadding({ top: topo, bottom: folha, left: 0, right: 0 });
  }
}
function trocarNomeParada(velho, novo) {
  for (const f of S.favs) if (f.parada === velho) f.parada = novo;
  for (const l of S.lembretes) if (l.parada === velho) l.parada = novo;
}
async function limparParadaOrfa(nome) {
  const passa = (chave) => { const o = acharOnibus(chave); return o && o.paradas.includes(nome); };
  S.favs = S.favs.filter((f) => f.parada !== nome || passa(f.chave));
  const fora = S.lembretes.filter((l) => l.parada === nome && !passa(l.chave));
  await cancelarIds(fora.map((l) => l.nid));
  S.lembretes = S.lembretes.filter((l) => !fora.includes(l));
}
async function salvarMinhaParada() {
  const c = centroEscolha();
  const lista = c ? L.onibusQuePassam(S.dadosBase, c) : [];
  if (!lista.length) { toast('Nenhum ônibus passa aqui. Arraste o mapa para perto da rota.'); return; }
  const txt = (($('mp-nome') && $('mp-nome').value) || '').trim().replace(/\s+/g, ' ').slice(0, 30) || 'Minha parada';
  const nome = PREFIXO_MINHA + txt;
  const velho = S.minha ? S.minha.nome : null;
  S.minha = { nome, lat: Math.round(c.lat * 1e6) / 1e6, lng: Math.round(c.lng * 1e6) / 1e6, quando: Date.now() };
  aplicarMinha();
  if (velho && velho !== nome) trocarNomeParada(velho, nome);
  await limparParadaOrfa(nome);
  const t = L.onibusDoTurno(lista, S.turno);
  const escolhidos = [t.ida, t.volta].filter(Boolean);
  for (const x of escolhidos) {
    const chave = chaveOnibus(x.o);
    if (!S.favs.some((f) => f.chave === chave && f.parada === nome)) S.favs.push({ chave, parada: nome, avisar: false });
  }
  await pref.set('minha', S.minha); await pref.set('favs', S.favs); await pref.set('lembretes', S.lembretes);
  S.escolhendo = false; document.body.classList.remove('escolhendo'); soltarMapa();
  aplicarTurno();
  await reagendarTudo();
  irPara('inicio'); renderTudo();
  if (escolhidos.length) {
    toast(`Minha parada salva. Seu ônibus: ${escolhidos.map((x) => `${x.o.sentido === 'Ida' ? 'ida' : 'volta'} das ${x.o.saida} (~${L.hhmm(x.min)} aí)`).join(' e ')}. Está nos Favoritos.`);
  } else toast(`Minha parada salva. ${lista.length} ônibus passam nela.`);
}
async function apagarMinhaParada() {
  if (!S.minha) return;
  const nome = S.minha.nome;
  S.minha = null; aplicarMinha();
  S.favs = S.favs.filter((f) => f.parada !== nome);
  const fora = S.lembretes.filter((l) => l.parada === nome);
  await cancelarIds(fora.map((l) => l.nid));
  S.lembretes = S.lembretes.filter((l) => l.parada !== nome);
  await pref.set('minha', null); await pref.set('favs', S.favs); await pref.set('lembretes', S.lembretes);
  if (S.origem === 'minha') S.origem = origemPadrao();
  S.sel = null; S.escolhendo = false; document.body.classList.remove('escolhendo'); soltarMapa();
  await reagendarFavoritos();
  irPara('inicio'); renderTudo(); toast('Minha parada apagada.');
}

// ---------------------------------------------------------------- Sinal de chegada
const hojeChave = () => L.chaveDia(new Date());
const hhmmDe = (d) => L.hhmm(d.getHours() * 60 + d.getMinutes());
// O botão aparece só enquanto o ônibus está rodando hoje (20 min antes da saída até 20 min depois do fim).
function onibusRodandoAgora(o) {
  const agora = new Date();
  const hoje = L.soDia(agora);
  const s = L.paraMin(o.saida);
  let c = o.chegada ? L.paraMin(o.chegada) : s + 120;
  if (c < s) c += 1440;
  const m = agora.getHours() * 60 + agora.getMinutes();
  if (L.rodaNoDia(o, hoje, S.dados).roda && m >= s - 20 && m <= c + 20) return true;
  const ontem = L.maisDias(hoje, -1); // viagem que passou da meia-noite
  return c > 1440 && L.rodaNoDia(o, ontem, S.dados).roda && m + 1440 <= c + 20;
}
function blocoSinal(sel) {
  if (!Sinal.ATIVO || !sel) return '';
  const chave = chaveOnibus(sel.o);
  const vou = S.vou.includes(chave);
  const cont = S.contagem[chave];
  if (cont === undefined) {
    S.contagem[chave] = null;
    Sinal.contar(chave).then((n) => { S.contagem[chave] = n; if (S.aba === 'mapa' && !S.escolhendo) renderMapa(); }).catch(() => { /* sem internet */ });
  }
  const sinais = S.sinais.filter((x) => x.chave === chave && x.dia === hojeChave()).sort((a, b) => b.quando - a.quando);
  const rodando = onibusRodandoAgora(sel.o);
  return `<h3>Sinal de chegada</h3>
    <label class="troca vou"><input type="checkbox" data-acao="vou" ${vou ? 'checked' : ''}><span><b>Vou pegar este ônibus</b><br><small>Recebo os sinais de chegada dele${typeof cont === 'number' ? ` · ${cont} ${cont === 1 ? 'colega marcou' : 'colegas marcaram'}` : ''}</small></span></label>
    ${vou ? `<button class="btn chat" data-acao="chat-abrir">💬 Chat do ônibus${typeof cont === 'number' ? ` · ${cont} ${cont === 1 ? 'pessoa' : 'pessoas'}` : ''}${naoLidas(chave) ? ` · <b>${naoLidas(chave)} nova${naoLidas(chave) > 1 ? 's' : ''}</b>` : ''}</button>` : '<p class="mini">Marque "Vou pegar" para entrar no chat deste ônibus.</p>'}
    ${rodando ? `${estouNele(chave) ? '' : '<button class="btn chegou azul2" data-acao="embarquei">🚌 Estou no ônibus</button>'}
      <button class="btn chegou" data-acao="chegou">⏱ Chegou! (estou no ponto)</button>
      <p class="mini">Toque quando o ônibus parar no seu ponto${sel.parada ? ` (${esc(sel.parada.nome)})` : ''}. Grava a hora e avisa quem marcou "Vou pegar". Só vale perto do ponto.</p>
      <button class="btn sinal" data-acao="sinalizar">📣 Sinalizar onde ele está</button>
      <p class="mini">De dentro do ônibus, em qualquer ponto do caminho. Usa sua localização só neste toque${S.nome ? '' : '; você aparece como "um colega" (seu nome fica em Ajustes)'}.</p>`
      : '<p class="mini">Os botões "Chegou!" e "Sinalizar" aparecem no horário em que este ônibus está rodando.</p>'}
    ${sinais.length ? `<div class="feed"><b>Sinais de hoje</b>${sinais.slice(0, 6).map((x) => `<div>${hhmmDe(x.quando)} · ${esc(x.ponto)} — ${esc(x.uid === S.meuUid ? 'você' : x.nome || 'um colega')}</div>`).join('')}</div>` : ''}
    ${S.sinalErro ? '<p class="mini">Não consegui falar com o servidor dos sinais agora (sem internet?).</p>' : ''}
    <p class="mini">Os sinais chegam com o Rotas Mr aberto ou em segundo plano. Com o app fechado, ainda não chegam.</p>`;
}
function ultimoSinalDe(chave) {
  return S.sinais.filter((x) => x.chave === chave && x.dia === hojeChave()).sort((a, b) => b.quando - a.quando)[0] || null;
}
let chavesOuvindo = '';
async function reouvir() {
  if (!Sinal.ATIVO) return;
  const chaves = [...new Set([...S.vou, S.sel && S.sel.chave].filter(Boolean))].slice(0, 30);
  const id = hojeChave() + '|' + chaves.join(',');
  if (id === chavesOuvindo) return;
  chavesOuvindo = id;
  if (S.pararOuvir) { S.pararOuvir(); S.pararOuvir = null; }
  try {
    S.pararOuvir = await Sinal.ouvir(chaves, hojeChave(), (lista, novos, uid) => {
      if (lista === null) { S.sinalErro = true; chavesOuvindo = ''; return; }
      S.sinalErro = false; S.sinais = lista; S.meuUid = uid;
      for (const x of novos) avisarSinal(x, uid);
      if (S.aba === 'mapa' && !S.escolhendo) renderMapa();
      if (S.aba === 'lembretes') renderLembretes();
    });
  } catch { S.sinalErro = true; chavesOuvindo = ''; }
}
async function avisarSinal(x, uid) {
  if (x.uid === uid || !S.vou.includes(x.chave) || S.vistos.has(x.id)) return;
  if (Date.now() - x.quando.getTime() > 15 * 60000) return;
  S.vistos.add(x.id);
  const o = acharOnibus(x.chave); if (!o) return;
  const fav = S.favs.find((f) => f.chave === x.chave);
  const p = fav && fav.parada ? L.paradasComHora(o, S.dados).find((q) => q.nome === fav.parada) : null;
  const meu = p && p.min != null ? ` Seu ponto (${p.nome}): previsto ~${L.hhmm(p.min)}.` : '';
  await agendar([{
    nid: ID_SINAL0 + (Math.abs([...x.id].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) | 0, 7)) % 9000),
    chave: x.chave, parada: fav ? fav.parada : null, quando: new Date(Date.now() + 1000).toISOString(),
    title: `🚌 ${o.sentido === 'Ida' ? 'Ônibus' : 'Volta'} das ${o.saida}: ${x.ponto}`,
    body: `Sinalizado às ${hhmmDe(x.quando)} por ${x.nome || 'um colega'}.${meu}`,
  }]);
}
async function sinalizar() {
  const sel = itemSelecionado(); if (!sel) return;
  if (Date.now() - S.ultimoSinal < 2 * 60000) { toast('Você acabou de sinalizar. Espere 2 minutos para mandar outro.'); return; }
  toast('Pegando sua localização…');
  const g = await pegarGPS(true);
  if (!g) { toast('Sem localização, não dá para sinalizar. Ligue o GPS.'); return; }
  if ((g.prec || 0) > 300) { toast(`GPS impreciso agora (±${Math.round(g.prec)} m). Espere um pouco e tente de novo.`); return; }
  const r = L.lugarNaRota(sel.o, S.dados, g);
  if (!r || r.km > 0.4) { toast(`Você está a ${r ? L.distTexto(r.km).split(' ·')[0] : '?'} da rota deste ônibus. O sinal só vale de dentro dele.`); return; }
  let maisPerto = null;
  for (const p of r.paradas) { const d = L.km(g, p); if (!maisPerto || d < maisPerto.d) maisPerto = { p, d }; }
  const nomeP = maisPerto.p.brf ? 'MBRF' : maisPerto.p.nome;
  const ponto = maisPerto.d <= 0.15 ? `no ${nomeP}` : `perto de ${nomeP}`;
  try {
    await Sinal.enviar({ chave: chaveOnibus(sel.o), dia: hojeChave(), ponto, lat: g.lat, lng: g.lng, nome: S.nome });
    S.ultimoSinal = Date.now();
    toast(`Sinal enviado: ônibus das ${sel.o.saida} ${ponto}.`);
    reouvir();
  } catch { toast('Não consegui enviar o sinal. Confira a internet e tente de novo.'); }
}
// "Chegou!": o ônibus parou no meu ponto. Grava a hora (para a mediana) e avisa quem vai pegar.
async function chegou() {
  const sel = itemSelecionado(); if (!sel) return;
  if (!sel.parada) { toast('Escolha primeiro em qual ponto você pega este ônibus.'); return; }
  const chave = chaveOnibus(sel.o), dia = hojeChave();
  if (S.ultimaChegada[chave] === dia) { toast('Você já marcou a chegada deste ônibus hoje.'); return; }
  toast('Pegando sua localização…');
  const g = await pegarGPS(true);
  if (!g) { toast('Sem localização, não dá para marcar. Ligue o GPS.'); return; }
  if ((g.prec || 0) > 200) { toast(`GPS impreciso agora (±${Math.round(g.prec)} m). Tente de novo em alguns segundos.`); return; }
  const d = L.km(g, sel.parada);
  if (d > 0.25) { toast(`Você está a ${L.distTexto(d).split(' ·')[0]} do ponto ${sel.parada.nome}. O "Chegou" só vale no ponto.`); return; }
  const agora = new Date();
  const nomeP = sel.parada.nome;
  try {
    await Sinal.registrarChegada({ chave, ponto: nomeP, dia, minuto: agora.getHours() * 60 + agora.getMinutes() });
    await Sinal.enviar({ chave, dia, ponto: `chegou em ${nomeP}`, lat: g.lat, lng: g.lng, nome: S.nome }).catch(() => {});
    S.ultimaChegada[chave] = dia; await pref.set('ultimaChegada', S.ultimaChegada);
    delete S.regs[chave];
    toast(`Registrado: chegou em ${nomeP} às ${hhmmDe(agora)}. Obrigado!`);
    reouvir(); renderMapa();
    await embarquei();
  } catch { toast('Não consegui registrar. Confira a internet e tente de novo.'); }
}
// Horário real (mediana dos "Chegou" dos últimos 30 dias) por ponto deste ônibus.
function blocoReal(sel) {
  if (!Sinal.ATIVO || !sel) return '';
  const chave = chaveOnibus(sel.o);
  const c = S.regs[chave];
  if (!c || Date.now() - c.quando > 10 * 60000) {
    if (!c || !c.carregando) {
      S.regs[chave] = { ...(c || {}), carregando: true, quando: c ? c.quando : 0 };
      Sinal.registros(chave, L.chaveDia(L.maisDias(new Date(), -30)))
        .then((lista) => { S.regs[chave] = { lista, quando: Date.now() }; if (S.aba === 'mapa' && !S.escolhendo) renderMapa(); })
        .catch(() => { S.regs[chave] = { lista: c && c.lista, quando: Date.now(), erro: true }; });
    }
    if (!c || !c.lista) return '<h3>Quando ele chega de verdade</h3><p class="mini">Carregando os registros dos colegas…</p>';
  }
  const lista = c.lista || [];
  const porPonto = new Map();
  for (const r of lista) { if (!porPonto.has(r.ponto)) porPonto.set(r.ponto, []); porPonto.get(r.ponto).push(r.minuto); }
  const linhas = sel.paradas.filter((p) => porPonto.has(p.nome)).map((p) => {
    const h = L.horarioReal(porPonto.get(p.nome));
    const meu = sel.parada && p.nome === sel.parada.nome;
    return `<div class="media ${meu ? 'meu' : ''}"><div><b class="n">${h.mediana != null ? L.hhmm(h.mediana) : '—'}</b><br><small>${h.mediana != null ? 'mediana' : ''}</small></div>
      <div style="flex:1">em <b>${esc(p.nome)}</b> · ${h.n} ${h.n === 1 ? 'registro' : 'registros'}<br><small class="mini">${h.mediana != null
        ? `Varia de ${L.hhmm(h.min)} a ${L.hhmm(h.max)}.${p.min != null ? ` A planilha estima ~${L.hhmm(p.min)}.` : ''}${h.fora ? ` ${h.fora} fora do padrão ignorado(s).` : ''}`
        : 'Mostra o horário a partir de 3 registros.'}</small></div></div>`;
  }).join('');
  return `<h3>Quando ele chega de verdade</h3>${linhas || '<p class="mini">Ainda sem registros. Quando o ônibus parar no seu ponto, toque em <b>Chegou!</b>: com 3 registros o app mostra o horário real.</p>'}
    <p class="mini">Últimos 30 dias, pelo "Chegou!" dos colegas.</p>`;
}
async function alternarVou(chave, ligar) {
  S.vou = ligar ? [...new Set([...S.vou, chave])] : S.vou.filter((k) => k !== chave);
  await pref.set('vou', S.vou);
  renderMapa(); // mostra na hora; a internet vem depois
  if (ligar) await permissaoAvisos();
  try {
    await Sinal.salvarVou(S.vou);
    S.contagem[chave] = await Sinal.contar(chave);
    toast(ligar ? 'Pronto: você recebe os sinais e entra no chat deste ônibus.' : 'Você saiu deste ônibus (sinais e chat).');
  } catch { toast('Sem internet: salvo no celular, envio quando voltar.'); }
  reouvir(); reouvirChat(); renderMapa();
}

// ---------------------------------------------------------------- Avisos
async function prepararAvisos() {
  if (!NATIVO) return;
  try { await LocalNotifications.createChannel({ id: 'onibus', name: 'Avisos do ônibus', description: 'Lembretes antes de o ônibus passar', importance: 5, visibility: 1, vibration: true }); } catch { /* ok */ }
  try { const ex = await LocalNotifications.checkExactNotificationSetting(); S.exato = ex.exact_alarm; } catch { /* ok */ }
}
async function permissaoAvisos() {
  if (!NATIVO) { // site: o aviso aparece dentro do app; a notificação do navegador é só um extra
    try { if (window.Notification && Notification.permission === 'default') Notification.requestPermission(); } catch { /* ok */ }
    return true;
  }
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
const canal = () => (NATIVO && S.cfg.som && S.cfg.som.canal) || 'onibus';
// Versão web (iPhone): o navegador não agenda notificação; o aviso aparece na tela se o app estiver aberto.
const timersWeb = new Map();
function agendarWeb(lista) {
  for (const n of lista) {
    const ms = new Date(n.quando) - Date.now();
    if (ms < 0 || ms > 24 * 3600000) continue;
    clearTimeout(timersWeb.get(n.nid));
    timersWeb.set(n.nid, setTimeout(() => {
      timersWeb.delete(n.nid);
      if (surdo()) { mostrarAlertaGrande({ chave: n.chave, parada: n.parada, titulo: n.title, texto: n.body }); return; }
      try { if (window.Notification && Notification.permission === 'granted') new Notification(n.title, { body: n.body, icon: 'img/icone-192.png' }); } catch { /* sem notificação */ }
      $('ajustes').innerHTML = `<div class="painel pergunta" role="alertdialog" aria-label="Aviso"><div class="emoji">🔔</div><h2>${esc(n.title)}</h2><p>${esc(n.body)}</p><button class="btn vermelho" data-acao="fechar">Ok</button></div>`;
      $('ajustes').hidden = false;
      try { navigator.vibrate && navigator.vibrate([300, 150, 300]); } catch { /* ok */ }
    }, ms));
  }
}
const surdo = () => (S.cfg.surdo && S.cfg.surdo.ativo ? S.cfg.surdo : null);
async function agendar(lista) {
  if (!lista.length) return;
  if (!NATIVO) { agendarWeb(lista); return; }
  if (surdo()) { // aviso sem som: alarme nativo com vibração forte e tela cheia (e, com o app aberto, a tela piscando)
    try {
      await AvisoForte.agendar({ avisos: lista.map((n) => ({ id: n.nid, quando: new Date(n.quando).getTime(), titulo: n.title, texto: n.body, chave: n.chave, parada: n.parada })) });
      agendarWeb(lista);
      return;
    } catch { /* se falhar, cai no aviso normal */ }
  }
  try {
    await LocalNotifications.schedule({
      notifications: lista.map((n) => ({
        id: n.nid, title: n.title, body: n.body, channelId: canal(), smallIcon: 'ic_stat_onibus', iconColor: '#1FA2AE',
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
  toast(NATIVO ? `Aviso marcado: ${quandoTexto(quando)}.` : `Aviso marcado: ${quandoTexto(quando)}. No iPhone ele só aparece com o Rotas Mr aberto na tela.`);
  if (S.exato === 'denied') toast('Para o aviso sair na hora certa, permita "Alarmes e lembretes" para o Rotas Mr.');
  renderLembretes();
}
async function cancelarIds(ids) {
  if (!ids.length) return;
  try { await LocalNotifications.cancel({ notifications: ids.map((id) => ({ id })) }); } catch { /* ok */ }
  if (NATIVO) try { await AvisoForte.cancelar({ ids }); } catch { /* ok */ }
  for (const id of ids) { clearTimeout(timersWeb.get(id)); timersWeb.delete(id); }
}
async function reagendarFavoritos() {
  if (!S.dados) return;
  try {
    const pend = await LocalNotifications.getPending();
    await cancelarIds(pend.notifications.map((n) => n.id).filter((id) => id >= ID_FAV0));
  } catch { /* ok */ }
  if (NATIVO) try { await AvisoForte.cancelar({ desde: ID_FAV0 }); } catch { /* ok */ }
  for (const id of [...timersWeb.keys()]) if (id >= ID_FAV0) { clearTimeout(timersWeb.get(id)); timersWeb.delete(id); }
  const lista = []; let nid = ID_FAV0;
  const agora = new Date();
  for (const f of S.favs.filter((x) => x.avisar)) {
    const o = acharOnibus(f.chave); if (!o) continue;
    const parada = L.paradasComHora(o, S.dados).find((p) => p.nome === f.parada) || null;
    for (const base of L.proximasVezes(o, f.parada, S.dados, agora, 30, S.turno)) {
      const quando = new Date(base.getTime() - S.cfg.aviso * 60000);
      if (quando <= agora) continue;
      lista.push({ nid: nid++, chave: f.chave, parada: f.parada, quando: quando.toISOString(), ...textoAviso(o, parada, S.cfg.aviso) });
      if (lista.length >= 400) break;
    }
  }
  await agendar(lista);
}
// Depois de trocar o som (canal novo) ou mudar folgas: marca de novo todos os avisos.
async function reagendarTudo() {
  await reagendarFavoritos();
  const agora = new Date();
  const futuros = S.lembretes.filter((l) => new Date(l.quando) > agora);
  await cancelarIds(futuros.map((l) => l.nid));
  await agendar(futuros);
}
function proximoDoFavorito(f) {
  const o = acharOnibus(f.chave); if (!o) return null;
  const v = L.proximasVezes(o, f.parada, S.dados, new Date(), 14, S.turno);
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
    const us = ultimoSinalDe(chaveOnibus(o));
    const marca = (p) => (us && us.ponto.endsWith(p.brf ? 'MBRF' : p.nome) ? ` <b class="sinalizado">✓ ${hhmmDe(us.quando)}</b>` : '');
    linha = `${us ? `<div class="feed">Último sinal: <b>${esc(us.ponto)}</b> às ${hhmmDe(us.quando)} (${esc(us.uid === S.meuUid ? 'você' : us.nome || 'um colega')})</div>` : ''}<div class="k linha-tempo">${paradas.map((p) => `<div class="st ${parada && p.nome === parada.nome ? 'me' : ''} ${p.brf ? 'brf' : ''}"><span class="h">${p.min != null ? L.hhmm(p.min) : '—'}</span><i></i><span>${esc(p.nome)}${marca(p)}</span></div>`).join('')}</div>`;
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
  el.innerHTML = `<div class="hero"><div class="hero-in"><img src="img/marca.png" class="logo" alt="">${hero}</div></div>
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
  const turno = S.turno ? `Entrada ${esc(S.turno.entrada)} · saída ${esc(S.turno.saida)} · ${esc(L.folgasTexto(S.turno))}` : 'Ainda não salvo';
  const minha = S.minha ? `<b>${esc(nomeMinha())}</b> · ${S.dados.onibus.filter((o) => o.paradas.includes(S.minha.nome)).length} ônibus passam nela` : 'Ainda não marcada';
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
      <div class="lin"><span>${icone('casa')}</span><div><b>Minha casa</b><small>${casa}</small></div><div class="dois"><button class="link" data-acao="casa-mapa">No mapa</button><button class="link" data-acao="salvar-casa">${S.casa ? 'Aqui agora' : 'Onde estou'}</button></div></div>
      <div class="lin"><span>${icone('pin')}</span><div><b>Minha parada</b><small>${minha}</small></div><button class="link" data-acao="escolher-parada">${S.minha ? 'Mudar' : 'Marcar'}</button></div>
      <div class="lin"><span>${icone('relogio')}</span><div><b>Meu turno</b><small>${turno}</small></div><button class="link" data-acao="ajustes">Editar</button></div>
    </div>
    <h2 class="sec">Ônibus salvos</h2>
    ${lista || '<div class="vazio">Toque em <b>Salvar</b> num ônibus do Início para ele aparecer aqui.</div>'}`;
}

// ---------------------------------------------------------------- Ônibus fixo no topo + "Estou no ônibus" + ao vivo
// Minutos do dia relativos à saída do ônibus (viagem que passa da meia-noite continua crescendo).
function relSaida(o, m) { const s0 = L.paraMin(o.saida); return m < s0 - 180 ? m + 1440 : m; }
function agoraRel(o) { const a = new Date(); return relSaida(o, a.getHours() * 60 + a.getMinutes()); }
function fimDaViagem(o) {
  const ps = L.paradasComHora(o, S.dados);
  const ult = ps.filter((p) => p.min != null).map((p) => relSaida(o, p.min));
  return Math.max(o.chegada ? relSaida(o, L.paraMin(o.chegada)) : 0, ...ult);
}
function minNoPonto(o, nomeParada) {
  const p = nomeParada ? L.paradasComHora(o, S.dados).find((q) => q.nome === nomeParada) : null;
  return relSaida(o, p && p.min != null ? Math.round(p.min) : L.paraMin(o.saida));
}
const estouNele = (chave) => !!(S.fixo && S.fixo.chave === chave && S.fixo.embarcado && S.fixo.dia === hojeChave());
// O ônibus que a pessoa abriu hoje fica guardado para não sumir da lista depois que passa.
async function fixar(embarcado = false) {
  if (!S.sel || L.chaveDia(S.sel.data) !== hojeChave()) return;
  const mesmo = S.fixo && S.fixo.chave === S.sel.chave && S.fixo.dia === hojeChave();
  S.fixo = { chave: S.sel.chave, parada: S.sel.parada, dia: hojeChave(), embarcado: embarcado || (mesmo && S.fixo.embarcado) };
  await pref.set('fixo', S.fixo);
}
async function soltarFixo() {
  if (S.comp) await pararCompartilhar(null);
  S.fixo = null; await pref.set('fixo', null);
}
function blocoFixo() {
  const f = S.fixo;
  if (!f || f.dia !== hojeChave()) return '';
  const o = acharOnibus(f.chave); if (!o) return '';
  const agora = agoraRel(o), fim = fimDaViagem(o), noPonto = minNoPonto(o, f.parada);
  if (agora > fim + 60) { soltarFixo(); return ''; }
  const ida = o.sentido === 'Ida';
  if (f.embarcado) {
    const pertoDe = S.gps ? perto(S.gps) : '';
    const comp = S.comp && S.comp.chave === f.chave;
    return `<div class="fixo azul">
      <small>🔵 VOCÊ ESTÁ NESTE ÔNIBUS</small>
      <div class="h"><span class="bola"></span>${ida ? 'Ida' : 'Volta'} das ${o.saida}</div>
      <div class="sub">${pertoDe ? `Perto de <b>${esc(pertoDe)}</b> · ` : ''}${ida ? `chega na MBRF ~${o.chegada}` : `fim da rota ~${L.hhmm(fim % 1440)}`}</div>
      ${Sinal.ATIVO ? (comp
        ? `<div class="ao claro">📡 Compartilhando sua localização com os colegas. <button class="link claro" data-acao="comp-parar">Parar</button></div>`
        : `<div class="ao claro">📡 Sua localização não está sendo compartilhada. <button class="link claro" data-acao="comp-pedir">Compartilhar</button></div>`) : ''}
      <div class="bt"><button data-acao="fixo-mapa">Ver no mapa</button><button data-acao="fixo-sair">Não estou mais nele</button></div>
    </div>`;
  }
  if (agora < noPonto) return '';
  const ha = agora - noPonto;
  return `<div class="fixo cinza">
    <small>${ida ? 'JÁ PASSOU NO SEU PONTO' : 'JÁ SAIU'}</small>
    <div class="h">${L.hhmm(noPonto % 1440)}${f.parada ? ` · ${esc(f.parada)}` : ''}</div>
    <div class="sub">${ida ? 'Ida' : 'Volta'} das ${o.saida} · ${ida ? 'passou no seu ponto' : 'passou'} ${ha < 1 ? 'agora' : `há ${L.duracao(ha)}`}</div>
    <div class="bt"><button class="p" data-acao="embarquei" data-o="fixo">🚌 Estou no ônibus</button><button data-acao="fixo-perdi">${ida ? 'Perdi' : 'Não peguei'}</button></div>
  </div>`;
}
// origem 'fixo': o cartão do topo; 'sel': o ônibus aberto no mapa.
async function embarquei(origem = 'sel') {
  if (origem === 'fixo' && S.fixo) {
    S.fixo = { ...S.fixo, embarcado: true }; await pref.set('fixo', S.fixo);
    S.sel = { chave: S.fixo.chave, parada: S.fixo.parada, data: L.soDia(new Date()) };
  } else {
    if (!S.sel) return;
    if (L.chaveDia(S.sel.data) !== hojeChave()) { toast('Esse ônibus é de outro dia.'); return; }
    await fixar(true);
  }
  renderResultado(); if (S.aba === 'mapa') renderMapa();
  if (Sinal.ATIVO && !(S.comp && S.comp.chave === S.fixo.chave)) pedirCompartilhar();
  else toast('Marcado: você está neste ônibus.');
}
function pedirCompartilhar() {
  const o = S.fixo && acharOnibus(S.fixo.chave); if (!o) return;
  const ida = o.sentido === 'Ida';
  $('ajustes').innerHTML = `<div class="painel pergunta" role="dialog" aria-label="Compartilhar localização">
    <div class="emoji">📡</div>
    <h2>Ajudar quem está esperando?</h2>
    <p>Você está no <b>ônibus das ${o.saida}</b>. Posso compartilhar sua localização <b>até o fim da rota</b> para os colegas verem onde o ônibus está.</p>
    <ul>
      <li>Para sozinho quando o ônibus chega ${ida ? 'na <b>MBRF</b>' : 'no <b>fim da rota</b>'} (ou em 2 horas), ou quando você tocar em Parar.</li>
      <li>Continua com a tela desligada: aparece um aviso fixo no celular enquanto compartilha.</li>
      <li>Os colegas veem só o 🚌 no mapa, sem o seu nome.</li>
      <li>O caminho da viagem (a partir de onde você embarcou, sem nome) ajuda a corrigir a rota do ônibus no app.</li>
    </ul>
    <button class="btn azul" data-acao="comp-sim">Compartilhar até o fim da rota</button>
    <button class="btn claro" data-acao="comp-nao">Agora não</button>
  </div>`;
  $('ajustes').hidden = false;
}
// Quem compartilha: posição pela localização em segundo plano (Android) e envio pelo HTTP nativo.
async function iniciarCompartilhar(silencioso = false) {
  const chave = S.fixo && S.fixo.chave;
  const o = chave && acharOnibus(chave); if (!o) return;
  if (S.comp) await pararCompartilhar(null);
  const ida = o.sentido === 'Ida';
  S.comp = { chave, desde: (silencioso && S.compSalvo && S.compSalvo.desde) || Date.now(), ult: 0, ultPos: null, fora: 0, wid: null };
  await pref.set('comp', { chave, desde: S.comp.desde });
  try {
    if (NATIVO) {
      await permissaoAvisos(); // Android 13+: o aviso fixo precisa de permissão de notificação
      S.comp.wid = await BG.addWatcher({
        backgroundTitle: `Rotas Mr · ônibus das ${o.saida}`,
        backgroundMessage: `Mostrando aos colegas onde o ônibus está ${ida ? 'até a MBRF' : 'até o fim da rota'}. Abra o app para parar.`,
        requestPermissions: true, stale: false, distanceFilter: 25,
      }, (loc, err) => aoPosicao(loc, err));
    } else if (navigator.geolocation) {
      S.comp.wid = navigator.geolocation.watchPosition((p) => aoPosicao({ latitude: p.coords.latitude, longitude: p.coords.longitude, accuracy: p.coords.accuracy }),
        (e) => aoPosicao(null, e), { enableHighAccuracy: true, maximumAge: 10000 });
    }
    if (!silencioso) toast('Compartilhando. Obrigado por ajudar os colegas!');
  } catch (e) {
    S.comp = null; await pref.set('comp', null);
    toast('Não consegui usar a localização. Confira a permissão do app.');
  }
  renderResultado(); if (S.aba === 'mapa') renderMapa();
}
async function aoPosicao(loc, err) {
  const c = S.comp; if (!c) return;
  if (err) {
    if (err.code === 'NOT_AUTHORIZED' || err.code === 1) { toast('Sem permissão de localização: parei de compartilhar.'); await pararCompartilhar(null); }
    return;
  }
  if (!loc) return;
  const g = { lat: loc.latitude, lng: loc.longitude, prec: loc.accuracy || 0, quando: Date.now() };
  S.gps = g;
  if (g.prec <= 50) { (c.trilha = c.trilha || []).push({ lat: g.lat, lng: g.lng, t: g.quando }); if (c.trilha.length > 4000) c.trilha.shift(); }
  const o = acharOnibus(c.chave); if (!o) { await pararCompartilhar(null); return; }
  const ida = o.sentido === 'Ida';
  const r = L.lugarNaRota(o, S.dados, g);
  if (Date.now() - c.desde > 2 * 3600000) { await pararCompartilhar('Parei de compartilhar: passaram 2 horas.'); return; }
  if (agoraRel(o) > fimDaViagem(o) + 45) { await pararCompartilhar('Parei de compartilhar: a viagem já terminou.'); return; }
  if (ida && L.km(g, S.dados.brf) <= 0.3) { await pararCompartilhar('Chegou na MBRF: parei de compartilhar. Obrigado!', true); return; }
  if (!ida && r && r.i === r.paradas.length - 2 && r.t > 0.9 && r.km < 0.3) { await pararCompartilhar('Fim da rota: parei de compartilhar. Obrigado!', true); return; }
  if (r && r.km > 1.0) { c.fora++; if (c.fora >= 4) { await pararCompartilhar('Você saiu da rota do ônibus: parei de compartilhar.'); return; } } else c.fora = 0;
  if (g.prec > 150) return;
  const moveu = c.ultPos ? L.km(c.ultPos, g) : 99;
  if (Date.now() - c.ult < 40000 && moveu < 0.25) return;
  c.ult = Date.now(); c.ultPos = g;
  let mp = null;
  for (const p of (r ? r.paradas : [])) { const d = L.km(g, p); if (!mp || d < mp.d) mp = { p, d }; }
  const nomeP = mp ? (mp.p.brf ? 'MBRF' : mp.p.nome) : '';
  const ponto = !mp ? 'na rota' : mp.d <= 0.15 ? `no ${nomeP}` : `perto de ${nomeP}`;
  try { await Sinal.enviarAoVivo({ chave: c.chave, dia: hojeChave(), ponto, lat: g.lat, lng: g.lng, prec: g.prec }); }
  catch (e) { anotar(`aoVivo: ${(e && e.code) || e}`); }
  if (S.aba === 'inicio') renderResultado();
}
async function pararCompartilhar(msg, fimDaRota = false) {
  const c = S.comp; S.comp = null;
  await pref.set('comp', null);
  if (c) mandarTrajeto(c);
  if (c && c.wid != null) {
    try { if (NATIVO) await BG.removeWatcher({ id: c.wid }); else navigator.geolocation.clearWatch(c.wid); } catch { /* já parado */ }
  }
  Sinal.pararAoVivo().catch(() => {});
  if (fimDaRota) { S.fixo = null; await pref.set('fixo', null); }
  if (msg) toast(msg);
  renderResultado(); if (S.aba === 'mapa' && !S.escolhendo) renderMapa();
}
// Trajeto da viagem (sem nome) para o administrador corrigir a rota. Só viagens de 5 min ou mais.
async function mandarTrajeto(c) {
  const t = c.trilha || [];
  if (t.length < 20 || t[t.length - 1].t - t[0].t < 5 * 60000) return;
  const simp = L.simplificar(t);
  const par = L.paradasNaTrilha(t).map((p) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)},${p.seg}`).join(';');
  const item = { chave: c.chave, dia: hojeChave(), trilha: L.codificarTrilha(simp), paradas: par, inicio: t[0].t };
  try { await Sinal.enviarTrajeto(item); }
  catch { const f = await pref.get('trajetosPendentes', []); f.push(item); await pref.set('trajetosPendentes', f.slice(-5)); }
}
async function enviarTrajetosPendentes() {
  const f = await pref.get('trajetosPendentes', []); if (!f.length) return;
  const resto = [];
  for (const x of f) { try { await Sinal.enviarTrajeto(x); } catch { resto.push(x); } }
  await pref.set('trajetosPendentes', resto);
}
// Quem espera: posição ao vivo mais recente (até 6 min) de cada ônibus.
function vivoDe(chave) {
  const lim = Date.now() - 6 * 60000;
  return S.aoVivo.filter((v) => v.chave === chave && v.uid !== S.meuUid && v.quando.getTime() >= lim)
    .sort((a, b) => b.quando - a.quando)[0] || null;
}
function linhaVivo(o, parada) {
  if (!Sinal.ATIVO) return '';
  const v = vivoDe(chaveOnibus(o)); if (!v) return '';
  const ha = Math.max(0, Math.round((Date.now() - v.quando.getTime()) / 60000));
  let falta = '';
  if (parada && parada.min != null) {
    const r = L.lugarNaRota(o, S.dados, v);
    if (r && r.min != null) {
      const f = Math.round(relSaida(o, parada.min) - relSaida(o, r.min));
      falta = f > 0 ? ` Seu ponto: ~${f} min.` : ' Já passou do seu ponto.';
    }
  }
  return `<div class="ao">📡 <span><b>Ao vivo:</b> o ônibus está ${esc(v.ponto)} (${ha < 1 ? 'agora' : `há ${ha} min`}).${falta}</span></div>`;
}
async function avisarChegando() {
  for (const chave of S.vou) {
    const v = vivoDe(chave); if (!v) continue;
    const marca = `${hojeChave()}|${chave}`;
    if (S.avisouChegando[marca]) continue;
    const o = acharOnibus(chave); const fav = S.favs.find((f) => f.chave === chave);
    const p = o && fav && fav.parada ? L.paradasComHora(o, S.dados).find((q) => q.nome === fav.parada) : null;
    if (!p || p.min == null) continue;
    const r = L.lugarNaRota(o, S.dados, v); if (!r || r.min == null) continue;
    const f = Math.round(relSaida(o, p.min) - relSaida(o, r.min));
    if (f > 0 && f <= 6) {
      S.avisouChegando[marca] = true;
      await agendar([{ nid: ID_SINAL0 + 8999, chave, parada: fav.parada, quando: new Date(Date.now() + 1000).toISOString(),
        title: `🚌 Ônibus das ${o.saida} chegando`, body: `Está ${v.ponto}. Seu ponto (${fav.parada}): ~${f} min.` }]);
    }
  }
}
let vivoOuvindo = '';
let pararVivo = null;
async function reouvirVivo() {
  if (!Sinal.ATIVO || !S.acesso) return;
  const chaves = [...new Set([...S.vou, S.sel && S.sel.chave, S.fixo && S.fixo.chave].filter(Boolean))].slice(0, 30);
  const id = hojeChave() + '|' + chaves.join(',');
  if (id === vivoOuvindo) return;
  vivoOuvindo = id;
  if (pararVivo) { pararVivo(); pararVivo = null; }
  try {
    pararVivo = await Sinal.ouvirAoVivo(chaves, hojeChave(), (lista) => {
      if (lista === null) { vivoOuvindo = ''; return; }
      S.aoVivo = lista;
      avisarChegando();
      if (S.aba === 'mapa' && !S.escolhendo) { renderMapa(); desenharVivo(); }
      if (S.aba === 'inicio') renderResultado();
    });
  } catch { vivoOuvindo = ''; }
}
function desenharVivo() {
  const m = S.mapa; if (!m || !S.mapaPronto) return;
  const sel = S.escolhendo ? null : itemSelecionado();
  const v = sel ? vivoDe(chaveOnibus(sel.o)) : null;
  if (!v) { if (S.marcadorVivo) { S.marcadorVivo.remove(); S.marcadorVivo = null; } return; }
  const ha = Math.max(0, Math.round((Date.now() - v.quando.getTime()) / 60000));
  if (!S.marcadorVivo) {
    const d = document.createElement('div'); d.className = 'mk-vivo';
    S.marcadorVivo = new maplibregl.Marker({ element: d }).setLngLat([v.lng, v.lat]).addTo(m);
  }
  S.marcadorVivo.setLngLat([v.lng, v.lat]);
  S.marcadorVivo.getElement().innerHTML = `<i>🚌</i><span>ao vivo · ${ha < 1 ? 'agora' : `há ${ha} min`}</span>`;
}

// ---------------------------------------------------------------- Chat do ônibus
const fimDoChat = (o) => { const f = fimDaViagem(o); const d = L.soDia(new Date()); return new Date(d.getTime() + (f + 15) * 60000); };
const msgsDe = (chave) => S.msgs.filter((m) => m.chave === chave && m.dia === hojeChave() && (!m.fim || m.fim > new Date()));
const naoLidas = (chave) => msgsDe(chave).filter((m) => m.uid !== S.meuUid && m.quando.getTime() > (S.lidas[chave] || 0)).length;
let chatOuvindo = '';
let pararChat = null;
async function reouvirChat() {
  if (!Sinal.ATIVO || !S.acesso) return;
  const chaves = S.vou.slice(0, 30);
  const id = hojeChave() + '|' + chaves.join(',');
  if (id === chatOuvindo) return;
  chatOuvindo = id;
  if (pararChat) { pararChat(); pararChat = null; }
  if (!chaves.length) { S.msgs = []; return; }
  try {
    pararChat = await Sinal.ouvirChat(chaves, hojeChave(), (lista, novas) => {
      if (lista === null) { chatOuvindo = ''; return; }
      S.msgs = lista;
      for (const m of novas) avisarMensagem(m);
      if (S.chatAberto) renderChat(); else if (S.aba === 'mapa' && !S.escolhendo) renderMapa();
    });
  } catch { chatOuvindo = ''; }
}
async function avisarMensagem(m) {
  if (m.uid === S.meuUid || (S.chatAberto === m.chave) || Date.now() - S.ultimaMsg < 20000) return;
  S.ultimaMsg = Date.now();
  const o = acharOnibus(m.chave); if (!o) return;
  await agendar([{ nid: ID_SINAL0 + 8998, chave: m.chave, parada: null, quando: new Date(Date.now() + 1000).toISOString(),
    title: `💬 ${o.sentido} das ${o.saida}`, body: `${m.nome || 'Um colega'}: ${m.texto}`.slice(0, 120) }]);
}
function abrirChat(chave) {
  S.chatAberto = chave;
  $('chat').hidden = false;
  renderChat(true);
}
function fecharChat() { if (S.chatAberto) { S.lidas[S.chatAberto] = Date.now(); pref.set('lidas', S.lidas); } S.chatAberto = null; $('chat').hidden = true; $('chat').innerHTML = ''; if (S.aba === 'mapa') renderMapa(); }
function renderChat(primeira = false) {
  const chave = S.chatAberto; if (!chave) return;
  const o = acharOnibus(chave); if (!o) { fecharChat(); return; }
  const el = $('chat');
  const fim = fimDoChat(o);
  const acabou = new Date() > fim;
  // avisos do app (sinais, chegou, ao vivo) entram na conversa, sem gravar nada a mais
  const autos = S.sinais.filter((x) => x.chave === chave && x.dia === hojeChave())
    .map((x) => ({ auto: true, quando: x.quando, texto: x.ponto.startsWith('chegou') ? `⏱ ${x.ponto}` : `📡 o ônibus está ${x.ponto}` }));
  const v = vivoDe(chave);
  if (v) autos.push({ auto: true, quando: v.quando, texto: `📡 ao vivo: o ônibus está ${v.ponto}` });
  const todas = [...msgsDe(chave), ...autos].sort((a, b) => a.quando - b.quando);
  const linhas = todas.map((m) => {
    if (m.auto) return `<div class="msg-auto">${esc(hhmmDe(m.quando))} · ${esc(m.texto)}</div>`;
    const minha = m.uid === S.meuUid;
    return `<div class="msg ${minha ? 'minha' : ''}" data-acao="msg-menu" data-id="${m.id}">
      <b>${esc(minha ? 'Você' : m.nome || 'Um colega')}</b><div>${esc(m.texto)}</div><small>${hhmmDe(m.quando)}</small></div>`;
  }).join('');
  const texto0 = $('chat-texto') ? $('chat-texto').value : '';
  const foco = document.activeElement && document.activeElement.id === 'chat-texto';
  el.innerHTML = `<div class="chat-tela" role="dialog" aria-label="Chat do ônibus">
    <div class="chat-topo"><button class="ic-btn branco" data-acao="chat-fechar" aria-label="Voltar">←</button>
      <div><b>💬 ${o.sentido} das ${o.saida}</b><small>${typeof S.contagem[chave] === 'number' ? `${S.contagem[chave]} pessoas · ` : ''}o chat apaga quando o ônibus chega ${o.sentido === 'Ida' ? 'na MBRF' : 'no fim da rota'} (~${L.hhmm(fimDaViagem(o) % 1440)})</small></div></div>
    <div class="chat-lista" id="chat-lista">${linhas || '<div class="msg-auto">Ninguém escreveu ainda hoje. Dê bom dia! 👋</div>'}
      <div class="msg-auto">Seja respeitoso. Toque numa mensagem para denunciar. O administrador pode apagar mensagens.</div></div>
    ${acabou ? '<div class="chat-fim">O ônibus já chegou: o chat de hoje foi encerrado.</div>'
      : `<div class="chat-campo"><input id="chat-texto" maxlength="300" placeholder="Escreva uma mensagem…" enterkeyhint="send" autocomplete="off">
        <button class="chat-enviar" data-acao="chat-enviar" aria-label="Enviar">➤</button></div>`}
  </div>`;
  if ($('chat-texto')) { $('chat-texto').value = texto0; if (foco) $('chat-texto').focus(); }
  const lista = $('chat-lista'); lista.scrollTop = lista.scrollHeight;
  S.lidas[chave] = Date.now(); pref.set('lidas', S.lidas);
  if (primeira && S.contagem[chave] === undefined) Sinal.contar(chave).then((n) => { S.contagem[chave] = n; if (S.chatAberto === chave) renderChat(); }).catch(() => {});
}
let ultimoEnvio = 0;
async function enviarChat() {
  const chave = S.chatAberto; const o = chave && acharOnibus(chave); if (!o) return;
  const t = ($('chat-texto').value || '').trim().replace(/\s+/g, ' ');
  if (!t) return;
  if (Date.now() - ultimoEnvio < 10000) { toast('Espere uns segundos entre uma mensagem e outra.'); return; }
  ultimoEnvio = Date.now();
  $('chat-texto').value = '';
  try { await Sinal.enviarMensagem({ chave, dia: hojeChave(), texto: t, nome: S.nome, fim: fimDoChat(o) }); }
  catch (e) {
    if (e && e.code === 'permission-denied') {
      if ($('chat-texto')) $('chat-texto').value = t; ultimoEnvio = 0;
      toast('Você não pode escrever neste chat (marque "Vou pegar" ou fale com o administrador).');
    } else toast('Sem internet agora: a mensagem vai sozinha quando a conexão voltar.'); // o Firestore guarda e reenvia
  }
}
function menuMensagem(id) {
  const m = S.msgs.find((x) => x.id === id); if (!m) return;
  const minha = m.uid === S.meuUid;
  $('ajustes').innerHTML = `<div class="painel pergunta" role="dialog" aria-label="Mensagem">
    <h2>Mensagem</h2><p>"${esc(m.texto)}" — ${esc(minha ? 'você' : m.nome || 'um colega')}</p>
    ${minha || S.admin ? `<button class="btn claro" data-acao="msg-apagar" data-id="${id}">🗑 Apagar mensagem</button>` : ''}
    ${!minha ? `<button class="btn claro" data-acao="msg-denunciar" data-id="${id}">🚩 Denunciar</button>` : ''}
    ${S.admin && !minha ? `<button class="btn claro" data-acao="msg-bloquear" data-id="${id}">⛔ Bloquear esta pessoa no chat</button>` : ''}
    <button class="btn claro" data-acao="fechar">Voltar</button></div>`;
  $('ajustes').hidden = false;
}
async function acaoMensagem(acao, id) {
  const m = S.msgs.find((x) => x.id === id); fecharAjustes(); if (!m) return;
  try {
    if (acao === 'msg-apagar') { await Sinal.apagarMensagem(id); toast('Mensagem apagada.'); }
    if (acao === 'msg-denunciar') {
      const o = acharOnibus(m.chave);
      await Sinal.reportarErro({ id: Array.from(crypto.getRandomValues(new Uint8Array(12)), (x) => x.toString(36).padStart(2, '0')).join('').slice(0, 20), tentativas: 0,
        tipo: 'Denúncia no chat', texto: `"${m.texto}" — escrita por ${m.nome || 'um colega'} (id ${m.uid}) às ${hhmmDe(m.quando)}. Mensagem ${m.id}.`,
        onibus: m.chave, ponto: '', versao: S.versaoApp || 'web', aparelho: navigator.userAgent, logs: '', nome: S.nome || '' });
      toast(`Denúncia enviada ao administrador${o ? ` (ônibus das ${o.saida})` : ''}.`);
    }
    if (acao === 'msg-bloquear') { await Sinal.bloquearNoChat(m.uid); await Sinal.apagarMensagem(id); toast('Pessoa bloqueada no chat e mensagem apagada.'); }
  } catch { toast('Não consegui fazer isso agora. Confira a internet.'); }
}

// ---------------------------------------------------------------- Editar rotas (administrador)
// Rascunho = patch em edição. Nada muda para os outros até "Publicar".
const vazioPatch = () => ({ pontos: {}, onibus: {} });
function rascunho() { if (!S.rasc) S.rasc = JSON.parse(JSON.stringify(S.patch ? { pontos: S.patch.pontos || {}, onibus: S.patch.onibus || {} } : vazioPatch())); return S.rasc; }
const dadosRasc = () => L.aplicarPatch(S.planilha, rascunho());
const mudancas = () => { const a = JSON.stringify(rascunho()); const b = JSON.stringify(S.patch ? { pontos: S.patch.pontos || {}, onibus: S.patch.onibus || {} } : vazioPatch()); return a === b ? 0 : Object.keys(rascunho().pontos).length + Object.keys(rascunho().onibus).length; };
function abrirAdmin(aba) {
  if (!S.admin) return;
  fecharAjustes();
  S.admAba = aba || S.admAba || 'onibus';
  $('admin').hidden = false;
  renderAdmin();
}
function fecharAdmin() { $('admin').hidden = true; $('admin').innerHTML = ''; S.admEdit = null; }
function renderAdmin() {
  const el = $('admin'); const d = dadosRasc(); const q = (S.admBusca || '').toLowerCase();
  const n = mudancas();
  let corpo = '';
  if (S.admEdit) corpo = formOnibus(d);
  else if (S.admAba === 'onibus') {
    const lista = d.onibus.filter((o) => !q || `${o.sentido} ${o.saida} ${o.paradas.join(' ')} ${o.dias}`.toLowerCase().includes(q))
      .sort((a, b) => (a.sentido < b.sentido ? -1 : a.sentido > b.sentido ? 1 : a.saida < b.saida ? -1 : 1));
    corpo = `<input class="adm-busca" id="adm-busca" placeholder="🔍 Procurar ônibus ou ponto…" value="${esc(S.admBusca || '')}">
      <button class="btn vermelho largo" data-acao="adm-novo">＋ Novo ônibus</button>
      ${lista.map((o) => `<button class="adm-it" data-acao="adm-onibus" data-id="${esc(o.id)}"><div><b>${o.sentido} ${o.saida}</b>${o.chegada ? ` · chega ${o.chegada}` : ''}<small>${o.porta ? 'porta a porta' : esc(o.paradas.slice(0, 3).join(' → '))}${o.paradas.length > 3 ? ' → …' : ''} · ${o.paradas.length} pontos · ${esc(o.dias)}</small></div>${rascunho().onibus[o.id] ? '<span class="tag">editado</span>' : '›'}</button>`).join('')}`;
  } else if (S.admAba === 'pontos') {
    const lista = Object.entries(d.pontos).filter(([nm]) => !q || nm.toLowerCase().includes(q)).sort((a, b) => a[0].localeCompare(b[0]));
    corpo = `<input class="adm-busca" id="adm-busca" placeholder="🔍 Procurar ponto…" value="${esc(S.admBusca || '')}">
      <button class="btn vermelho largo" data-acao="adm-ponto-novo">＋ Novo ponto (no mapa)</button>
      ${lista.map(([nm, p]) => { const usam = d.onibus.filter((o) => o.paradas.includes(nm)).length;
        return `<button class="adm-it" data-acao="adm-ponto" data-nome="${esc(nm)}"><div><b>${esc(nm)}</b><small>${esc(p.cidade || '')} · ${usam} ônibus</small></div>${nm in rascunho().pontos ? '<span class="tag">editado</span>' : '›'}</button>`; }).join('')}`;
  } else if (S.admAba === 'sugestoes') corpo = blocoSugestoesAdm();
  else corpo = blocoTrajetosAdm();
  el.innerHTML = `<div class="adm" role="dialog" aria-label="Editar rotas">
    <div class="adm-topo"><button class="ic-btn branco" data-acao="adm-fechar" aria-label="Fechar">←</button><div><b>🛠 Editar rotas</b><small>Só você vê · vale para todos ao publicar</small></div></div>
    ${S.admEdit ? '' : `<div class="adm-abas">${[['onibus', `Ônibus (${d.onibus.length})`], ['pontos', `Pontos (${Object.keys(d.pontos).length})`], ['trajetos', 'Trajetos'], ['sugestoes', 'Esperas']].map(([k, t]) => `<button class="${S.admAba === k ? 'on' : ''}" data-acao="adm-aba" data-a="${k}">${t}</button>`).join('')}</div>`}
    <div class="adm-corpo" id="adm-corpo">${corpo}</div>
    ${S.admEdit ? '' : `<div class="adm-rodape">
      <button class="btn verde largo" data-acao="adm-publicar" ${n ? '' : 'disabled'}>⬆️ Publicar ${n ? `alterações` : '(nada mudou)'}</button>
      <div class="dois"><button class="link" data-acao="adm-descartar" ${n ? '' : 'disabled'}>Descartar rascunho</button><button class="link" data-acao="adm-desfazer">Desfazer última publicação</button></div></div>`}
  </div>`;
}
function formOnibus(d) {
  const e = S.admEdit;
  const dias = [...new Set(S.planilha.onibus.map((o) => o.dias))];
  const nomes = Object.keys(d.pontos).sort((a, b) => a.localeCompare(b));
  return `<h3 style="margin-top:0">${e.novo ? 'Novo ônibus' : `${e.sentido} ${e.saida}`}</h3>
    <div class="grade"><label>Sentido<select id="ae-sentido">${['Ida', 'Volta'].map((x) => `<option ${e.sentido === x ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
      <label>Dias<select id="ae-dias">${dias.map((x) => `<option ${e.dias === x ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></label></div>
    <div class="grade"><label>Saída<input id="ae-saida" type="time" value="${esc(e.saida || '')}"></label>
      <label>${e.sentido === 'Ida' ? 'Chega na MBRF' : 'Chega no fim'}<input id="ae-chegada" type="time" value="${esc(e.chegada || '')}"></label></div>
    <label>Região<input id="ae-regiao" value="${esc(e.regiao || '')}"></label>
    ${!e.novo ? '<p class="mini">⚠️ Mudar saída, dias ou o 1º ponto faz quem salvou este ônibus nos favoritos perder o favorito.</p>' : ''}
    <b>Pontos, na ordem</b>
    ${e.paradas.map((nm, i) => `<div class="adm-pt"><span>${i + 1}. ${esc(nm)}</span>
      <button data-acao="ae-subir" data-i="${i}" ${i ? '' : 'disabled'} aria-label="Subir">↑</button><button data-acao="ae-descer" data-i="${i}" ${i < e.paradas.length - 1 ? '' : 'disabled'} aria-label="Descer">↓</button><button data-acao="ae-tirar" data-i="${i}" aria-label="Tirar">✕</button></div>`).join('') || '<p class="mini">Nenhum ponto ainda.</p>'}
    <div class="grade"><select id="ae-add"><option value="">＋ Adicionar ponto…</option>${nomes.map((nm) => `<option>${esc(nm)}</option>`).join('')}</select>
      <button class="btn claro" data-acao="ae-add">Adicionar</button></div>
    <p class="mini">Ponto que não existe? Crie em <b>Pontos → Novo ponto</b> e volte aqui.</p>
    ${e.caminho ? `<p class="mini">✅ Usa o caminho real dos colegas${e.tempos ? ' e os horários reais' : ''}. <button class="link" data-acao="ae-sem-caminho">Tirar o caminho (fica só com os pontos)</button></p>` : ''}
    <div class="botoes"><button class="btn vermelho" data-acao="ae-salvar">Guardar no rascunho</button><button class="btn claro" data-acao="ae-voltar">Voltar</button></div>
    ${!e.novo ? '<button class="link perigo" data-acao="ae-apagar">Apagar este ônibus</button>' : ''}`;
}
function lerFormOnibus() {
  const e = S.admEdit; if (!e) return;
  e.sentido = $('ae-sentido').value; e.dias = $('ae-dias').value; e.saida = $('ae-saida').value; e.chegada = $('ae-chegada').value || null; e.regiao = $('ae-regiao').value.trim();
}
function salvarFormOnibus() {
  lerFormOnibus(); const e = S.admEdit;
  if (!/^\d\d:\d\d$/.test(e.saida || '')) { toast('Coloque a hora de saída.'); return; }
  if (e.sentido === 'Ida' && !e.chegada) { toast('Na ida, coloque a hora de chegada na MBRF.'); return; }
  if (!e.paradas.length) { toast('Coloque pelo menos um ponto.'); return; }
  const { novo, ...o } = e;
  rascunho().onibus[o.id] = { ...o, porta: !!o.porta, nota: o.nota || '' };
  S.admEdit = null; renderAdmin(); toast('Guardado no rascunho. Toque em Publicar para valer para todos.');
}
// Ponto: mover (arrastar o mapa) ou criar
function renderFolhaPontoAdmin() {
  const c = centroEscolha(); const pe = S.admPonto || {};
  const antes = pe.nome && dadosRasc().pontos[pe.nome];
  montarFolhaEscolha($('folha'), 'ponto:' + (pe.nome || 'novo'), `<div class="alca"></div>
    <h3 style="margin-top:0">🛠 ${pe.nome ? `Ponto: ${esc(pe.nome)}` : 'Novo ponto'}</h3>
    <label class="mp-nome">Nome<input id="mp-nome" maxlength="60" value="${esc(pe.novoNome ?? pe.nome ?? '')}" placeholder="Ex.: Delícia do Trigo" enterkeyhint="done"></label>
    <button class="btn claro" data-acao="mp-aqui">${icone('alvo')}Usar onde estou</button>`,
  `${c ? `<p class="mini">Lat ${c.lat.toFixed(5)} · Lng ${c.lng.toFixed(5)}${antes ? ` · movido ${Math.round(L.km(antes, c) * 1000)} m` : ''}</p>` : ''}
    ${pe.nome ? `<p class="mini">Usado por <b>${dadosRasc().onibus.filter((o) => o.paradas.includes(pe.nome)).length} ônibus</b>.</p>` : ''}
    <div class="botoes"><button class="btn vermelho" data-acao="mp-salvar" ${c ? '' : 'disabled'}>Guardar ponto</button></div>`,
  `<div class="botoes"><button class="btn claro" data-acao="mp-cancelar">Cancelar</button>${pe.nome ? '<button class="btn claro" data-acao="adm-ponto-apagar">Apagar ponto</button>' : ''}</div>`);
}
function salvarPontoAdmin() {
  const c = centroEscolha(); if (!c) return;
  const pe = S.admPonto || {}; const r = rascunho(); const d = dadosRasc();
  const nome = (($('mp-nome') && $('mp-nome').value) || '').trim().replace(/\s+/g, ' ').slice(0, 60);
  if (!nome) { toast('Dê um nome ao ponto.'); return; }
  if (nome !== pe.nome && d.pontos[nome]) { toast('Já existe um ponto com esse nome.'); return; }
  const base = (pe.nome && d.pontos[pe.nome]) || {};
  const cidade = base.cidade || (L.lugarMaisPerto(d, c) ? d.pontos[L.lugarMaisPerto(d, c).nome].cidade : '');
  r.pontos[nome] = { lat: Math.round(c.lat * 1e6) / 1e6, lng: Math.round(c.lng * 1e6) / 1e6, cidade };
  if (pe.nome && pe.nome !== nome) { // renomear: o nome velho sai e todo ônibus que usava passa a usar o novo
    r.pontos[pe.nome] = null;
    for (const o of d.onibus) if (o.paradas.includes(pe.nome)) r.onibus[o.id] = { ...o, paradas: o.paradas.map((x) => (x === pe.nome ? nome : x)) };
  }
  S.admPonto = null; S.admAba = 'pontos';
  sairEscolha();
  toast(`Ponto "${nome}" guardado no rascunho.`);
}
function apagarPontoAdmin() {
  const pe = S.admPonto || {}; const d = dadosRasc();
  const usam = d.onibus.filter((o) => o.paradas.includes(pe.nome));
  if (usam.length) { toast(`Não dá: ${usam.length} ônibus usam este ponto (ex.: ${usam[0].sentido} ${usam[0].saida}). Tire o ponto deles antes.`); return; }
  rascunho().pontos[pe.nome] = null; S.admPonto = null; S.admAba = 'pontos'; sairEscolha(); toast('Ponto apagado no rascunho.');
}
async function publicarRotas() {
  try {
    toast('Publicando…');
    const v = await Sinal.publicarPatch(rascunho());
    S.patch = { ...rascunho(), versao: v }; await pref.set('patch', S.patch); S.rasc = null;
    aplicarDados(); renderTudo(); renderAdmin(); toast(`Publicado (versão ${v}). Os colegas recebem ao abrir o app.`);
  } catch (e) { toast(e && e.code === 'permission-denied' ? 'Só o administrador pode publicar (confira as regras do Firebase).' : 'Não consegui publicar. Confira a internet.'); }
}
// Trajetos recebidos
function blocoTrajetosAdm() {
  if (!S.trajs) {
    S.trajs = 'carregando';
    Sinal.listarTrajetos().then(async (l) => {
      S.trajsVistos = await pref.get('trajsVistos', 0); // marca "novo" no que chegou depois da última visita
      await pref.set('trajsVistos', Date.now());
      S.trajs = l; if (!$('admin').hidden) renderAdmin();
    }).catch(() => { S.trajs = 'erro'; if (!$('admin').hidden) renderAdmin(); });
  }
  if (S.trajs === 'carregando') return '<p class="mini">Carregando trajetos…</p>';
  if (S.trajs === 'erro') return '<p class="mini">Não consegui carregar. <button class="link" data-acao="adm-trajs-recarregar">Tentar de novo</button></p>';
  const grupos = new Map();
  for (const t of S.trajs) { if (!grupos.has(t.chave)) grupos.set(t.chave, []); grupos.get(t.chave).push(t); }
  if (!grupos.size) return '<p class="mini">Nenhum trajeto ainda. Eles chegam quando alguém toca em "Estou no ônibus" e compartilha a localização até o fim da viagem.</p>';
  return `<p class="mini">Viagens de colegas que tocaram em <b>Estou no ônibus</b> e compartilharam a localização de onde embarcaram até o fim (sem nomes). Toque para ver o caminho e os pontos no mapa e aprovar.</p>
    ${[...grupos].map(([chave, l]) => { const o = acharOnibus(chave);
      const novos = l.filter((t) => t.quando && t.quando.getTime() > (S.trajsVistos || 0)).length;
      const tag = novos ? `<span class="tag">${novos} ${novos === 1 ? 'novo' : 'novos'}</span>` : l.length >= 3 ? '<span class="tag verde">pronto</span>' : '›';
      return `<button class="adm-it" data-acao="adm-traj" data-chave="${esc(chave)}"><div><b>${o ? `${o.sentido} ${o.saida}` : esc(chave)}</b><small>${l.length} ${l.length === 1 ? 'viagem' : 'viagens'} · última ${esc(l[0].dia.split('-').reverse().slice(0, 2).join('/'))}${o && o.caminho ? ' · já tem caminho aprovado' : ''}</small></div>${tag}</button>`; }).join('')}`;
}
function analisarTrajetos(chave) {
  const o = acharOnibus(chave); if (!o || !Array.isArray(S.trajs)) return null;
  const l = S.trajs.filter((t) => t.chave === chave);
  const trilhas = l.map((t) => L.decodificarTrilha(t.trilha, t.inicio));
  const rep = L.trilhaRepresentativa(trilhas);
  const boas = trilhas.filter((t) => rep && L.distanciaMedia(t, rep.melhor) <= 0.1);
  // horário real: mediana, entre as viagens que concordam, dos minutos depois da saída em cada ponto
  const porPonto = {};
  boas.forEach((t, k) => {
    const dia = (l[trilhas.indexOf(t)] || l[k]).dia.split('-').map(Number);
    const saidaMs = new Date(dia[0], dia[1] - 1, dia[2], 0, 0).getTime() + L.paraMin(o.saida) * 60000;
    for (const [nm, m] of Object.entries(L.temposNaTrilha(o, S.dadosBase, t, saidaMs))) (porPonto[nm] = porPonto[nm] || []).push(m);
  });
  const tempos = {};
  for (const [nm, v] of Object.entries(porPonto)) { const h = L.horarioReal(v, 1); if (h.mediana != null && h.mediana >= 0 && h.mediana < 300) tempos[nm] = h.mediana; }
  const paradas = l.flatMap((t) => String(t.paradas || '').split(';').filter(Boolean).map((x) => { const [a, b2, c] = x.split(',').map(Number); return { lat: a, lng: b2, seg: c }; }));
  const ps = L.paradasComHora(o, S.dadosBase);
  const fora = paradas.filter((p) => ps.every((q) => L.km(p, q) > 0.1));
  return { o, l, trilhas, rep, tempos, fora, ps };
}
function abrirTrajeto(chave) {
  const a = analisarTrajetos(chave); if (!a) return;
  S.admTraj = chave; $('admin').hidden = true;
  S.sel = { chave, parada: null, data: L.soDia(new Date()) };
  irPara('mapa');
  garantirMapa().then(() => { const f = () => { desenharTrajetos(a); renderFolhaTrajeto(a); }; if (S.mapaPronto) f(); else S.mapa.once('load', f); });
}
function desenharTrajetos(a) {
  const m = S.mapa; if (!m) return;
  const fc = (ls) => ({ type: 'FeatureCollection', features: ls.map((t) => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: t.map((p) => [p.lng, p.lat]) } })) });
  const set = (id, data, paint) => { if (m.getSource(id)) m.getSource(id).setData(data); else { m.addSource(id, { type: 'geojson', data }); m.addLayer({ id, type: 'line', source: id, paint, layout: { 'line-join': 'round', 'line-cap': 'round' } }); } };
  set('trajs', fc(a.trilhas), { 'line-color': '#1E88E5', 'line-width': 3, 'line-opacity': 0.35 });
  set('traj-rep', fc(a.rep ? [a.rep.melhor] : []), { 'line-color': '#1E88E5', 'line-width': 6 });
  S.marcadores.forEach((k) => k.remove()); S.marcadores = [];
  const marca = (cls, txt, titulo, p) => { const d = document.createElement('div'); d.className = cls; d.textContent = txt; d.title = titulo; S.marcadores.push(new maplibregl.Marker({ element: d }).setLngLat([p.lng, p.lat]).addTo(m)); };
  a.ps.forEach((p, i) => marca('pt-num' + (p.brf ? ' brf' : ''), p.brf ? 'MBRF' : String(i + 1), p.nome, p));
  a.trilhas.forEach((t) => { if (t.length) marca('pt-emb', '🚏', 'embarcou aqui', t[0]); });
  for (const p of a.fora) marca('pt-par', `${p.seg}s`, `parou ${p.seg} s`, p);
  const b = new maplibregl.LngLatBounds(); a.trilhas.flat().concat(a.ps).forEach((p) => b.extend([p.lng, p.lat]));
  if (!b.isEmpty()) m.fitBounds(b, { padding: { top: 90, bottom: 380, left: 30, right: 30 }, duration: 0 });
}
function limparTrajetosMapa() { const m = S.mapa; if (!m) return; for (const id of ['trajs', 'traj-rep']) if (m.getSource(id)) m.getSource(id).setData({ type: 'FeatureCollection', features: [] }); }
function renderFolhaTrajeto(a) {
  const nomeT = (n) => (n === 'MBRF' ? 'MBRF' : n);
  const linhas = a.ps.filter((p) => a.tempos[p.brf ? 'MBRF' : p.nome] != null).slice(0, 8).map((p) => { const n = p.brf ? 'MBRF' : p.nome;
    return `${esc(nomeT(n))} <b>${L.hhmm(L.paraMin(a.o.saida) + a.tempos[n])}</b> <small>(planilha ~${L.hhmm(p.min)})</small>`; }).join(' · ');
  $('mapa-busca').innerHTML = `🛠 Trajetos · ${a.o.sentido} ${a.o.saida}`;
  $('folha').innerHTML = `<div class="alca"></div><h3 style="margin-top:0">Trajeto real · ${a.o.sentido} ${a.o.saida}</h3>
    <p class="mini"><b style="color:#1E88E5">━ azul forte</b>: a viagem que mais concorda com as outras · azul claro: todas · <b>1, 2, 3…</b>: pontos do ônibus · 🚏 onde o colega embarcou</p>
    <div class="det on"><span class="h">${a.rep ? a.rep.concordam : 0}/${a.l.length}</span><div>viagens concordam (até 100 m)<br><small class="mini">${a.rep && a.rep.concordam >= 3 ? 'Dá para confiar.' : 'Recomendo esperar 3 viagens que concordem.'}</small></div></div>
    <div class="det"><span class="h">⏱</span><div>${linhas || 'Sem horários reais (as viagens passaram longe dos pontos).'}</div></div>
    <div class="det"><span class="h">📍${a.fora.length}</span><div>paradas fora da lista (números no mapa = segundos parado)<br><small class="mini">Sinal vermelho também conta. Se for parada de verdade, crie o ponto em Pontos.</small></div></div>
    <div class="botoes"><button class="btn vermelho" data-acao="traj-usar" ${a.rep ? '' : 'disabled'}>✅ Aprovar e publicar este caminho</button></div>
    <p class="mini">${a.o.caminho ? 'Este ônibus já tem um caminho aprovado: se a viagem começou no meio, o começo do caminho antigo é mantido.' : 'Depois de aprovar, o mapa de todos passa a mostrar este caminho (ao abrir o app).'}</p>
    <div class="botoes"><button class="btn claro" data-acao="traj-voltar">Voltar</button><button class="btn claro" data-acao="traj-apagar">Apagar estes trajetos</button></div>`;
}
const rascunhoSemEdicoes = () => JSON.stringify(rascunho()) === JSON.stringify(S.patch ? { pontos: S.patch.pontos || {}, onibus: S.patch.onibus || {} } : vazioPatch());
async function usarTrajeto() {
  const a = analisarTrajetos(S.admTraj); if (!a || !a.rep) return;
  const limpoAntes = rascunhoSemEdicoes();
  const o = S.planilha.onibus.find((x) => x.id === a.o.id) ? dadosRasc().onibus.find((x) => x.id === a.o.id) : a.o;
  const antigo = o.caminho ? L.decodificarTrilha(o.caminho) : null;
  const caminho = L.codificarTrilha(L.simplificar(L.juntarCaminhos(antigo, a.rep.melhor), 0.02));
  const { editado, ponto0, ...limpo } = o;
  rascunho().onibus[o.id] = { ...limpo, caminho, tempos: Object.keys(a.tempos).length ? { ...(o.tempos || {}), ...a.tempos } : o.tempos };
  voltarDoTrajeto();
  if (limpoAntes) await publicarRotas();
  else toast('Caminho guardado no rascunho junto com outras edições suas. Confira e toque em Publicar.');
}
function voltarDoTrajeto() { limparTrajetosMapa(); S.admTraj = null; S.admAba = 'trajetos'; abrirAdmin('trajetos'); }
async function apagarTrajetosDe(chave) {
  const l = Array.isArray(S.trajs) ? S.trajs.filter((t) => t.chave === chave) : [];
  try { await Promise.all(l.map((t) => Sinal.apagarTrajeto(t.id))); S.trajs = null; voltarDoTrajeto(); toast(`${l.length} trajeto(s) apagado(s).`); }
  catch { toast('Não consegui apagar. Confira a internet.'); }
}

// "Estou aguardando no ponto": sugestões recebidas (administrador)
function blocoSugestoesAdm() {
  if (!S.esperas) {
    S.esperas = 'carregando';
    Sinal.listarEsperas().then((l) => { S.esperas = l; if (!$('admin').hidden) renderAdmin(); }).catch(() => { S.esperas = 'erro'; if (!$('admin').hidden) renderAdmin(); });
  }
  if (S.esperas === 'carregando') return '<p class="mini">Carregando…</p>';
  if (S.esperas === 'erro') return '<p class="mini">Não consegui carregar. Confira a internet e se as regras novas do Firebase foram publicadas. <button class="link" data-acao="adm-sugs-recarregar">Tentar de novo</button></p>';
  const grupos = new Map();
  for (const e of S.esperas) { if (!grupos.has(e.ponto)) grupos.set(e.ponto, []); grupos.get(e.ponto).push(e); }
  if (!grupos.size) return '<p class="mini">Nenhuma ainda. Chegam quando alguém toca em <b>🙋 Estou aguardando no ponto</b> a até 100 m de um ponto.</p>';
  const d = dadosRasc();
  return `<p class="mini">Onde os colegas disseram que esperam o ônibus (sem nomes). Toque para ver no mapa e, se fizer sentido, mover o ponto.</p>
    ${[...grupos].map(([nome, l]) => { const atual = d.pontos[nome]; const sug = L.posicaoSugerida(l);
      const m = atual && sug ? Math.round(L.km(atual, sug) * 1000) : null;
      return `<button class="adm-it" data-acao="adm-sug" data-ponto="${esc(nome)}"><div><b>${esc(nome)}</b><small>${l.length} ${l.length === 1 ? 'pessoa' : 'pessoas'}${m != null ? ` · sugere mover ${m} m` : ' · ponto não existe mais'}</small></div>${l.length >= 2 ? '<span class="tag verde">confere</span>' : '›'}</button>`; }).join('')}`;
}
function analisarSugestao(nome) {
  if (!Array.isArray(S.esperas)) return null;
  const l = S.esperas.filter((e) => e.ponto === nome); const atual = dadosRasc().pontos[nome];
  if (!l.length || !atual) return null;
  const sug = L.posicaoSugerida(l);
  return { nome, l, atual, sug, m: Math.round(L.km(atual, sug) * 1000) };
}
function abrirSugestao(nome) {
  const a = analisarSugestao(nome); if (!a) { toast('Este ponto não existe mais no app.'); return; }
  S.admSug = nome; $('admin').hidden = true; S.sel = null;
  irPara('mapa');
  garantirMapa().then(() => { const f = () => { desenharSugestao(a); renderFolhaSugestao(a); }; if (S.mapaPronto) f(); else S.mapa.once('load', f); });
}
function desenharSugestao(a) {
  const m = S.mapa; if (!m) return;
  S.marcadores.forEach((k) => k.remove()); S.marcadores = [];
  const marca = (cls, txt, titulo, p) => { const d = document.createElement('div'); d.className = cls; d.textContent = txt; d.title = titulo; S.marcadores.push(new maplibregl.Marker({ element: d }).setLngLat([p.lng, p.lat]).addTo(m)); };
  a.l.forEach((e) => marca('pt-emb', '🙋', `±${e.prec} m`, e));
  marca('pt-num', 'hoje', 'onde o ponto está no app', a.atual);
  marca('pt-num novo', 'novo', 'posição sugerida', a.sug);
  const b = new maplibregl.LngLatBounds(); [a.atual, a.sug, ...a.l].forEach((p) => b.extend([p.lng, p.lat]));
  m.fitBounds(b, { padding: { top: 110, bottom: 380, left: 40, right: 40 }, maxZoom: 18, duration: 0 });
}
function renderFolhaSugestao(a) {
  $('mapa-busca').innerHTML = `🛠 Esperas · ${esc(a.nome)}`;
  $('folha').innerHTML = `<div class="alca"></div><h3 style="margin-top:0">Ponto ${esc(a.nome)}</h3>
    <p class="mini"><b>hoje</b>: onde o ponto está no app · <b>novo</b>: posição sugerida (mediana) · 🙋 cada pessoa que esperou ali</p>
    <div class="det on"><span class="h">${a.m} m</span><div>distância entre o ponto de hoje e o sugerido<br><small class="mini">${a.l.length} ${a.l.length === 1 ? 'pessoa mandou' : 'pessoas mandaram'}${a.l.length < 2 ? ' · com uma só, confira bem antes de mover' : ''}</small></div></div>
    <div class="botoes"><button class="btn vermelho" data-acao="sug-usar">✅ Mover o ponto para cá e publicar</button></div>
    <p class="mini">Muda o ponto para todos os ônibus que passam nele.</p>
    <div class="botoes"><button class="btn claro" data-acao="sug-voltar">Voltar</button><button class="btn claro" data-acao="sug-apagar">Recusar e apagar</button></div>`;
}
function voltarDaSugestao() { S.admSug = null; S.admAba = 'sugestoes'; abrirAdmin('sugestoes'); }
async function usarSugestao() {
  const a = analisarSugestao(S.admSug); if (!a) return;
  const limpoAntes = rascunhoSemEdicoes();
  rascunho().pontos[a.nome] = { ...a.atual, lat: Math.round(a.sug.lat * 1e6) / 1e6, lng: Math.round(a.sug.lng * 1e6) / 1e6 };
  try { await Promise.all(a.l.map((e) => Sinal.apagarEspera(e.id))); S.esperas = S.esperas.filter((e) => e.ponto !== a.nome); } catch { /* fica na lista; dá para apagar depois */ }
  voltarDaSugestao();
  if (limpoAntes) await publicarRotas();
  else toast('Ponto movido no rascunho junto com outras edições suas. Confira e toque em Publicar.');
}
async function apagarSugestoesDe(nome) {
  const l = Array.isArray(S.esperas) ? S.esperas.filter((e) => e.ponto === nome) : [];
  try { await Promise.all(l.map((e) => Sinal.apagarEspera(e.id))); S.esperas = null; voltarDaSugestao(); toast(`${l.length} sugestão(ões) apagada(s).`); }
  catch { toast('Não consegui apagar. Confira a internet.'); }
}

// ---------------------------------------------------------------- Versão web: instalar no iPhone
const ehIphone = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const instalado = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
function blocoInstalar() {
  if (NATIVO || instalado() || S.instalarFechado) return '';
  if (ehIphone()) return `<div class="atualiza"><span>📲</span><div><b>Instale no iPhone</b><br>Toque em <b>Compartilhar</b> (o quadrado com a seta ⬆️) e depois em <b>Adicionar à Tela de Início</b>.</div><button class="link" data-acao="instalar-fechar" aria-label="Fechar">✕</button></div>`;
  if (/Android/.test(navigator.userAgent)) return `<div class="atualiza"><span>🤖</span><div><b>No Android, use o app</b><br>Tem aviso com som e localização com a tela desligada.</div><button class="btn vermelho" data-acao="baixar-app">Baixar</button></div>`;
  return '';
}

// ---------------------------------------------------------------- Procurar atualização (GitHub Releases)
const API_RELEASE = 'https://api.github.com/repos/andreyerick315-commits/rotas-mr-app./releases/latest';
const numVersao = (v) => String(v || '').replace(/^v/, '').split('.').map((x) => parseInt(x, 10) || 0);
function maisNova(a, b) { const x = numVersao(a), y = numVersao(b); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; }
async function procurarAtualizacao(manual = false) {
  if (!NATIVO && !manual) return;
  try {
    const r = await CapacitorHttp.get({ url: API_RELEASE, headers: { Accept: 'application/vnd.github+json' } });
    const j = typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
    if (r.status !== 200 || !j.tag_name) throw new Error('sem versão');
    const nova = j.tag_name.replace(/^v/, '');
    S.versaoNova = S.versaoApp && maisNova(nova, S.versaoApp) ? nova : null;
    await pref.set('ultimaChecagem', Date.now());
    if (manual) toast(S.versaoNova ? `Versão ${nova} disponível!` : `Você já está na versão mais nova (${S.versaoApp || nova}).`);
  } catch { if (manual) toast('Não consegui procurar agora. Confira a internet.'); }
  renderResultado(); if (ajustesAbertos()) abrirAjustes();
  if (S.versaoNova && !manual) avisarVersaoNova(S.versaoNova);
}

// ---------------------------------------------------------------- Notificação com o app fechado (push)
// Android: Firebase Cloud Messaging. Só liga se o app foi montado com o google-services.json (sem ele o app fecharia).
// iPhone (web): Web Push, só no app adicionado à Tela de Início e com a chave pública em push-config.js.
// Quem manda o aviso de versão nova é o GitHub, ao publicar (scripts/enviar-push.mjs).
const PUSH_ANDROID = typeof __PUSH_ANDROID__ !== 'undefined' && __PUSH_ANDROID__;
const pushWebPossivel = () => !NATIVO && !!VAPID_PUBLICA && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
async function prepararPush() {
  if (!Sinal.ATIVO || !S.acesso) return;
  if (NATIVO) {
    if (!PUSH_ANDROID) return;
    try {
      const { PushNotifications } = await import('@capacitor/push-notifications');
      if (!S.pushOuvindo) {
        S.pushOuvindo = true;
        await PushNotifications.createChannel({ id: 'novidades', name: 'Versões novas do app', description: 'Avisa quando sai uma atualização do Rotas Mr', importance: 4, visibility: 1 }).catch(() => {});
        PushNotifications.addListener('registration', (t) => { S.pushOk = true; Sinal.salvarPush(t.value, 'android').catch((e) => anotar('push salvar: ' + (e.code || e.message))); });
        PushNotifications.addListener('registrationError', (e) => anotar('push: ' + JSON.stringify(e)));
        PushNotifications.addListener('pushNotificationReceived', (n) => tratarPush(n.data || {}, false));
        PushNotifications.addListener('pushNotificationActionPerformed', (a) => tratarPush((a.notification && a.notification.data) || {}, true));
      }
      let p = await PushNotifications.checkPermissions();
      if (p.receive === 'prompt' || p.receive === 'prompt-with-rationale') p = await PushNotifications.requestPermissions();
      if (p.receive === 'granted') await PushNotifications.register();
    } catch (e) { anotar('push: ' + ((e && e.message) || e)); }
    return;
  }
  if (pushWebPossivel() && Notification.permission === 'granted') registrarPushWeb().catch((e) => anotar('push web: ' + ((e && e.message) || e)));
}
async function registrarPushWeb() {
  const reg = S.swReg || (await navigator.serviceWorker.ready);
  const t = await Sinal.tokenWeb(VAPID_PUBLICA, reg);
  if (t) { await Sinal.salvarPush(t, 'web'); S.pushOk = true; }
  return !!t;
}
async function ligarPushWeb() {
  try {
    const r = await Notification.requestPermission();
    if (r !== 'granted') { toast('Sem permissão de notificação. Libere nos ajustes do iPhone para o Rotas Mr.'); return; }
    toast((await registrarPushWeb()) ? 'Pronto! Você recebe avisos mesmo com o app fechado.' : 'Este aparelho não aceita notificação na versão web.');
  } catch { toast('Não consegui ligar agora. Confira a internet.'); }
  if (ajustesAbertos()) abrirAjustes();
}
async function tratarPush(data, tocou) {
  if (data.tipo !== 'versao') return;
  if (tocou) await pref.set('versaoAdiada', null); // tocou na notificação: quer atualizar agora
  if (NATIVO) { await pref.set('ultimaChecagem', 0); procurarAtualizacao(false); }
}
function blocoPushAjustes() {
  if (!Sinal.ATIVO) return '';
  if (NATIVO) return PUSH_ANDROID ? `<p class="mini">🔔 Avisos com o app fechado: ${S.pushOk ? 'ligados' : 'esperando permissão de notificação'}.</p>` : '';
  if (!VAPID_PUBLICA) return '';
  if (ehIphone() && !pushWebPossivel()) return '<p class="mini">🔔 Para receber avisos com o app fechado, primeiro adicione o Rotas Mr à Tela de Início (iOS 16.4 ou mais novo).</p>';
  if (!pushWebPossivel()) return '';
  return Notification.permission === 'granted'
    ? '<p class="mini">🔔 Avisos com o app fechado: ligados.</p>'
    : '<button class="btn claro" data-acao="push-web">🔔 Receber avisos com o app fechado</button>';
}

// ---------------------------------------------------------------- Aviso (janela) de versão nova
// Android: abre quando o app encontra uma versão nova no GitHub (ao abrir ou voltar para o app).
// iPhone (web): abre quando o app novo terminou de baixar; "Atualizar agora" recarrega a tela.
// "Depois" adia por 12 h para a mesma versão. Não toca com o app fechado (isso precisaria de notificação push).
const ADIAR_AVISO = 12 * 3600000;
async function avisarVersaoNova(versao, tentativa = 0) {
  if (!versao) return;
  const adiado = await pref.get('versaoAdiada', null);
  if (adiado && adiado.v === versao && Date.now() - adiado.quando < ADIAR_AVISO) return;
  const ocupado = !$('portao').hidden || !$('tour').hidden || !$('alerta').hidden || !$('chat').hidden || !$('admin').hidden || !$('ajustes').hidden;
  if (ocupado) { if (tentativa < 20) setTimeout(() => avisarVersaoNova(versao, tentativa + 1), 30000); return; }
  const web = versao === 'web';
  $('ajustes').innerHTML = `<div class="painel pergunta versao-nova" role="dialog" aria-modal="true" aria-label="Versão nova do Rotas Mr">
    <img src="img/marca.png" class="logo" alt="">
    <h2>Versão nova do Rotas Mr</h2>
    <p class="mini" style="text-align:center">${web ? 'A versão nova já foi baixada. Toque em <b>Atualizar agora</b> para usar.'
      : `A versão <b>${esc(versao)}</b> está disponível. Você tem a <b>${esc(S.versaoApp || '?')}</b>.`}</p>
    ${web ? '' : '<p class="mini" style="text-align:center">Depois de baixar, abra o arquivo e toque em <b>Atualizar</b>. Seus favoritos, lembretes e o código de acesso continuam.</p>'}
    <button class="btn vermelho" data-acao="versao-agora" data-v="${esc(versao)}">${web ? '🔄 Atualizar agora' : '⬇️ Baixar a versão nova'}</button>
    <button class="btn claro" data-acao="versao-depois" data-v="${esc(versao)}">Depois</button></div>`;
  $('ajustes').hidden = false;
}
function prepararAtualizacaoWeb() {
  if (NATIVO || !('serviceWorker' in navigator) || location.protocol !== 'https:') return;
  const jaTinha = !!navigator.serviceWorker.controller; // na primeira instalação não há "versão nova"
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (jaTinha && !S.recarregando) avisarVersaoNova('web'); });
  navigator.serviceWorker.addEventListener('message', (e) => { if (e.data && e.data.push) tratarPush(e.data.push, true); });
  navigator.serviceWorker.register('sw.js').then((r) => { S.swReg = r; }).catch(() => {});
}
function blocoAtualizacao(curto) {
  if (!S.versaoNova) return '';
  if (curto) return `<div class="atualiza"><span>⬆️</span><div><b>Versão nova: ${esc(S.versaoNova)}</b><br>Você está na ${esc(S.versaoApp)}.</div><button class="btn vermelho" data-acao="baixar-app">Baixar</button></div>`;
  return `<div class="aviso-texto"><b>Versão ${esc(S.versaoNova)} disponível</b> (você tem a ${esc(S.versaoApp)}).<br>
    <button class="btn vermelho" data-acao="baixar-app" style="margin-top:8px">⬇️ Baixar a versão nova</button><br>
    <small>Depois de baixar, abra o arquivo e toque em Atualizar. Seus dados continuam.</small></div>`;
}

// ---------------------------------------------------------------- Acessibilidade: aviso sem som (pessoa surda)
const ANEL = (cor, frac, txt, sub, tam = 240) => {
  const r = 100, c = 2 * Math.PI * r;
  return `<svg class="anel" width="${tam}" height="${tam}" viewBox="0 0 240 240" role="img" aria-label="${esc(txt)} ${esc(sub)}">
    <circle cx="120" cy="120" r="${r}" stroke="rgba(255,255,255,.22)" stroke-width="20" fill="none"/>
    <circle cx="120" cy="120" r="${r}" stroke="${cor}" stroke-width="20" fill="none" stroke-linecap="round" stroke-dasharray="${(c * Math.max(0.02, Math.min(1, frac))).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 120 120)"/>
    <text x="120" y="132" text-anchor="middle" font-weight="900" font-size="68" fill="#fff">${esc(txt)}</text>
    <text x="120" y="170" text-anchor="middle" font-weight="700" font-size="18" fill="#fff">${esc(sub)}</text></svg>`;
};
const corFalta = (m) => (m > 10 ? '#18A957' : m > 2 ? '#F2B705' : '#FF4D4D');
// Minuto (de hoje) em que o ônibus passa no ponto.
function horaNoPonto(chave, parada) {
  const o = acharOnibus(chave); if (!o) return null;
  const p = parada ? L.paradasComHora(o, S.dados).find((q) => q.nome === parada) : null;
  const m = p && p.min != null ? p.min : L.paraMin(o.saida);
  const d = L.soDia(new Date());
  return { o, p, quando: new Date(d.getTime() + Math.round(m) * 60000) };
}
let alertaTimer = null;
function mostrarAlertaGrande(a) {
  const el = $('alerta'); if (!el || !a) return;
  S.alerta = a;
  const pintar = () => {
    const h = horaNoPonto(a.chave, a.parada);
    const falta = h ? Math.max(0, Math.round((h.quando - Date.now()) / 60000)) : null;
    const ida = h && h.o.sentido === 'Ida';
    el.innerHTML = `<div class="alerta ${surdo() && surdo().telaCheia === false ? '' : 'pisca'}" role="alertdialog" aria-label="Aviso do ônibus">
      <div class="alerta-moldura"></div>
      <div class="alerta-topo">📳 SEU AVISO</div>
      <div class="alerta-bus">🚌</div>
      <div class="alerta-tit">${falta == null ? esc(a.titulo || 'SEU ÔNIBUS') : falta <= 0 ? 'SEU ÔNIBUS<br>CHEGANDO' : `SEU ÔNIBUS<br>EM ${falta} MIN`}</div>
      ${falta != null ? ANEL(corFalta(falta), Math.min(1, falta / 20), String(falta), 'minutos') : ''}
      <div class="alerta-ponto">${a.parada ? `${ida ? 'Ponto' : 'Desça no'} ${esc(a.parada)}` : esc(a.texto || '')}</div>
      ${h ? `<div class="alerta-sub">${ida ? 'Ida' : 'Volta'} das ${h.o.saida}${h.p && h.p.min != null ? ` · passa ~${L.hhmm(h.p.min)}` : ''}</div>` : ''}
      ${h ? linhaVivo(h.o, h.p) : ''}
      <div class="alerta-bt"><button data-acao="alerta-vi">👍 VI</button><button data-acao="alerta-mapa">🗺 MAPA</button></div>
    </div>`;
  };
  pintar();
  el.hidden = false;
  clearInterval(alertaTimer); alertaTimer = setInterval(pintar, 15000);
  const su = surdo();
  if (!su || su.vibrar !== false) {
    if (NATIVO) AvisoForte.vibrar({ padrao: [0, 900, 300, 900, 300, 1800, 800], repetir: true }).catch(() => {});
    else try { navigator.vibrate && navigator.vibrate([900, 300, 900, 300, 1800]); } catch { /* ok */ }
    setTimeout(() => { if (NATIVO) AvisoForte.pararVibrar().catch(() => {}); }, 60000); // no máximo 1 minuto
  }
}
function fecharAlerta(irMapa = false) {
  clearInterval(alertaTimer);
  if (NATIVO) { AvisoForte.pararVibrar().catch(() => {}); AvisoForte.liberarTela().catch(() => {}); }
  else try { navigator.vibrate && navigator.vibrate(0); } catch { /* ok */ }
  const a = S.alerta; S.alerta = null;
  $('alerta').hidden = true; $('alerta').innerHTML = '';
  if (irMapa && a && a.chave && acharOnibus(a.chave)) {
    const o = acharOnibus(a.chave);
    S.sentido = o.sentido; S.sel = { chave: a.chave, parada: a.parada || null, data: L.soDia(new Date()) };
    irPara('mapa');
  }
}
async function verAvisoAberto() {
  if (!NATIVO) return;
  try { const r = await AvisoForte.avisoAberto(); if (r && r.aviso) mostrarAlertaGrande(r.aviso); } catch { /* ok */ }
}
// Contagem regressiva grande no Início (modo sem som), quando o ônibus que importa está a até 20 min.
function blocoContagem() {
  const su = surdo(); if (!su || su.contagem === false) return '';
  let alvo = null;
  if (S.fixo && S.fixo.dia === hojeChave() && !S.fixo.embarcado) alvo = { chave: S.fixo.chave, parada: S.fixo.parada };
  if (!alvo) { const p = proximoAlvo(); if (p && L.chaveDia(p.base) === hojeChave()) alvo = { chave: p.chave, parada: p.parada }; }
  if (!alvo) return '';
  const h = horaNoPonto(alvo.chave, alvo.parada); if (!h) return '';
  const falta = Math.round((h.quando - Date.now()) / 60000);
  if (falta < -2 || falta > 20) return '';
  const f = Math.max(0, falta);
  return `<div class="contagem"><small>${h.o.sentido === 'Ida' ? 'IDA' : 'VOLTA'} DAS ${h.o.saida}${alvo.parada ? ` · ${esc(alvo.parada)}` : ''}</small>
    ${ANEL(corFalta(f), Math.min(1, f / 20), String(f), f <= 0 ? 'CHEGANDO' : 'minutos', 180)}
    <div class="faixas"><span class="v">+10 min</span><span class="a">10–2 min</span><span class="r">CHEGANDO</span></div>
    ${linhaVivo(h.o, h.p)}</div>`;
}
function blocoAcessibilidade() {
  const su = S.cfg.surdo || { ativo: false, vibrar: true, telaCheia: true, contagem: true };
  const ck = (id, on, txt) => `<label class="troca"><input type="checkbox" id="${id}" ${on ? 'checked' : ''} ${su.ativo ? '' : 'disabled'}><span>${txt}</span></label>`;
  return `<h3>Acessibilidade</h3>
    <label class="troca forte"><input type="checkbox" id="su-ativo" ${su.ativo ? 'checked' : ''}><span><b>🧏 Aviso sem som: vibrar e piscar</b><br><small>Para quem não escuta o aviso${NATIVO ? '. Troca o som pela vibração forte e pela tela cheia.' : '. No iPhone funciona com o app aberto.'}</small></span></label>
    ${ck('su-vibrar', su.vibrar !== false, '<b>Vibração forte</b> (longa, diferente das outras)')}
    ${ck('su-tela', su.telaCheia !== false, `<b>Tela cheia piscando</b>${NATIVO ? ', mesmo com o celular bloqueado' : ''}`)}
    ${ck('su-contagem', su.contagem !== false, '<b>Contagem regressiva</b> grande quando o ônibus estiver chegando')}
    ${su.ativo && NATIVO && S.telaCheiaNegada ? '<div class="aviso-texto">⚠️ O Android não deixou o aviso abrir em tela cheia com o celular bloqueado. <button class="link" data-acao="su-permitir">Permitir</button></div>' : ''}
    ${NATIVO ? '<div class="aviso-texto">💡 <b>Flash da câmera no aviso:</b> no Android, ligue em <b>Configurações → Acessibilidade → Notificação com flash</b> (o nome muda um pouco em cada celular). <button class="link" data-acao="su-acess">Abrir configurações</button></div>' : ''}
    <button class="btn claro" data-acao="su-testar">▶ Testar o aviso agora</button>`;
}
async function mudarSurdo(campo, valor) {
  const su = { ativo: false, vibrar: true, telaCheia: true, contagem: true, ...(S.cfg.surdo || {}) };
  su[campo] = valor;
  S.cfg = { ...S.cfg, surdo: su };
  await pref.set('cfg', S.cfg);
  if (campo === 'ativo') {
    if (valor && NATIVO) { await permissaoAvisos(); try { const r = await AvisoForte.podeTelaCheia(); S.telaCheiaNegada = !r.pode; } catch { /* ok */ } }
    await reagendarTudo();
    toast(valor ? 'Aviso sem som ligado: vibração forte e tela piscando.' : 'Aviso sem som desligado.');
  }
  abrirAjustes(); renderResultado();
}

// ---------------------------------------------------------------- O que há de novo (mostra 1x depois de atualizar)
const NOVIDADES = {
  id: '2026-12-visual-novo',
  itens: [
    ['🎨', 'Visual novo', 'Cores novas (marinho e turquesa) e ícone próprio do Rotas Mr.'],
    ['🙋', 'Estou aguardando no ponto', 'No mapa, mande onde você espera. Se o ponto do app estiver fora do lugar, o administrador corrige.'],
    ['🗺️', 'Caminho real no mapa', 'A linha do ônibus agora é o caminho de verdade, gravado por quem toca em "Estou no ônibus". Até lá, o botão abre a rota no Google Maps.'],
    ['🔔', 'Aviso de versão nova', 'Quando sair atualização, o app avisa (e, com notificação ligada, mesmo fechado).'],
  ],
};
async function verNovidades() {
  if (!(await pref.get('tutorialVisto', false))) return; // quem está começando vê o tutorial
  if ((await pref.get('novidadesVistas', '')) === NOVIDADES.id) return;
  if (!$('ajustes').hidden || !$('tour').hidden || !$('portao').hidden) return;
  $('ajustes').innerHTML = `<div class="painel pergunta" role="dialog" aria-label="O que há de novo">
    <div class="emoji">🎉</div><h2>O que há de novo</h2>
    ${NOVIDADES.itens.map(([e, t, x]) => `<div class="novidade"><span>${e}</span><div><b>${t}</b><small>${x}</small></div></div>`).join('')}
    <button class="btn vermelho" data-acao="novidades-ok">Entendi</button></div>`;
  $('ajustes').hidden = false;
}

// ---------------------------------------------------------------- Tutorial (primeira vez)
const PASSOS = [
  { aviso: true },
  { acess: true },
  { aba: 'inicio', sel: '.segmento', t: 'Ida ou volta?', x: 'Toque em <b>Ir para a MBRF</b> ou <b>Voltar da MBRF</b>. Salvando seu turno, o app já abre no sentido certo.' },
  { aba: 'inicio', sel: '#campo-lugar', t: 'De onde você sai', x: 'O app usa onde você está agora. Você também pode marcar <b>Minha parada</b> e <b>Minha casa</b> (em Favoritos).' },
  { aba: 'inicio', sel: '.bus', t: 'Este é o seu ônibus', x: 'Mostra o ponto, a hora em que ele passa e quanto você anda. <b>Toque no ônibus</b> para ver a rota no mapa.' },
  { aba: 'mapa', sel: '.ped', t: 'Marque onde você pega', x: 'Toque no ponto em que você pega <b>este</b> ônibus. Não está na lista? Toque em <b>Marcar no mapa</b> e arraste até o lugar.' },
  { aba: 'mapa', sel: '.troca.vou', t: 'Vou pegar · Estou no ônibus · Chegou!', x: 'Marque <b>Vou pegar</b> para ver onde o ônibus está e entrar no <b>💬 chat</b> dele. No horário, toque em <b>Estou no ônibus</b> para ajudar os colegas e em <b>Chegou!</b> quando ele parar no seu ponto.' },
  { aba: 'mapa', sel: '[data-acao=er-onibus]', t: 'Rota ou ponto errado?', x: 'Toque aqui e conte o que está errado: ponto fora do lugar, horário diferente, para onde o ônibus vai de verdade. Também fica em <b>Ajustes → Reportar um erro</b>.' },
  { aba: 'inicio', sel: '[data-acao=avisar]', t: 'Aviso antes de o ônibus passar', x: 'Toque em <b>Avisar</b> para o celular tocar antes da hora. O som você escolhe em <b>Ajustes</b>.' },
  { aba: 'favoritos', sel: '#favoritos', t: 'Favoritos e turno', x: 'Salve seu <b>turno</b> e suas <b>2 folgas</b>: o app abre no ônibus certo e não avisa nas folgas. Pronto, é isso!' },
];
function abrirTutorial() { fecharAjustes(); S.tour = { i: 0, aceite: false }; mostrarPasso(); }
async function fimTutorial() {
  clearInterval(tourVigia);
  $('tour').hidden = true; $('tour').innerHTML = ''; S.tour = null;
  await pref.set('tutorialVisto', true);
  await pref.set('novidadesVistas', NOVIDADES.id); // quem acabou de ver o tutorial não precisa das novidades
  irPara('inicio');
}
function textoResponsabilidade() {
  return 'As rotas, os pontos e os horários deste aplicativo são os <b>informados pela MR Transportes</b>. A hora em cada ponto é uma <b>estimativa</b>.<br><br>O aplicativo e quem o criou <b>não se responsabilizam</b> por erros nas rotas, atrasos, mudanças de horário ou ônibus perdido. Na dúvida, confirme com a MR.';
}
function mostrarPasso() {
  const t = S.tour; if (!t) return;
  const el = $('tour'); el.hidden = false;
  const p = PASSOS[t.i];
  if (p.aviso) {
    el.innerHTML = `<div class="tour-fundo centro"><div class="tour-aviso" role="dialog" aria-label="Aviso importante">
      <img src="img/marca.png" alt="" class="logo">
      <h2>Bem-vindo ao Rotas Mr</h2><p>Em 1 minuto eu te mostro como usar.</p>
      <div class="aviso-texto"><b>⚠️ Aviso importante</b><br>${textoResponsabilidade()}</div>
      <label class="troca"><input type="checkbox" id="tour-ok" ${t.aceite ? 'checked' : ''}><span>Li e entendi o aviso</span></label>
      <button class="btn vermelho" data-acao="tour-prox" ${t.aceite ? '' : 'disabled'}>Ver como usar</button>
      <button class="link" data-acao="tour-fim" ${t.aceite ? '' : 'disabled'}>Pular o tutorial</button>
    </div></div>`;
    return;
  }
  if (p.acess) {
    const total = PASSOS.length - 1;
    el.innerHTML = `<div class="tour-fundo centro"><div class="tour-aviso" role="dialog" aria-label="Acessibilidade">
      <div class="passo-t">PASSO ${t.i} DE ${total}</div>
      <div style="font-size:52px">🧏</div>
      <h2>Você é surdo ou não escuta bem o celular?</h2>
      <p>O Rotas Mr pode avisar <b>sem som</b>: <b>vibração forte</b>, <b>tela cheia piscando</b>${NATIVO ? ' (mesmo com o celular bloqueado)' : ''} e uma <b>contagem regressiva</b> grande quando o ônibus estiver chegando.</p>
      <button class="btn vermelho" data-acao="tour-surdo">Sim, ligar o aviso sem som</button>
      <button class="btn claro" data-acao="tour-prox">Não, obrigado</button>
      <p class="mini">Dá para mudar depois em Ajustes → Acessibilidade.</p>
    </div></div>`;
    return;
  }
  el.innerHTML = '<div class="tour-fundo"><div class="tour-escuro"></div></div>'; // some a moldura antiga enquanto a tela muda
  if (S.aba !== p.aba) irPara(p.aba);
  esperarAlvo(p, t);
}
// No celular a tela demora a ficar pronta (GPS, mapa, lista): espera o alvo aparecer e PARAR de mexer
// antes de desenhar a moldura, e redesenha se ele mudar de lugar depois (rolagem, teclado, lista atualizando).
let tourVigia = null;
function acharAlvo(p) {
  const a = document.querySelector(`#aba-${p.aba} ${p.sel}`) || document.querySelector(p.sel);
  return a && a.offsetParent !== null ? a : null;
}
function esperarAlvo(p, t) {
  clearInterval(tourVigia);
  const inicio = Date.now();
  let ultimo = null, estavel = 0, rolou = false;
  tourVigia = setInterval(() => {
    if (!S.tour || S.tour !== t || PASSOS[t.i] !== p) { clearInterval(tourVigia); return; }
    const alvo = acharAlvo(p);
    if (!alvo) {
      if (Date.now() - inicio > 4000) { clearInterval(tourVigia); desenharPasso(null, p, t); }
      return;
    }
    if (!rolou) { alvo.scrollIntoView({ block: 'center', behavior: 'instant' }); rolou = true; }
    const r = alvo.getBoundingClientRect();
    const k = `${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.width)},${Math.round(r.height)}`;
    estavel = k === ultimo ? estavel + 1 : 0; ultimo = k;
    if (estavel >= 3) { clearInterval(tourVigia); desenharPasso(alvo, p, t); vigiarAlvo(p, t, k); }
  }, 120);
}
// Depois de desenhado: se o alvo se mexer, redesenha no lugar novo.
function vigiarAlvo(p, t, k0) {
  let k = k0;
  tourVigia = setInterval(() => {
    if (!S.tour || S.tour !== t || PASSOS[t.i] !== p) { clearInterval(tourVigia); return; }
    const alvo = acharAlvo(p); if (!alvo) return;
    const r = alvo.getBoundingClientRect();
    const k2 = `${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.width)},${Math.round(r.height)}`;
    if (k2 !== k) { k = k2; desenharPasso(alvo, p, t); }
  }, 400);
}
function desenharPasso(alvo, p, t) {
  if (!S.tour) return;
  const el = $('tour');
  const total = PASSOS.length - 1, n = t.i;
  const r = alvo ? alvo.getBoundingClientRect() : null;
  const pad = 6;
  const furo = r ? `<div class="tour-furo" style="left:${r.left - pad}px;top:${r.top - pad}px;width:${r.width + 2 * pad}px;height:${r.height + 2 * pad}px"></div>
    <div class="tour-dedo" style="left:${r.left + r.width * 0.6}px;top:${r.top + r.height * 0.45}px">👆</div>` : '<div class="tour-escuro"></div>';
  const emCima = r && (r.top + r.height / 2) > innerHeight / 2;
  const pos = !r ? 'top:24%' : emCima ? `bottom:${Math.max(12, innerHeight - r.top + 20)}px` : `top:${Math.min(innerHeight - 260, r.bottom + 20)}px`;
  el.innerHTML = `<div class="tour-fundo">${furo}
    <div class="tour-caixa" style="${pos}" role="dialog" aria-label="${esc(p.t)}">
      <div class="passo">PASSO ${n} DE ${total}</div>
      <h3>${p.t}</h3><p>${p.x}</p>
      <div class="rodape"><button class="link" data-acao="tour-fim">Pular</button>
        <span class="pontos">${Array.from({ length: total }, (_, k) => `<i class="${k < n ? 'on' : ''}"></i>`).join('')}</span>
        <button class="btn vermelho" data-acao="tour-prox">${n === total ? 'Começar' : 'Próximo'}</button></div>
    </div></div>`;
}
function proximoPasso() {
  const t = S.tour; if (!t) return;
  if (PASSOS[t.i].aviso) pref.set('avisoAceito', true);
  if (t.i >= PASSOS.length - 1) { fimTutorial(); return; }
  t.i++;
  // passos do mapa precisam de um ônibus aberto
  if (PASSOS[t.i].aba === 'mapa' && !S.sel && S.resultado && S.resultado.itens.length) selecionar(S.resultado.itens[0]);
  mostrarPasso();
}

// ---------------------------------------------------------------- Código de acesso (portão) e administração
function mostrarPortao(msg = '') {
  const el = $('portao');
  el.hidden = false;
  el.innerHTML = `<div class="gate" role="dialog" aria-label="Código de acesso">
    <img src="img/marca.png" class="logo" alt="Rotas Mr">
    <h2>Bem-vindo ao Rotas Mr</h2>
    <p>Digite o código de acesso que você recebeu.</p>
    <input id="cod-entrada" class="codigo" maxlength="9" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="XXXX-XXXX" inputmode="text">
    <button class="btn ouro" data-acao="portao-entrar">Entrar</button>
    <div id="portao-msg" class="gate-msg" role="alert">${esc(msg)}</div>
    <small>Cada código funciona uma vez só. Não tem código? Peça a quem te mandou o app.<br>Precisa de internet só nesta primeira vez.</small>
    <div class="gate-id">ID deste aparelho:<br><button class="link claro" data-acao="portao-copiar" id="portao-id">carregando…</button><br>
      <button class="link claro" data-acao="portao-admin">Já sou administrador, verificar</button></div>
  </div>`;
  Sinal.iniciar().then((uid) => { S.meuUid = uid; $('portao-id').textContent = uid || '—'; })
    .catch(() => { $('portao-id').textContent = 'sem internet'; });
}
function esconderPortao() { $('portao').hidden = true; $('portao').innerHTML = ''; }
const msgPortao = (t) => { const m = $('portao-msg'); if (m) m.textContent = t; };
async function liberar(admin) {
  S.acesso = true; S.admin = !!admin;
  await pref.set('acesso', true);
  prepararPush();
  esconderPortao();
  toast(admin ? 'Modo administrador: os códigos ficam em Ajustes.' : 'Pronto! Bem-vindo ao Rotas Mr.');
  reouvir(); reouvirVivo(); reouvirChat();
  if (!(await pref.get('tutorialVisto', false))) abrirTutorial();
}
async function entrarComCodigo() {
  const cod = L.normalizarCodigo($('cod-entrada').value);
  if (!L.codigoValido(cod)) { msgPortao('O código tem 8 letras e números, como K7P4-QX9M.'); return; }
  msgPortao('Conferindo…');
  try {
    const r = await Sinal.usarCodigo(cod);
    if (r === 'ok') { await liberar(false); return; }
    msgPortao(r === 'usado' ? 'Esse código já foi usado. Peça um novo.' : 'Código não encontrado. Confira as letras.');
  } catch (e) {
    msgPortao(e && e.code === 'permission-denied' ? 'Esse código não vale mais. Peça um novo.' : 'Sem internet ou o servidor não respondeu. Tente de novo.');
  }
}
async function verificarAdmin() {
  msgPortao('Conferindo…');
  try {
    if (await Sinal.souAdmin()) { await liberar(true); return; }
    msgPortao('Este aparelho ainda não é administrador. Confira o ID na coleção "admins" do Firebase.');
  } catch { msgPortao('Sem internet ou o servidor não respondeu. Tente de novo.'); }
}
function copiarId() {
  const t = S.meuUid || '';
  if (!t) return;
  (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject())
    .then(() => toast('ID copiado.'))
    .catch(() => { const r = document.createRange(); r.selectNodeContents($('portao-id')); const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r); toast('Segure o ID selecionado e toque em Copiar.'); });
}
// Com acesso salvo: confere no servidor (sem travar se estiver sem internet).
async function conferirAcesso() {
  try {
    const sit = await Sinal.situacaoAcesso();
    if (sit === 'sem') { S.acesso = false; S.admin = false; await pref.set('acesso', false); mostrarPortao('O acesso deste aparelho foi retirado. Peça um código novo.'); return; }
    S.admin = await Sinal.souAdmin();
    if (ajustesAbertos()) abrirAjustes();
  } catch { /* sem internet: continua liberado */ }
}
function gerarAleatorio() {
  const a = new Uint32Array(8); crypto.getRandomValues(a);
  return [...a].map((x) => L.LETRAS_CODIGO[x % L.LETRAS_CODIGO.length]).join('');
}
const textoCodigo = (c) => `🚌 Rotas Mr: seu código de acesso é ${L.mostrarCodigo(c)} (vale uma vez só).\n${LINKS_TEXTO}`;
function blocoCodigos() {
  if (S.codigos === null) {
    S.codigos = 'carregando';
    Sinal.listarCodigos().then((l) => { S.codigos = l; if (ajustesAbertos()) abrirAjustes(); })
      .catch(() => { S.codigos = 'erro'; if (ajustesAbertos()) abrirAjustes(); });
  }
  const quando = (d) => (d ? `${nomeDia(d)} ${hhmmDe(d)}` : '');
  const lista = Array.isArray(S.codigos) ? S.codigos.map((c) => `<div class="cod"><code>${L.mostrarCodigo(c.codigo)}</code>${c.usado
    ? `<span class="st2 usado">usado ${esc(quando(c.usadoEm))}</span>${c.usadoPor ? `<button class="link" data-acao="cod-tirar" data-u="${esc(c.usadoPor)}" data-c="${c.codigo}">tirar acesso</button>` : ''}`
    : `<span class="st2 livre">livre</span><button class="link" data-acao="cod-apagar" data-c="${c.codigo}">apagar</button>`}</div>`).join('') : '';
  return `<h3>Códigos de acesso <small class="mini">(só aparece para você)</small></h3>
    <button class="btn vermelho" data-acao="cod-gerar">＋ Gerar código novo</button>
    ${S.codigoNovo ? `<div class="novo2">Código novo, ainda não usado:<code>${L.mostrarCodigo(S.codigoNovo)}</code><button class="btn claro" data-acao="cod-zap">${icone('zap')}Mandar no WhatsApp</button></div>` : ''}
    ${S.codigos === 'carregando' ? '<p class="mini">Carregando os códigos…</p>' : S.codigos === 'erro' ? '<p class="mini">Não consegui carregar os códigos. <button class="link" data-acao="cod-atualizar">Tentar de novo</button></p>' : lista || '<p class="mini">Nenhum código ainda.</p>'}
    <p class="mini">Cada código libera um aparelho, uma vez só. "Tirar acesso" trava o app daquela pessoa na próxima vez que ele abrir com internet.</p>`;
}
async function gerarCodigo() {
  try { S.codigoNovo = await Sinal.criarCodigo(gerarAleatorio); S.codigos = null; abrirAjustes(); toast(`Código ${L.mostrarCodigo(S.codigoNovo)} criado.`); }
  catch (e) { toast(e && e.code === 'permission-denied' ? 'Só o administrador pode gerar códigos.' : 'Não consegui gerar o código. Confira a internet.'); }
}
async function apagarCod(c) {
  try { await Sinal.apagarCodigo(c); if (S.codigoNovo === c) S.codigoNovo = null; S.codigos = null; abrirAjustes(); toast('Código apagado.'); }
  catch { toast('Não consegui apagar o código.'); }
}
async function tirarAcessoDe(uid, c) {
  try { await Sinal.tirarAcesso(uid); S.codigos = null; abrirAjustes(); toast(`Acesso do código ${L.mostrarCodigo(c)} retirado.`); }
  catch { toast('Não consegui retirar o acesso.'); }
}

// ---------------------------------------------------------------- Reportar erros
const TIPOS_ERRO = ['Horário errado', 'Ponto errado ou fora do lugar', 'O ônibus não passou', 'Rota errada no mapa', 'Aviso não tocou', 'O app travou ou deu erro', 'Ideia ou sugestão', 'Outro'];
function abrirReporte(pre) {
  S.reporte = pre;
  const ex = pre ? `Ex.: o ônibus das ${pre.texto.split(' das ')[1] || ''} passou no ${pre.ponto || 'ponto'} 10 min depois do horário do app.` : 'Ex.: o app fechou quando abri o mapa.';
  $('ajustes').innerHTML = `<div class="painel" role="dialog" aria-label="Reportar um erro">
    <div class="cab"><h2>Reportar um erro</h2><button class="ic-btn" data-acao="fechar" aria-label="Fechar">✕</button></div>
    <label>O que aconteceu?<select id="er-tipo">${TIPOS_ERRO.map((t) => `<option>${t}</option>`).join('')}</select></label>
    ${pre ? `<label class="troca"><input type="checkbox" id="er-com-onibus" checked><span>Sobre o ônibus <b>${esc(pre.texto)}</b>${pre.ponto ? ` · ponto ${esc(pre.ponto)}` : ''}</span></label>` : ''}
    <label>Conte com detalhes<textarea id="er-texto" maxlength="1000" rows="5" placeholder="${esc(ex)}"></textarea></label>
    <p class="mini">Vai junto: ${S.nome ? `seu nome (${esc(S.nome)}), ` : ''}a versão do app, o modelo do celular e os últimos erros técnicos do app. Sua localização não vai.</p>
    <button class="btn vermelho" data-acao="er-enviar">Enviar</button>
    <button class="btn claro" data-acao="er-voltar">Voltar</button>
  </div>`;
  $('ajustes').hidden = false;
}
async function enviarReporte() {
  const texto = ($('er-texto').value || '').trim();
  if (texto.length < 5) { toast('Escreva o que aconteceu (pelo menos uma frase).'); return; }
  toast('Enviando…');
  const pre = S.reporte;
  const comOnibus = pre && $('er-com-onibus') && $('er-com-onibus').checked;
  const id = Array.from(crypto.getRandomValues(new Uint8Array(12)), (x) => x.toString(36).padStart(2, '0')).join('').slice(0, 20);
  const r = {
    id, tentativas: 0, tipo: $('er-tipo').value, texto, onibus: comOnibus ? pre.chave : '', ponto: comOnibus ? pre.ponto || '' : '',
    versao: S.versaoApp || 'web', aparelho: navigator.userAgent, logs: LOGS.join('\n'), nome: S.nome || '',
  };
  try {
    await Sinal.reportarErro(r);
    fecharAjustes(); toast('Erro enviado. Obrigado por avisar!');
  } catch {
    S.errosPendentes.push({ ...r, tentativas: 1 }); await pref.set('errosPendentes', S.errosPendentes);
    fecharAjustes(); toast('Sem internet agora: guardei o relato e envio sozinho quando voltar.');
  }
}
async function enviarPendentes() {
  if (!S.errosPendentes.length) return;
  const resto = [];
  for (const r of S.errosPendentes) { try { await Sinal.reportarErro(r); } catch { if (r.tentativas < 20) resto.push({ ...r, tentativas: r.tentativas + 1 }); } }
  if (resto.length < S.errosPendentes.length) toast('Relato de erro guardado foi enviado.');
  S.errosPendentes = resto; await pref.set('errosPendentes', resto);
}
function blocoErros() {
  if (S.erros === null) {
    S.erros = 'carregando';
    Sinal.listarErros().then((l) => { S.erros = l; if (ajustesAbertos()) abrirAjustes(); })
      .catch(() => { S.erros = 'erro'; if (ajustesAbertos()) abrirAjustes(); });
  }
  if (!Array.isArray(S.erros)) {
    return `<h3>Erros reportados</h3><p class="mini">${S.erros === 'erro' ? 'Não consegui carregar. <button class="link" data-acao="erros-atualizar">Tentar de novo</button>' : 'Carregando…'}</p>`;
  }
  const novos = S.erros.filter((e) => e.status === 'novo').length;
  const quando = (d) => (d ? `${nomeDia(d)} ${hhmmDe(d)}` : '');
  const lista = S.erros.map((e) => {
    const o = e.onibus ? acharOnibus(e.onibus) : null;
    return `<div class="erro ${e.status === 'novo' ? 'novo-erro' : ''}">
      <div class="t"><b>${esc(e.tipo)}</b><small>${esc(quando(e.quando))}</small></div>
      <div>${esc(e.texto)}</div>
      <small class="mini">${o ? `${o.sentido} das ${o.saida}${e.ponto ? ` · ${esc(e.ponto)}` : ''} · ` : ''}${esc(e.nome || 'sem nome')} · versão ${esc(e.versao)}</small>
      ${e.logs ? `<details><summary class="mini">Erros técnicos</summary><pre>${esc(e.logs)}</pre></details>` : ''}
      <div>${e.status === 'novo' ? `<button class="link" data-acao="erro-ok" data-id="${e.id}">marcar como resolvido</button> · ` : '<span class="st2 livre">resolvido</span> '}<button class="link" data-acao="erro-apagar" data-id="${e.id}">apagar</button></div>
    </div>`;
  }).join('');
  return `<h3>Erros reportados${novos ? ` <span class="st2 usado">${novos} novo${novos > 1 ? 's' : ''}</span>` : ''}</h3>
    ${lista || '<p class="mini">Nenhum erro reportado.</p>'}
    <button class="link" data-acao="erros-atualizar">Atualizar lista</button>`;
}
async function mudarErro(id, status) {
  try {
    if (status) await Sinal.marcarErro(id, status); else await Sinal.apagarErro(id);
    S.erros = null; abrirAjustes();
  } catch { toast('Não consegui atualizar. Confira a internet.'); }
}

// ---------------------------------------------------------------- Ajustes
function abrirAjustes() {
  const rolagem = (() => { const pn = $('ajustes').querySelector('.painel'); return pn && !$('ajustes').hidden ? pn.scrollTop : 0; })();
  const t = S.turno || { entrada: '07:00', saida: '16:48', folgas: [6, 0] };
  if (!S.folgasEdit) S.folgasEdit = [...(L.folgasDoTurno(t) || [])];
  const som = S.cfg.som || { tipo: 'padrao' };
  const opSom = (tipo, titulo, sub) => `<button class="som ${som.tipo === tipo ? 'on' : ''}" data-acao="som-${tipo}"><span class="r"></span><span class="tx">${titulo}<small>${sub}</small></span></button>`;
  const op = (v, atual, txt) => `<option value="${v}" ${String(v) === String(atual) ? 'selected' : ''}>${txt}</option>`;
  $('ajustes').innerHTML = `<div class="painel" role="dialog" aria-label="Ajustes">
    <div class="cab"><h2>Ajustes</h2><button class="ic-btn" data-acao="fechar" aria-label="Fechar">✕</button></div>
    <h3>Minha casa</h3>
    <p class="mini">${S.casa ? `Salva perto de <b>${esc(perto(S.casa))}</b>.` : 'Ainda não salva.'} Salve quando estiver em casa: o app usa esse lugar na volta.</p>
    <div class="botoes"><button class="btn claro" data-acao="casa-mapa">${icone('casa')}Marcar casa no mapa</button><button class="btn claro" data-acao="salvar-casa">${icone('alvo')}Casa = onde estou</button></div>
    <h3>Meu turno</h3>
    <div class="grade"><label>Entrada<input id="aj-entrada" type="time" value="${esc(t.entrada)}"></label><label>Saída<input id="aj-saida" type="time" value="${esc(t.saida)}"></label></div>
    <label>Meus 2 dias de folga (toque para marcar)</label>
    <div class="dsem">${[1, 2, 3, 4, 5, 6, 0].map((d) => `<button data-folga="${d}" class="${S.folgasEdit.includes(d) ? 'folga' : ''}" aria-pressed="${S.folgasEdit.includes(d)}">${L.CURTO_DIAS[d]}</button>`).join('')}</div>
    <p class="mini" id="folgas-txt">${textoFolgasEdit()}</p>
    <div class="grade"><button class="btn vermelho" data-acao="salvar-turno">Salvar turno</button>${S.turno ? '<button class="btn claro" data-acao="apagar-turno">Apagar turno</button>' : ''}</div>
    ${S.admin ? `<h3>Rotas</h3><button class="btn claro" data-acao="adm-abrir">🛠 Editar rotas, pontos e trajetos</button>${S.patch && S.patch.versao ? `<p class="mini">Edições publicadas: versão ${S.patch.versao}.</p>` : ''}` + blocoCodigos() + blocoErros() : ''}
    ${blocoAcessibilidade()}
    <h3>Minha parada</h3>
    <p class="mini">${S.minha ? `Marcada: <b>${esc(nomeMinha())}</b>.` : 'Ainda não marcada.'} Marque o lugar onde você costuma pegar o ônibus, mesmo fora dos pontos da lista.</p>
    <button class="btn claro" data-acao="escolher-parada">${icone('pin')}${S.minha ? 'Mudar minha parada' : 'Marcar minha parada no mapa'}</button>
    ${NATIVO ? `<h3>Som do aviso</h3>
    ${opSom('padrao', 'Som de notificação do celular', 'O som normal de notificações')}
    ${opSom('alarme', 'Toque de alarme do celular', som.tipo === 'alarme' ? `Escolhido: ${esc(som.titulo)} · toque para trocar` : 'Escolher um dos toques de alarme')}
    ${opSom('arquivo', 'Som personalizado', som.tipo === 'arquivo' ? `Escolhido: ${esc(som.titulo)} · toque para trocar` : 'Escolher um áudio do celular (até 5 MB)')}
    <button class="btn claro" data-acao="som-ouvir">▶ Ouvir o som escolhido</button>
    <p class="mini">Os toques de alarme tocam no volume do alarme, mesmo com o celular no silencioso (depende do celular).</p>` : ''}
    ${Sinal.ATIVO ? `<h3>Sinal de chegada</h3>
    <label>Seu nome nos sinais (deixe vazio para aparecer como "um colega")<input id="aj-nome" maxlength="40" value="${esc(S.nome)}" placeholder="Ex.: Andrey"></label>` : ''}
    <h3>Avisos e busca</h3>
    <label>Avisar antes de o ônibus passar<select id="aj-aviso">${[5, 10, 15, 20, 30, 45].map((v) => op(v, S.cfg.aviso, v + ' min')).join('')}</select></label>
    <label>Andar no máximo até o ponto<select id="aj-km">${[0.5, 1, 1.5, 2, 3, 5].map((v) => op(v, S.cfg.maxKm, String(v).replace('.', ',') + ' km')).join('')}</select></label>
    <label>Na ida, chegar no máximo antes<select id="aj-janela">${[30, 60, 90, 120, 180].map((v) => op(v, S.cfg.janela, L.duracao(v))).join('')}</select></label>
    <button class="btn vermelho" data-acao="salvar-cfg">Salvar</button>
    <h3>Horários</h3>
    <p class="mini">Versão ${esc(S.dados.versao)} · atualizada em ${esc(S.dados.atualizado)}. O app procura horários novos sozinho quando tem internet.</p>
    <button class="btn claro" data-acao="atualizar">Procurar atualização agora</button>
    ${Sinal.ATIVO ? `<h3>Achou um erro?</h3>
    <button class="btn claro" data-acao="er-abrir">⚠️ Reportar um erro</button>
    ${S.errosPendentes.length ? `<p class="mini">${S.errosPendentes.length} relato(s) esperando internet para enviar.</p>` : ''}` : ''}
    <h3>Compartilhar o app</h3>
    <button class="btn claro" data-acao="zap-app">${icone('zap')}Mandar o Rotas Mr no WhatsApp</button>
    <h3>Sobre</h3>
    <p class="mini">O Rotas Mr ${esc(S.versaoApp)} é um aplicativo feito para consultar as rotas dos ônibus da MR Transportes até a MBRF. Horários da planilha da MR; a hora em cada ponto é estimada. ${esc(S.dados.feriados_fonte || '')}</p>
    <div class="aviso-texto"><b>⚠️ Aviso</b><br>${textoResponsabilidade()}</div>
    <button class="btn claro" data-acao="tutorial">Ver o tutorial de novo</button>
    <h3>Atualização</h3>
    ${NATIVO ? `<p class="mini">Você está na versão ${esc(S.versaoApp || '?')}.</p>
    <button class="btn claro" data-acao="procurar-atualizacao">🔄 Procurar atualização</button>
    ${blocoAtualizacao(false)}` : '<p class="mini">Na versão de iPhone o app se atualiza sozinho quando você abre com internet.</p>'}
    ${blocoPushAjustes()}
    <div class="autor">Criado por <b>Andrey Erick</b></div>
    <p class="mini">Mapa: OpenFreeMap · © OpenMapTiles · dados © colaboradores do OpenStreetMap.</p>
  </div>`;
  $('ajustes').hidden = false;
  if (rolagem) $('ajustes').querySelector('.painel').scrollTop = rolagem;
}
// O painel aberto é o de Ajustes (e não o formulário de erro)?
const ajustesAbertos = () => !$('ajustes').hidden && !!$('ajustes').querySelector('[aria-label="Ajustes"]');
const fecharAjustes = () => { $('ajustes').hidden = true; S.folgasEdit = null; };
function textoFolgasEdit() {
  const f = S.folgasEdit || [];
  if (f.length === 2) return `Folga: <b>${L.folgasTexto({ folgas: f }).replace('folga ', '')}</b>. Nesses dias o aviso diário não toca.`;
  return f.length ? `Falta escolher mais ${2 - f.length} dia.` : 'Escolha os 2 dias da semana em que você folga.';
}
async function escolherSom(tipo) {
  try {
    const ant = S.cfg.som || { tipo: 'padrao' };
    let r = { uri: '', titulo: 'Som de notificação' };
    if (tipo === 'alarme') r = await SomAviso.escolherToque({ atual: ant.tipo === 'alarme' ? ant.uri : '' });
    if (tipo === 'arquivo') r = await SomAviso.escolherArquivo();
    if (r.cancelado) return;
    const { canal: c } = await SomAviso.aplicar({ uri: r.uri || '' });
    S.cfg = { ...S.cfg, som: { tipo, uri: r.uri || '', titulo: r.titulo, canal: c } };
    await pref.set('cfg', S.cfg);
    if (ant.tipo === 'arquivo' && ant.uri && ant.uri !== r.uri) SomAviso.apagarCopia({ uri: ant.uri }).catch(() => {});
    await reagendarTudo();
    abrirAjustes();
    toast(`Som do aviso: ${r.titulo}.`);
  } catch (e) { toast((e && e.message) || 'Não consegui trocar o som.'); }
}

async function salvarCasa() {
  toast('Pegando sua localização…');
  const g = await pegarGPS(true);
  if (!g) { toast('Não consegui sua localização. Ligue o GPS e tente de novo.'); return; }
  S.casa = { lat: g.lat, lng: g.lng, quando: Date.now() };
  await pref.set('casa', S.casa);
  toast(`Minha casa salva perto de ${perto(S.casa)}.`);
  if (S.sentido === 'Volta') S.origem = 'casa';
  if (ajustesAbertos()) abrirAjustes();
  renderTudo();
}

// ---------------------------------------------------------------- WhatsApp
function mensagem(o, paradaNome) {
  const p = L.paradasComHora(o, S.dados).find((x) => x.nome === paradaNome) || null;
  const dias = L.diasTexto(o);
  if (o.sentido === 'Ida') {
    return `🚌 Pega o ônibus das ${o.saida} da MR no ponto ${paradaNome || ''}${p && p.min != null ? ` (passa ~${L.hhmm(p.min)})` : ''}. Chega na MBRF ${o.chegada}. Roda ${dias}.\n\nRotas Mr — ${LINKS_TEXTO}`;
  }
  return `🚌 Volta das ${o.saida} da MR saindo da MBRF. ${paradaNome ? `Desce no ${paradaNome}${p && p.min != null ? ` (~${L.hhmm(p.min)})` : ''}` : 'Porta a porta'}. Roda ${dias}.\n\nRotas Mr — ${LINKS_TEXTO}`;
}
const zap = (txt) => abrirLink('https://wa.me/?text=' + encodeURIComponent(txt));

// ---------------------------------------------------------------- abas e eventos
function irPara(aba) {
  S.aba = aba;
  document.querySelectorAll('.aba').forEach((s) => s.classList.toggle('ativa', s.id === 'aba-' + aba));
  document.querySelectorAll('.nav button').forEach((b) => b.classList.toggle('on', b.dataset.aba === aba));
  if (aba === 'mapa') { renderMapa(); reouvir(); reouvirVivo(); reouvirChat(); garantirMapa().then(() => { if (S.mapa) { S.mapa.resize(); desenharRota(); desenharVivo(); } }); }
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
  S.origem = origemPadrao();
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
  const b = ev.target.closest('[data-acao],[data-sentido],[data-dia],[data-origem],[data-aba],[data-folga],.bus');
  if (!b) return;
  if (b.dataset.folga !== undefined) {
    const d = Number(b.dataset.folga);
    let f = S.folgasEdit || [];
    f = f.includes(d) ? f.filter((x) => x !== d) : [...f, d].slice(-2); // marcar um 3º troca o mais antigo
    S.folgasEdit = f;
    document.querySelectorAll('[data-folga]').forEach((x) => { const on = f.includes(Number(x.dataset.folga)); x.classList.toggle('folga', on); x.setAttribute('aria-pressed', on); });
    $('folgas-txt').innerHTML = textoFolgasEdit();
    return;
  }
  if (b.dataset.aba) { S.admSug = null; if (S.admTraj) { limparTrajetosMapa(); S.admTraj = null; } if (S.escolhendo) { S.escolhendo = false; S.escolhaModo = null; S.escolhendoChave = null; document.body.classList.remove('escolhendo'); soltarMapa(); } irPara(b.dataset.aba); return; }
  if (b.dataset.sentido) {
    S.sentido = b.dataset.sentido; S.sel = null;
    S.origem = origemPadrao();
    if (S.turno) S.horaMin = L.paraMin(S.sentido === 'Ida' ? S.turno.entrada : S.turno.saida);
    renderTudo(); return;
  }
  if (b.dataset.dia !== undefined) { S.data = L.maisDias(L.soDia(new Date()), Number(b.dataset.dia)); S.sel = null; renderTudo(); return; }
  if (b.dataset.origem) {
    S.origem = b.dataset.origem; S.sel = null;
    if (S.origem === 'gps' && S.gpsEstado !== 'ok') pegarGPS(); else renderTudo();
    if (S.aba === 'mapa') renderMapa();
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
    case 'avisar': if (it) { selecionar(it); await fixar(); const s = itemSelecionado(); await avisarUmaVez(s); renderResultado(); } break;
    case 'ver-mapa': if (it) { selecionar(it); fixar(); irPara('mapa'); } break;
    case 'zap': if (it) zap(mensagem(it.o, it.parada ? it.parada.nome : null)); break;
    case 'trocar': if (it) { selecionar(it); renderMapa(); reouvir(); } break;
    case 'escolher-parada': abrirEscolha(null); break;
    case 'mp-aqui': {
      const g = await pegarGPS(true);
      if (!g) { toast('Não consegui sua localização. Ligue o GPS.'); break; }
      S.mpLugar = g;
      if (S.mapa && S.mapaPronto) S.mapa.jumpTo({ center: [g.lng, g.lat], zoom: 17 }); else renderFolhaEscolha();
      break;
    }
    case 'mp-salvar':
      if (S.escolhaModo === 'casa') await salvarCasaNoMapa();
      else if (S.escolhaModo === 'ponto') salvarPontoAdmin();
      else if (S.escolhendoChave) await salvarParadaOnibus(); else await salvarMinhaParada();
      break;
    case 'casa-mapa': abrirEscolha(null, 'casa', S.casa); break;
    case 'ponto-onibus': await escolherPontoOnibus(b.dataset.nome); break;
    case 'ponto-auto': await escolherPontoOnibus(null); break;
    case 'ponto-mapa': { const s2 = itemSelecionado(); if (s2) abrirEscolha(chaveOnibus(s2.o)); break; }
    case 'chegou': await chegou(); break;
    case 'portao-entrar': await entrarComCodigo(); break;
    case 'portao-admin': await verificarAdmin(); break;
    case 'portao-copiar': copiarId(); break;
    case 'cod-gerar': await gerarCodigo(); break;
    case 'cod-zap': if (S.codigoNovo) zap(textoCodigo(S.codigoNovo)); break;
    case 'cod-apagar': await apagarCod(b.dataset.c); break;
    case 'cod-tirar': await tirarAcessoDe(b.dataset.u, b.dataset.c); break;
    case 'cod-atualizar': S.codigos = null; abrirAjustes(); break;
    case 'er-abrir': abrirReporte(null); break;
    case 'embarquei': await embarquei(b.dataset.o === 'fixo' ? 'fixo' : 'sel'); break;
    case 'comp-sim': fecharAjustes(); await iniciarCompartilhar(false); break;
    case 'comp-nao': fecharAjustes(); toast('Ok. Você pode compartilhar depois pelo cartão azul.'); break;
    case 'comp-pedir': pedirCompartilhar(); break;
    case 'comp-parar': await pararCompartilhar('Parei de compartilhar sua localização.'); break;
    case 'fixo-mapa': if (S.fixo) { S.sel = { chave: S.fixo.chave, parada: S.fixo.parada, data: L.soDia(new Date()) }; irPara('mapa'); } break;
    case 'fixo-sair': await soltarFixo(); renderResultado(); toast('Ok, tirei o ônibus do topo.'); break;
    case 'fixo-perdi': await soltarFixo(); renderResultado(); break;
    case 'tour-prox': proximoPasso(); break;
    case 'tour-fim': await fimTutorial(); break;
    case 'tutorial': abrirTutorial(); break;
    case 'alerta-vi': fecharAlerta(false); break;
    case 'alerta-mapa': fecharAlerta(true); break;
    case 'su-testar': {
      const s5 = itemSelecionado() || (S.resultado && S.resultado.itens[0]);
      fecharAjustes();
      mostrarAlertaGrande(s5 ? { chave: chaveOnibus(s5.o), parada: s5.parada ? s5.parada.nome : null, titulo: 'Teste do aviso' } : { titulo: 'Teste do aviso', texto: 'Assim vai aparecer o aviso do seu ônibus.' });
      break;
    }
    case 'su-permitir': AvisoForte.abrirPermissaoTelaCheia().catch(() => {}); break;
    case 'su-acess': AvisoForte.abrirAcessibilidade().catch(() => {}); break;
    case 'novidades-ok': await pref.set('novidadesVistas', NOVIDADES.id); fecharAjustes(); break;
    case 'novidades-acess': await pref.set('novidadesVistas', NOVIDADES.id); abrirAjustes(); setTimeout(() => { const e = $('su-ativo'); if (e) e.scrollIntoView({ block: 'center' }); }, 100); break;
    case 'tour-surdo': await mudarSurdo('ativo', true); fecharAjustes(); proximoPasso(); break;
    case 'instalar-fechar': S.instalarFechado = true; await pref.set('instalarFechado', true); renderResultado(); break;
    case 'adm-abrir': S.rasc = null; S.trajs = null; S.esperas = null; abrirAdmin('onibus'); break;
    case 'adm-fechar': if (mudancas()) toast('O rascunho fica guardado até você publicar ou descartar.'); fecharAdmin(); break;
    case 'adm-aba': S.admAba = b.dataset.a; S.admBusca = ''; S.admEdit = null; renderAdmin(); break;
    case 'adm-onibus': { const o = dadosRasc().onibus.find((x) => x.id === b.dataset.id); if (o) { const { editado, ponto0, ...c } = o; S.admEdit = JSON.parse(JSON.stringify(c)); renderAdmin(); $('adm-corpo').scrollTop = 0; } break; }
    case 'adm-novo': S.admEdit = { novo: true, id: 'N' + Date.now().toString(36), sentido: 'Ida', saida: '', chegada: '', dias: 'Seg a Sex', regiao: 'Vitória de Santo Antão', paradas: [], porta: false, nota: '' }; renderAdmin(); break;
    case 'ae-subir': case 'ae-descer': { lerFormOnibus(); const i = Number(b.dataset.i), j = b.dataset.acao === 'ae-subir' ? i - 1 : i + 1; const pp = S.admEdit.paradas; [pp[i], pp[j]] = [pp[j], pp[i]]; renderAdmin(); break; }
    case 'ae-tirar': lerFormOnibus(); S.admEdit.paradas.splice(Number(b.dataset.i), 1); renderAdmin(); break;
    case 'ae-add': { lerFormOnibus(); const v = $('ae-add').value; if (!v) { toast('Escolha o ponto na lista.'); break; } S.admEdit.paradas.push(v); renderAdmin(); break; }
    case 'ae-sem-caminho': lerFormOnibus(); delete S.admEdit.caminho; delete S.admEdit.tempos; renderAdmin(); break;
    case 'ae-salvar': salvarFormOnibus(); break;
    case 'ae-voltar': S.admEdit = null; renderAdmin(); break;
    case 'ae-apagar': rascunho().onibus[S.admEdit.id] = null; S.admEdit = null; renderAdmin(); toast('Ônibus apagado no rascunho.'); break;
    case 'adm-ponto': { const nm = b.dataset.nome; const p0 = dadosRasc().pontos[nm]; S.admPonto = { nome: nm }; abrirEscolha(null, 'ponto', p0); break; }
    case 'adm-ponto-novo': S.admPonto = { nome: null }; abrirEscolha(null, 'ponto', S.gps); break;
    case 'adm-ponto-apagar': apagarPontoAdmin(); break;
    case 'adm-publicar': await publicarRotas(); break;
    case 'adm-descartar': S.rasc = null; renderAdmin(); toast('Rascunho descartado.'); break;
    case 'adm-desfazer':
      try { await Sinal.desfazerPatch(); S.patch = null; await pref.set('patch', null); await buscarPatch(); S.rasc = null; aplicarDados(); renderAdmin(); toast('Voltei para a versão anterior das rotas.'); }
      catch { toast('Não consegui desfazer. Confira a internet.'); }
      break;
    case 'adm-traj': abrirTrajeto(b.dataset.chave); break;
    case 'adm-trajs-recarregar': S.trajs = null; renderAdmin(); break;
    case 'traj-usar': await usarTrajeto(); break;
    case 'aguardando': await enviarAguardando(); break;
    case 'push-web': await ligarPushWeb(); break;
    case 'adm-sug': abrirSugestao(b.dataset.ponto); break;
    case 'sug-usar': await usarSugestao(); break;
    case 'sug-apagar': await apagarSugestoesDe(S.admSug); break;
    case 'sug-voltar': voltarDaSugestao(); break;
    case 'adm-sugs-recarregar': S.esperas = null; renderAdmin(); break;
    case 'traj-voltar': voltarDoTrajeto(); break;
    case 'traj-apagar': await apagarTrajetosDe(S.admTraj); break;
    case 'chat-abrir': { const s4 = itemSelecionado(); if (s4) abrirChat(chaveOnibus(s4.o)); break; }
    case 'chat-fechar': fecharChat(); break;
    case 'chat-enviar': await enviarChat(); break;
    case 'msg-menu': menuMensagem(b.dataset.id); break;
    case 'msg-apagar': case 'msg-denunciar': case 'msg-bloquear': await acaoMensagem(b.dataset.acao, b.dataset.id); break;
    case 'procurar-atualizacao': toast('Procurando…'); await procurarAtualizacao(true); break;
    case 'versao-agora':
      if (b.dataset.v === 'web') { S.recarregando = true; location.reload(); break; }
      fecharAjustes(); abrirLink(LINK_APP); toast('Baixando… depois abra o arquivo e toque em Atualizar.'); break;
    case 'versao-depois': await pref.set('versaoAdiada', { v: b.dataset.v, quando: Date.now() }); fecharAjustes(); toast('Tudo bem. Lembro de novo mais tarde.'); break;
    case 'baixar-app': abrirLink(LINK_APP); toast('Baixando… depois abra o arquivo e toque em Atualizar.'); break;
    case 'er-onibus': { const s3 = itemSelecionado(); abrirReporte(s3 ? { chave: chaveOnibus(s3.o), texto: `${s3.o.sentido} das ${s3.o.saida}`, ponto: s3.parada ? s3.parada.nome : '' } : null); break; }
    case 'er-enviar': await enviarReporte(); break;
    case 'er-voltar': abrirAjustes(); break;
    case 'erro-ok': await mudarErro(b.dataset.id, 'resolvido'); break;
    case 'erro-apagar': await mudarErro(b.dataset.id, null); break;
    case 'erros-atualizar': S.erros = null; abrirAjustes(); break;
    case 'mp-cancelar': sairEscolha(); break;
    case 'mp-apagar': await apagarMinhaParada(); break;
    case 'vou': break;
    case 'sinalizar': await sinalizar(); break;
    case 'som-padrao': await escolherSom('padrao'); break;
    case 'som-alarme': await escolherSom('alarme'); break;
    case 'som-arquivo': await escolherSom('arquivo'); break;
    case 'som-ouvir': try { await SomAviso.tocar({ uri: (S.cfg.som && S.cfg.som.uri) || '' }); } catch (e) { toast((e && e.message) || 'Não consegui tocar o som.'); } break;
    case 'escala-igual': S.turno = { ...S.turno, salvoEm: new Date().toISOString() }; await pref.set('turno', S.turno); renderForm(); toast('Ok, folgas mantidas. Pergunto de novo em 6 meses.'); break;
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
      const f = S.folgasEdit || [];
      if (f.length !== 2) { toast('Marque os 2 dias de folga antes de salvar.'); break; }
      S.turno = { entrada: $('aj-entrada').value || '07:00', saida: $('aj-saida').value || '16:48', folgas: [...f], salvoEm: new Date().toISOString() };
      await pref.set('turno', S.turno); aplicarTurno(); fecharAjustes(); renderTudo(); await reagendarTudo();
      toast(`Turno salvo · ${L.folgasTexto(S.turno)}.`); break;
    }
    case 'apagar-turno': S.turno = null; await pref.set('turno', null); fecharAjustes(); renderTudo(); break;
    case 'salvar-cfg': {
      S.cfg = { ...S.cfg, aviso: Number($('aj-aviso').value), maxKm: Number($('aj-km').value), janela: Number($('aj-janela').value) };
      await pref.set('cfg', S.cfg); await reagendarFavoritos(); fecharAjustes(); renderTudo(); toast('Ajustes salvos.'); break;
    }
    case 'atualizar': await atualizarDados(true); if (ajustesAbertos()) abrirAjustes(); break;
    case 'zap-app': zap(`🚌 Rotas Mr: horários e pontos dos ônibus da MR até a MBRF, com aviso antes de o ônibus passar.\n${LINKS_TEXTO}`); break;
    default: break;
  }
}

function ligarEventos() {
  document.addEventListener('click', aoClicar);
  document.addEventListener('input', (ev) => {
    if (ev.target.id === 'adm-busca') { S.admBusca = ev.target.value; const pos = ev.target.selectionStart; renderAdmin(); const i = $('adm-busca'); if (i) { i.focus(); i.setSelectionRange(pos, pos); } }
  });
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && ev.target.id === 'chat-texto') { ev.preventDefault(); enviarChat(); } });
  document.addEventListener('input', (ev) => { if (ev.target.id === 'mp-nome') S.mpNome = ev.target.value; });
  document.addEventListener('change', async (ev) => {
    const t = ev.target;
    if (t.id === 'hora' && t.value) { S.horaMin = L.paraMin(t.value); S.sel = null; renderResultado(); }
    if (t.id === 'data' && t.value) { const [y, m, d] = t.value.split('-').map(Number); S.data = new Date(y, m - 1, d); S.sel = null; renderTudo(); }
    if (t.dataset && t.dataset.acao === 'fav-avisar') { const f = S.favs[Number(t.dataset.f)]; if (f) await alternarFav(f.chave, f.parada, t.checked); }
    if (t.dataset && t.dataset.acao === 'vou') { const s = itemSelecionado(); if (s) await alternarVou(chaveOnibus(s.o), t.checked); }
    if (t.id === 'su-ativo') await mudarSurdo('ativo', t.checked);
    if (t.id === 'su-vibrar') await mudarSurdo('vibrar', t.checked);
    if (t.id === 'su-tela') await mudarSurdo('telaCheia', t.checked);
    if (t.id === 'su-contagem') await mudarSurdo('contagem', t.checked);
    if (t.id === 'tour-ok' && S.tour) { S.tour.aceite = t.checked; mostrarPasso(); }
    if (t.id === 'aj-nome') { S.nome = t.value.trim().slice(0, 40); await pref.set('nome', S.nome); toast(S.nome ? `Seus sinais vão aparecer como ${S.nome}.` : 'Seus sinais vão aparecer como "um colega".'); }
  });
  $('ajustes').addEventListener('click', (ev) => { if (ev.target.id === 'ajustes') fecharAjustes(); });
  if (NATIVO) {
    App.addListener('backButton', () => {
      if (!$('alerta').hidden) fecharAlerta(false);
      else if (!$('portao').hidden) App.exitApp();
      else if (!$('chat').hidden) fecharChat();
      else if (!$('admin').hidden) { if (S.admEdit) { S.admEdit = null; renderAdmin(); } else fecharAdmin(); }
      else if (S.admTraj) voltarDoTrajeto();
      else if (S.admSug) voltarDaSugestao();
      else if (!$('tour').hidden) { if (S.tour && !PASSOS[S.tour.i].aviso) fimTutorial(); }
      else if (!$('ajustes').hidden) fecharAjustes();
      else if (S.escolhendo) sairEscolha();
      else if (S.aba !== 'inicio') irPara('inicio');
      else App.exitApp();
    });
    App.addListener('resume', aoVoltar);
    AvisoForte.addListener('aviso', (a) => mostrarAlertaGrande(a));
    LocalNotifications.addListener('localNotificationActionPerformed', (a) => {
      const ex = (a.notification && a.notification.extra) || {};
      if (ex.chave && acharOnibus(ex.chave)) {
        const o = acharOnibus(ex.chave);
        S.sentido = o.sentido; S.sel = { chave: ex.chave, parada: ex.parada || null, data: L.soDia(new Date()) };
        irPara('lembretes');
      }
    });
  }
  // versão web (iPhone): voltar para o app = trazer a aba do navegador para a frente
  if (!NATIVO) document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') aoVoltar(); });
  setInterval(() => {
    if (S.aba === 'mapa' && !S.escolhendo) { renderMapa(); desenharVivo(); }
    if (S.aba === 'lembretes') renderLembretes();
    if (S.aba === 'inicio' && (S.fixo || surdo())) renderResultado();
    reouvir(); reouvirVivo(); reouvirChat();
  }, 30000);
}

async function conferirVersao(espera = 0) {
  if (S.swReg) S.swReg.update().catch(() => {});
  if (!NATIVO) return;
  if (S.versaoNova) { avisarVersaoNova(S.versaoNova); return; }
  if (Date.now() - (await pref.get('ultimaChecagem', 0)) > 3600000) setTimeout(() => procurarAtualizacao(false), espera);
}
function aoVoltar() {
  verAvisoAberto();
  conferirVersao(1500);
  if (!S.gps || Date.now() - S.gps.quando > 5 * 60000) pegarGPS();
  renderTudo(); atualizarDados(); reouvir(); reouvirVivo(); reouvirChat();
  if (S.acesso) { buscarPatch(); enviarPendentes(); }
}
async function iniciar() {
  ligarEventos();
  if (NATIVO) {
    try { await SystemBars.setStyle({ style: SystemBarsStyle.Dark, bar: SystemBarType.StatusBar }); } catch { /* ok */ }
    try { await SystemBars.setStyle({ style: SystemBarsStyle.Light, bar: SystemBarType.NavigationBar }); } catch { /* ok */ }
    try { const info = await App.getInfo(); S.versaoApp = info.version; } catch { /* ok */ }
  }
  S.minha = await pref.get('minha', null);
  S.paradasProprias = await pref.get('paradasProprias', []);
  S.paradaOnibus = await pref.get('paradaOnibus', {});
  S.ultimaChegada = await pref.get('ultimaChegada', {});
  S.acesso = await pref.get('acesso', false);
  S.errosPendentes = await pref.get('errosPendentes', []);
  S.fixo = await pref.get('fixo', null);
  if (S.fixo && S.fixo.dia !== L.chaveDia(new Date())) { S.fixo = null; await pref.set('fixo', null); }
  S.compSalvo = await pref.get('comp', null);
  S.lidas = await pref.get('lidas', {});
  S.instalarFechado = await pref.get('instalarFechado', false);
  prepararAtualizacaoWeb();
  if (Sinal.ATIVO && !S.acesso) mostrarPortao();
  await carregarDados();
  if (!S.dados) { $('resultado').innerHTML = '<div class="vazio">Não consegui abrir os horários. Feche e abra o app de novo.</div>'; return; }
  S.casa = await pref.get('casa', null);
  S.turno = await pref.get('turno', null);
  S.cfg = { ...S.cfg, ...(await pref.get('cfg', {})) };
  S.favs = await pref.get('favs', []);
  S.lembretes = (await pref.get('lembretes', [])).filter((l) => new Date(l.base) > new Date());
  S.nome = await pref.get('nome', '');
  S.vou = await pref.get('vou', []);
  aplicarTurno();
  renderTudo();
  await prepararAvisos();
  pegarGPS();
  reagendarFavoritos();
  atualizarDados();
  if ((S.acesso || !Sinal.ATIVO) && !(await pref.get('tutorialVisto', false))) setTimeout(abrirTutorial, 800);
  else if (S.acesso || !Sinal.ATIVO) setTimeout(verNovidades, 1500);
  verAvisoAberto();
  conferirVersao(3000);
  if (Sinal.ATIVO) {
    Sinal.iniciar().then(() => {
      if (!S.acesso) return;
      conferirAcesso(); reouvir(); reouvirVivo(); reouvirChat(); enviarPendentes();
      Sinal.limparChatsVencidos().catch(() => {});
      prepararPush();
      buscarPatch(); enviarTrajetosPendentes();
      if (S.compSalvo && S.fixo && S.fixo.embarcado && S.compSalvo.chave === S.fixo.chave && Date.now() - S.compSalvo.desde < 2 * 3600000) iniciarCompartilhar(true); if (S.vou.length) Sinal.salvarVou(S.vou).catch(() => {});
    }).catch(() => { S.sinalErro = true; });
  }
}

iniciar();
