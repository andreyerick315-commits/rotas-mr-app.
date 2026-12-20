// Vai e Volta — telas e integração com o celular (GPS, avisos, links).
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
// Nome do app nas telas, avisos e mensagens. Os nomes internos (pacote do Android, projeto do Firebase,
// endereço do GitHub) continuam os mesmos para não quebrar quem já instalou.
const NOME_APP = 'Vai e Volta';
const LINK_APP = 'https://github.com/andreyerick315-commits/rotas-mr-app./releases/latest/download/VaiEVolta.apk';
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
const ID_COM0 = 80000; // comunicados do administrador: 80000–89999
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
  conf: null, comunicados: [], comVistos: [], comFechados: [], admSec: 'geral', ajSec: null,
};

// ---------------------------------------------------------------- utilidades
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const DIAS_SEM = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const cap = (t) => (t ? t[0].toUpperCase() + t.slice(1) : t);
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
// Destino das idas e origem das voltas (a empresa). O administrador pode mudar o nome e o lugar.
const DEST = () => (S.dados && S.dados.brf && S.dados.brf.nome) || 'MBRF';
// Funções que o administrador pode desligar (Administração → Funções e textos). Sem ajuste salvo, tudo ligado.
const FUNCOES = [
  ['chat', 'Chat do ônibus', 'Conversa de quem marcou "Vou pegar" no mesmo ônibus.'],
  ['aoVivo', 'Estou no ônibus (ao vivo)', 'Quem está no ônibus mostra aos colegas onde ele está.'],
  ['chegou', 'Chegou! e horário real', 'Grava a hora em que o ônibus parou no ponto e mostra a média.'],
  ['sinalizar', 'Sinalizar onde ele está', 'Aviso rápido de dentro do ônibus.'],
  ['aguardando', 'Estou aguardando no ponto', 'Ajuda a corrigir o lugar dos pontos.'],
  ['reportar', 'Reportar um problema', 'Formulário de erros e sugestões.'],
];
const liga = (k) => !(S.conf && S.conf.funcoes && S.conf.funcoes[k] === false);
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
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  seta: '<path d="M9 6l6 6-6 6"/>',
  voltar: '<path d="M15 5l-7 7 7 7"/>',
  pessoa: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0116 0"/>',
  megafone: '<path d="M3 10v4a1 1 0 001 1h3l6 4V5L7 9H4a1 1 0 00-1 1z"/><path d="M16.5 8.5a5 5 0 010 7M19 6a8.5 8.5 0 010 12"/>',
  calendario: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  chat: '<path d="M20 12a8 8 0 01-11.6 7.1L4 20l1.1-4.4A8 8 0 1120 12z"/>',
  editar: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M14 6l4 4"/>',
  mais: '<path d="M12 5v14M5 12h14"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7"/>',
  alerta: '<path d="M12 3.5l9.5 17h-19z"/><path d="M12 10v4.5M12 17.5v.5"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>',
  ouvido: '<path d="M7 10a5 5 0 1110 0c0 2.6-1.6 3.6-2.6 4.8-.9 1-1 2.2-1.9 3.4A2.6 2.6 0 018 17"/><path d="M10 10a2 2 0 014 0"/>',
  compartilhar: '<circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="M8.2 10.8l7.6-4.4M8.2 13.2l7.6 4.4"/>',
  ajuda: '<circle cx="12" cy="12" r="9"/><path d="M9.6 9.4a2.5 2.5 0 014.8.9c0 1.7-2.4 2.1-2.4 3.7M12 17v.5"/>',
  onibus: '<rect x="5" y="3" width="14" height="15" rx="3"/><path d="M5 11h14M8 18v2M16 18v2"/><circle cx="8.5" cy="14.5" r="1"/><circle cx="15.5" cy="14.5" r="1"/>',
  painel: '<rect x="3" y="3" width="8" height="8" rx="2"/><rect x="13" y="3" width="8" height="5" rx="2"/><rect x="13" y="10" width="8" height="11" rx="2"/><rect x="3" y="13" width="8" height="8" rx="2"/>',
  ajustes: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  aovivo: '<circle cx="12" cy="12" r="2"/><path d="M8.5 8.5a5 5 0 000 7M15.5 8.5a5 5 0 010 7M5.6 5.6a9 9 0 000 12.8M18.4 5.6a9 9 0 010 12.8"/>',
  enviar: '<path d="M4 12l16-8-6 16-2.5-6.5z"/>',
};
const icone = (n, cls = '') => `<svg class="ic ${cls}" viewBox="0 0 24 24" aria-hidden="true">${IC[n]}</svg>`;

// ---------------------------------------------------------------- dados
function valido(d) { return d && Array.isArray(d.onibus) && d.pontos && d.brf && d.versao; }
async function carregarDados() {
  const cache = await pref.get('dados', null);
  let base = null;
  try { base = await (await fetch('dados.json')).json(); } catch { /* sem cópia */ }
  // a mais nova ganha; empate: a que veio dentro do app (pode ter textos corrigidos na mesma versão de horários)
  const ok = [cache, base].filter(valido).sort((a, b) => (a.versao < b.versao ? 1 : a.versao > b.versao ? -1 : a === base ? -1 : 1));
  S.planilha = ok[0] || null;
  S.patch = await pref.get('patch', null);
  aplicarDados();
}
// dadosBase = planilha + edições publicadas pelo administrador (rotas/patch no Firebase).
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
// Folha "De onde você sai" (ida) / "Para onde você vai" (volta): escolhe a origem e mostra o GPS.
function renderLugar() {
  renderFiltro();
  const el = $('campo-lugar'); if (!el) return;
  const ida = S.sentido === 'Ida';
  const gps = {
    nada: 'Usa o GPS do celular', buscando: 'Procurando sua localização…',
    ok: S.gps ? `Perto de ${esc(perto(S.gps))}, precisão de ${Math.round(S.gps.prec || 0)} m` : 'Usa o GPS do celular',
    negado: 'O app está sem permissão de localização', desligado: 'A localização do celular está desligada', erro: 'Não consegui pegar sua localização',
  }[S.gpsEstado] || '';
  const op = (k, ic, titulo, sub, ok = true) => `<button class="opcao ${S.origem === k ? 'on' : ''}" data-origem="${k}" ${ok ? '' : 'disabled'} aria-pressed="${S.origem === k}">
    <span class="opcao-ic">${icone(ic)}</span><span class="opcao-tx"><b>${titulo}</b><small>${sub}</small></span><span class="radio" aria-hidden="true"></span></button>`;
  el.innerHTML = `${op('gps', 'alvo', 'Onde estou agora', gps)}
    ${op('minha', 'pin', 'Minha parada', S.minha ? esc(nomeMinha()) : 'Ainda não marcada', !!S.minha)}
    ${op('casa', 'casa', 'Minha casa', S.casa ? `Perto de ${esc(perto(S.casa))}` : 'Ainda não salva', !!S.casa)}
    ${['negado', 'desligado', 'erro'].includes(S.gpsEstado) ? `<button class="btn claro" data-acao="gps">${icone('alvo')}Tentar a localização de novo</button>` : ''}
    <div class="botoes">
      <button class="btn claro" data-acao="escolher-parada">${icone('pin')}${S.minha ? 'Mudar a parada' : 'Marcar parada'}</button>
      <button class="btn claro" data-acao="casa-mapa">${icone('casa')}${S.casa ? 'Mudar a casa' : 'Marcar casa'}</button>
    </div>
    <p class="mini">${ida ? 'Na ida, o app procura os pontos perto daqui.' : 'Na volta, o app procura onde você desce perto daqui.'} Use a Minha parada para um lugar fora da lista de pontos.</p>`;
}
function abrirOrigem() {
  const t = S.sentido === 'Ida' ? 'De onde você sai' : 'Para onde você vai';
  S.origemAberta = true;
  $('ajustes').innerHTML = `<div class="painel" role="dialog" aria-label="${t}">
    <div class="cab"><h2>${t}</h2><button class="ic-btn" data-acao="fechar" aria-label="Fechar">${icone('x')}</button></div>
    <div id="campo-lugar"></div></div>`;
  $('ajustes').hidden = false;
  renderLugar();
}
const saudacao = () => {
  const h = new Date().getHours();
  const s = h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
  return S.nome ? `${s}, ${S.nome.split(' ')[0]}` : s;
};
// Resumo da busca: de onde, a que horas e em que dia. Cada linha muda com um toque.
function renderFiltro() {
  const el = $('filtro'); if (!el || !S.dados) return;
  if (!el.firstChild) el.innerHTML = '<div id="filtro-origem"></div><div id="filtro-quando"></div><div id="filtro-dica"></div>';
  const ida = S.sentido === 'Ida';
  const usaGps = S.origem === 'gps' || (S.origem === 'casa' && !S.casa) || (S.origem === 'minha' && !S.minha);
  const sub = usaGps
    ? ({ nada: 'Toque para usar a localização', buscando: 'Procurando você…', ok: S.gps ? `perto de ${esc(perto(S.gps))}` : '', negado: 'Sem permissão de localização', desligado: 'Localização desligada', erro: 'Não achei sua localização' }[S.gpsEstado] || '')
    : S.origem === 'minha' ? esc(nomeMinha()) : `perto de ${esc(perto(S.casa))}`;
  const titulo = usaGps ? 'Onde estou agora' : S.origem === 'minha' ? 'Minha parada' : 'Minha casa';
  $('filtro-origem').innerHTML = `<button class="filtro-lin" data-acao="origem">
      <span class="filtro-ic">${icone(usaGps ? 'alvo' : S.origem === 'minha' ? 'pin' : 'casa')}</span>
      <span class="filtro-tx"><small>${ida ? 'Saindo de' : 'Indo para'}</small><b>${titulo}</b>${sub ? `<em>${sub}</em>` : ''}</span>
      <span class="seta">${icone('seta')}</span></button>`;
  // não redesenha a hora enquanto a pessoa está escolhendo (o seletor do celular fica aberto em cima dela)
  const foco = document.activeElement && ['hora', 'data'].includes(document.activeElement.id);
  if (!foco) {
    const dif = Math.round((S.data - L.soDia(new Date())) / 86400000);
    const outro = dif < 0 || dif > 1;
    $('filtro-quando').innerHTML = `<div class="filtro-lin quando">
      <span class="filtro-ic">${icone('relogio')}</span>
      <label class="filtro-tx"><small>${ida ? `Chegar em ${esc(DEST())} até` : `Saio de ${esc(DEST())} às`}</small><input id="hora" type="time" step="300" value="${L.hhmm(S.horaMin)}"></label>
      <div class="dias" role="group" aria-label="Dia">
        <button data-dia="0" class="${dif === 0 ? 'on' : ''}" aria-pressed="${dif === 0}">Hoje</button>
        <button data-dia="1" class="${dif === 1 ? 'on' : ''}" aria-pressed="${dif === 1}">Amanhã</button>
        <label class="outro ${outro ? 'on' : ''}">${outro ? esc(cap(nomeDia(S.data))) : `${icone('calendario')}Outro dia`}<input id="data" type="date" value="${L.chaveDia(S.data)}" aria-label="Escolher outro dia"></label>
      </div></div>`;
  }
  const t = S.turno;
  let dica = '';
  if (t && L.escalaVencida(t)) dica = '<div class="dica">Faz 6 meses que você salvou suas folgas. A escala mudou? <button class="link" data-acao="perfil-turno">Conferir</button> · <button class="link" data-acao="escala-igual">Continua igual</button></div>';
  else if (t && !L.folgasDoTurno(t)) dica = '<div class="dica">Escolha seus 2 dias de folga para o app não marcar aviso neles. <button class="link" data-acao="perfil-turno">Escolher</button></div>';
  else if (!t) dica = '<div class="dica leve">Salve seu turno e o app já abre no ônibus certo. <button class="link" data-acao="perfil-turno">Salvar meu turno</button></div>';
  const doTurno = t ? L.padraoDoTurno(t, new Date(), S.dados) : null;
  const foraDoTurno = doTurno && (doTurno.sentido !== S.sentido || doTurno.horaMin !== S.horaMin || L.chaveDia(doTurno.data) !== L.chaveDia(S.data));
  $('filtro-dica').innerHTML = (foraDoTurno ? `<button class="turno-volta" data-acao="usar-turno">${icone('relogio')}Voltar para o meu turno (${esc(t.entrada)} às ${esc(t.saida)})</button>` : '') + dica;
}
function renderForm() {
  document.querySelectorAll('[data-sentido]').forEach((b) => { const on = b.dataset.sentido === S.sentido; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
  const ir = document.querySelector('[data-sentido=Ida]'); if (ir) ir.textContent = `Ir para ${DEST()}`;
  const ola = $('ola'); if (ola) ola.textContent = saudacao();
  renderFiltro();
}

function bannerDia() {
  const f = L.feriadoDe(S.dados, S.data);
  if (!f) return '';
  if (f.tipo === 'feriado') return `<div class="faixa feriado"><b>${esc(cap(nomeDia(S.data)))}: ${esc(f.nome)}.</b> As rotas de segunda a sexta e de segunda a sábado não rodam em feriado.</div>`;
  return `<div class="faixa facultativo"><b>${esc(f.nome)}</b> é ponto facultativo: os horários podem mudar. Confirme antes de sair.</div>`;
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
const distCurta = (km) => String(L.distTexto(km)).split(' ·')[0];

// O ônibus que importa agora, no letreiro do topo: o que a pessoa está dentro, o que acabou de passar, ou o 1º da busca.
function painelProximo(r) {
  const fixo = blocoFixo(); if (fixo) return { html: fixo, usou: false };
  if (!lugarAtual()) {
    const volta = S.sentido === 'Volta' && !S.casa;
    return { usou: false, html: `<div class="prox vazio-prox"><p class="prox-tit">${volta ? 'Para onde você vai?' : 'Onde você está?'}</p>
      <p class="prox-txt">${volta ? 'Salve a sua casa ou use a localização para ver o ônibus de volta.' : S.gpsEstado === 'buscando' ? 'Procurando sua localização…' : 'Use a localização do celular ou marque a sua parada para ver o seu ônibus.'}</p>
      <div class="prox-bt"><button class="btn turq" data-acao="gps">${icone('alvo')}Usar a localização</button>
        <button class="btn fantasma" data-acao="${volta ? 'casa-mapa' : 'escolher-parada'}">${icone(volta ? 'casa' : 'pin')}${volta ? 'Marcar casa' : 'Marcar parada'}</button></div></div>` };
  }
  if (!r || !r.itens.length) {
    const mp = r && r.maisPerto;
    const minha = S.origem === 'minha' && S.minha;
    return { usou: false, html: `<div class="prox vazio-prox"><p class="prox-tit">Nenhum ônibus ${minha ? 'passa na sua parada' : 'perto de você'} ${esc(nomeDia(S.data))}</p>
      <p class="prox-txt">${mp && mp.p && !minha ? `O ponto com ônibus mais perto é ${esc(mp.p.nome)}, a ${esc(distCurta(mp.dist))}. Hoje o app procura até ${String(S.cfg.maxKm).replace('.', ',')} km.` : 'Tente outro dia ou outro lugar.'}</p>
      <div class="prox-bt">${minha ? '<button class="btn fantasma" data-acao="escolher-parada">Mudar a parada</button>' : '<button class="btn fantasma" data-acao="perfil-busca">Andar mais até o ponto</button>'}</div></div>` };
  }
  return { usou: true, html: cartaoProximo(r.itens[0], 0, r.modo) };
}
function cartaoProximo(it, i, modo) {
  const o = it.o, ida = o.sentido === 'Ida', p = it.parada;
  const chave = chaveOnibus(o);
  const minAlvo = L.minutoDoAviso(o, p ? p.nome : null, S.dados);
  const quando = L.naHora(S.data, minAlvo);
  const falta = Math.round((quando - new Date()) / 60000);
  const hoje = L.chaveDia(S.data) === hojeChave();
  const hora = L.hhmm(minAlvo);
  const fav = S.favs.some((f) => f.chave === chave && f.parada === (p ? p.nome : null));
  const marcado = S.lembretes.some((l) => l.chave === chave && l.parada === (p ? p.nome : null) && new Date(l.base).getTime() === quando.getTime());
  let tit, num, sub = '';
  if (hoje && falta < 0) {
    tit = ida ? 'Seu ônibus já passou às' : 'Sua volta já saiu às';
    num = `<span class="hora-grande passou">${hora}</span>`;
  } else if (hoje && falta < 120) {
    tit = ida ? 'Seu ônibus passa em' : 'Sua volta sai em';
    num = `<span class="hora-grande">${falta < 60 ? `${falta}<small>min</small>` : esc(L.duracao(falta))}</span>`;
    sub = `às ${hora}`;
  } else {
    tit = hoje ? (ida ? 'Seu ônibus passa às' : 'Sua volta sai às') : `${cap(nomeDia(S.data))}, ${ida ? 'seu ônibus passa às' : 'sua volta sai às'}`;
    num = `<span class="hora-grande">${hora}</span>`;
    sub = hoje ? `daqui a ${L.duracao(falta)}` : '';
  }
  const onde = ida ? (p ? `no ponto <b>${esc(p.nome)}</b>` : 'porta a porta') : (p ? `desça no ponto <b>${esc(p.nome)}</b>${p.min != null ? ` por volta de ${L.hhmm(p.min)}` : ''}` : 'porta a porta');
  const linha = ida ? `Ônibus das ${o.saida}, chega em ${esc(DEST())} às ${o.chegada}` : `Ônibus das ${o.saida}${o.chegada ? `, termina por volta de ${o.chegada}` : ''}`;
  const avisos = [modo === 'perto' ? 'Fora do horário que você pediu: é o mais perto dele.' : '', it.aviso, o.nota].filter(Boolean).map((a) => `<p class="prox-aviso">${esc(a)}</p>`).join('');
  return `<div class="prox">
    <div class="prox-topo"><p class="prox-tit">${tit}</p>
      <button class="estrela ${fav ? 'on' : ''}" data-acao="fav" data-i="${i}" aria-pressed="${fav}" aria-label="${fav ? 'Tirar dos meus ônibus' : 'Salvar nos meus ônibus'}">${icone('estrela', fav ? 'cheia' : '')}</button></div>
    <div class="letreiro">${num}${sub ? `<span class="letreiro-sub">${sub}</span>` : ''}</div>
    <p class="prox-onde">${onde}</p>
    <p class="prox-linha">${linha}</p>
    ${p && ida ? `<span class="prox-a-pe">${icone('ape')}${esc(L.distTexto(it.dist))}</span>` : ''}
    ${linhaVivo(o, p)}${comunicadosDoOnibus(chave)}${avisos}
    <div class="prox-bt">
      ${hoje && falta < 0 ? `<button class="btn turq" data-acao="ver-amanha">${icone('calendario')}Ver o de amanhã</button>`
        : `<button class="btn turq" data-acao="avisar" data-i="${i}" ${marcado ? 'disabled' : ''}>${icone(marcado ? 'check' : 'sino')}${marcado ? 'Aviso marcado' : `Avisar ${S.cfg.aviso} min antes`}</button>`}
      <button class="btn fantasma" data-acao="ver-mapa" data-i="${i}">${icone('mapa')}Ver no mapa</button>
    </div></div>`;
}
// Linha da tabela de horários (toque abre no mapa).
function linhaOpcao(it, i) {
  const o = it.o, ida = o.sentido === 'Ida', p = it.parada;
  const hora = ida && p && p.min != null ? L.hhmm(p.min) : o.saida;
  const onde = ida ? (p ? esc(p.nome) : 'Porta a porta') : (p ? `Desce em ${esc(p.nome)}${p.min != null ? ` ~${L.hhmm(p.min)}` : ''}` : 'Porta a porta');
  const det = ida ? `Chega ${o.chegada}${p ? `, ${esc(distCurta(it.dist))} a pé` : ''}, ${esc(L.diasTexto(o))}` : `${cap(esc(L.relacaoTexto(it, o.sentido)))}, ${esc(L.diasTexto(o))}`;
  const avisos = [it.aviso, o.nota].filter(Boolean).map((a) => `<div class="aviso">${esc(a)}</div>`).join('');
  return `<div class="op" data-i="${i}" role="button" tabindex="0" aria-label="Ver no mapa: ${esc(hora)}, ${esc(p ? p.nome : 'porta a porta')}">
    <span class="op-h">${hora}</span>
    <span class="op-tx"><b>${onde}</b><small>${det}</small>${dicaPonto(it)}${linhaVivo(o, p)}${comunicadosDoOnibus(chaveOnibus(o))}${avisos}</span>
    <span class="seta">${icone('seta')}</span></div>`;
}
function renderResultado() {
  const el = $('resultado');
  if (!S.dados) return;
  const lugar = lugarAtual();
  let r = null;
  if (lugar) {
    // Na Minha parada: só os ônibus que passam nela (ou num ponto colado nela).
    const maxKm = S.origem === 'minha' && S.minha ? Math.min(S.cfg.maxKm, 0.35) : S.cfg.maxKm;
    r = L.buscar({ dados: S.dados, sentido: S.sentido, lugar, data: S.data, horaMin: S.horaMin, janela: S.cfg.janela, maxKm, preferida });
  }
  S.resultado = r;
  const topo = painelProximo(r);
  $('painel-proximo').innerHTML = topo.html;
  $('avisos-topo').innerHTML = blocoContagem() + blocoComunicados() + blocoInstalar() + blocoAtualizacao(true) + bannerDia();
  const outros = r ? r.itens.map((it, k) => ({ it, k })).filter((x) => !(topo.usou && x.k === 0)) : [];
  const ida = S.sentido === 'Ida';
  el.innerHTML = outros.length ? `<h2 class="sec">${topo.usou ? 'Outros horários' : 'Horários'}${r.modo === 'perto' ? ' perto do que você pediu' : ''}</h2>
    <div class="ops">${outros.map((x) => linhaOpcao(x.it, x.k)).join('')}</div>
    <p class="mini">${r.modo === 'ok' && r.total > 8 ? `Mostrando os 8 mais perto do seu horário, de ${r.total}. ` : ''}${ida ? `Ônibus que chegam em ${esc(DEST())} até ${L.duracao(S.cfg.janela)} antes do horário pedido.` : `Ônibus que saem até ${L.duracao(S.cfg.janela)} depois do horário pedido.`} A hora no ponto é estimada.</p>` : '';
  atualizarBadges();
}

// ---------------------------------------------------------------- Comunicados do administrador
// Ficam em rotas/avisos no Firebase. Aparecem no Início (os gerais), na aba Avisos (todos) e no ônibus a que se referem.
const ativosCom = () => L.comunicadosAtivos(S.comunicados);
const chavesMinhas = () => [...new Set([...S.favs.map((f) => f.chave), ...S.vou, S.fixo && S.fixo.chave, S.sel && S.sel.chave].filter(Boolean))];
const comServeAMim = (c) => L.comunicadoServe(c, { chaves: chavesMinhas() });
function rotuloChave(chave) {
  const o = S.dados ? acharOnibus(chave) : null;
  if (o) return `${o.sentido} das ${o.saida}`;
  const [sentido, saida] = String(chave).split('|');
  return saida ? `${sentido} das ${saida}` : chave;
}
const quandoCurto = (d) => `${nomeDia(d)} às ${hhmmDe(d)}`;
function cartaoComunicado(c, { fechar = false, adm = false } = {}) {
  const tipo = ['urgente', 'atencao'].includes(c.tipo) ? c.tipo : 'info';
  const para = !c.alvo || c.alvo === 'todos' ? '' : c.alvo === 'Ida' ? 'Para quem vai' : c.alvo === 'Volta' ? 'Para quem volta' : `Ônibus: ${rotuloChave(c.alvo)}`;
  const meta = [para, c.criado ? `Publicado ${quandoCurto(new Date(c.criado))}` : '', adm && c.ate ? `No ar até ${quandoCurto(new Date(c.ate))}` : ''].filter(Boolean).join('. ');
  return `<article class="com ${tipo}">
    <div class="com-tit">${icone(tipo === 'info' ? 'info' : 'alerta')}<b>${esc(c.titulo || 'Comunicado')}</b></div>
    ${c.texto ? `<p>${esc(c.texto)}</p>` : ''}${meta ? `<small>${esc(meta)}.</small>` : ''}
    ${fechar ? `<button class="ic-btn fechar" data-acao="com-fechar" data-id="${esc(c.id)}" aria-label="Esconder este comunicado">${icone('x')}</button>` : ''}
    ${adm ? `<div class="com-bt"><button class="link" data-acao="com-editar" data-id="${esc(c.id)}">Editar</button><button class="link perigo" data-acao="com-apagar" data-id="${esc(c.id)}">Apagar</button></div>` : ''}
  </article>`;
}
// No Início: os comunicados para todos e para o sentido escolhido (os de um ônibus aparecem no próprio ônibus).
function blocoComunicados() {
  const l = ativosCom().filter((c) => (!c.alvo || c.alvo === 'todos' || c.alvo === S.sentido) && !S.comFechados.includes(c.id));
  if (!l.length) return '';
  return l.slice(0, 2).map((c) => cartaoComunicado(c, { fechar: true })).join('')
    + (l.length > 2 ? `<button class="link" data-aba="lembretes">Ver mais ${plural(l.length - 2, 'comunicado', 'comunicados')}</button>` : '');
}
function comunicadosDoOnibus(chave) {
  return ativosCom().filter((c) => c.alvo === chave).map((c) => `<p class="com-inline ${['urgente', 'atencao'].includes(c.tipo) ? c.tipo : 'info'}">${c.tipo === 'info' ? '📣' : '⚠️'} <b>${esc(c.titulo || 'Comunicado')}</b>${c.texto ? `: ${esc(c.texto)}` : ''}</p>`).join('');
}
const naoVistos = () => ativosCom().filter((c) => !S.comVistos.includes(c.id)).length;
function atualizarBadges() {
  const n = naoVistos(); const b = $('badge-avisos');
  if (b) { b.hidden = !n; b.textContent = n > 9 ? '9+' : String(n); }
  const p = $('badge-perfil');
  if (p) { const k = S.versaoNova ? 1 : 0; p.hidden = !k; p.textContent = '1'; }
}
async function marcarComunicadosVistos() {
  const ids = ativosCom().map((c) => c.id);
  if (ids.every((id) => S.comVistos.includes(id))) return;
  S.comVistos = [...new Set([...S.comVistos, ...ids])].slice(-80);
  await pref.set('comVistos', S.comVistos); atualizarBadges();
}
async function receberComunicados(lista) {
  const antes = new Set((S.comunicados || []).map((c) => c.id));
  const primeira = !S.comCarregou; S.comCarregou = true;
  S.comunicados = Array.isArray(lista) ? lista : [];
  await pref.set('comunicados', S.comunicados);
  if (!primeira) {
    for (const c of ativosCom()) {
      if (antes.has(c.id) || !comServeAMim(c)) continue;
      if (document.hidden) {
        await agendar([{ nid: ID_COM0 + (Math.abs([...c.id].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) | 0, 7)) % 9999), chave: '', parada: '',
          quando: new Date(Date.now() + 1000).toISOString(), title: `📣 ${c.titulo || 'Comunicado'}`, body: c.texto || '' }]).catch(() => {});
      } else toast(`📣 ${c.titulo || 'Comunicado novo'}`);
    }
  }
  renderResultado();
  if (S.aba === 'lembretes') renderLembretes();
  if (S.aba === 'mapa' && !S.escolhendo) renderMapa();
  if (!$('admin').hidden && ['comunicados', 'geral'].includes(S.admSec)) renderAdmin();
}
// Ajustes do app feitos pelo administrador (funções ligadas e textos), em rotas/config.
function receberConfig(c) {
  S.conf = c && typeof c === 'object' ? c : null;
  pref.set('conf', S.conf);
  renderTudo();
}
let pararComunicados = null, pararConfig = null, ligandoExtras = null;
// Liga (uma vez só) a escuta dos comunicados e dos ajustes do app. Se cair, liga de novo ao voltar para o app.
function ouvirExtras() {
  if (!Sinal.ATIVO || !S.acesso || ligandoExtras) return ligandoExtras;
  ligandoExtras = (async () => {
    try {
      if (!pararComunicados) pararComunicados = await Sinal.ouvirRotas('avisos', (v) => { if (v === undefined) { if (pararComunicados) pararComunicados(); pararComunicados = null; return; } receberComunicados(Array.isArray(v) ? v : []); });
      if (!pararConfig) pararConfig = await Sinal.ouvirRotas('config', (v) => { if (v === undefined) { if (pararConfig) pararConfig(); pararConfig = null; return; } receberConfig(v); });
    } catch { /* sem internet: tenta de novo ao voltar para o app */ }
  })().finally(() => { ligandoExtras = null; });
  return ligandoExtras;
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
      if (p.brf) d.textContent = DEST();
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
    $('mapa-busca').innerHTML = `${icone('pin')}${S.escolhaModo === 'casa' ? 'Arraste até a sua casa' : S.escolhaModo === 'ponto' ? 'Arraste até o lugar certo do ponto' : S.escolhaModo === 'destino' ? `Arraste até ${esc(DEST())}` : 'Arraste até a sua parada'}`;
    renderFolhaEscolha(); renderNotaMapa(); desenharRota();
    return;
  }
  const sel = itemSelecionado();
  const lugar = lugarAtual();
  const ida = S.sentido === 'Ida';
  const nomeLugar = (l) => (l.rotulo === 'Minha casa' ? 'Minha casa' : l.rotulo === 'Minha parada' ? nomeMinha() : perto(l));
  $('mapa-busca').innerHTML = lugar
    ? `${icone('pin')}${ida ? `${esc(nomeLugar(lugar))} → ${esc(DEST())}` : `${esc(DEST())} → ${esc(nomeLugar(lugar))}`}`
    : `${icone('pin')}Procurando você…`;
  const f = $('folha');
  if (!sel) {
    f.innerHTML = '<div class="alca"></div><p class="vazio">Escolha um ônibus no Início para ver a rota aqui.</p>';
  } else {
    const { o, parada, base } = sel;
    const vIda = o.sentido === 'Ida';
    const chave = chaveOnibus(o);
    const falta = Math.round((base - new Date()) / 60000);
    const cont = falta >= 0 && falta < 24 * 60 ? `<div class="cont"><b>${falta < 60 ? falta : esc(L.duracao(falta))}</b>${falta < 60 ? '<small>min</small>' : ''}</div>` : '';
    const tit = vIda ? (parada ? `Passa no ponto ${esc(parada.nome)}` : 'Porta a porta') : `Sai de ${esc(DEST())}`;
    const hora = vIda ? (parada && parada.min != null ? L.hhmm(parada.min) : o.saida) : o.saida;
    const sub = vIda ? `${esc(cap(nomeDia(sel.data)))}. Ônibus das ${o.saida}, chega em ${esc(DEST())} às ${o.chegada}.`
      : `${esc(cap(nomeDia(sel.data)))}. ${parada ? `Desça em ${esc(parada.nome)}${parada.min != null ? ` por volta de ${L.hhmm(parada.min)}` : ''}.` : 'Porta a porta.'}`;
    const fav = S.favs.some((x) => x.chave === chave && x.parada === (parada ? parada.nome : null));
    const jaTem = S.lembretes.some((l) => l.chave === chave && l.parada === (parada ? parada.nome : null) && l.base === base.toISOString());
    const outros = (S.resultado ? S.resultado.itens : []).filter((it) => !(chaveOnibus(it.o) === S.sel.chave && (it.parada ? it.parada.nome : null) === S.sel.parada));
    f.innerHTML = `<div class="alca"></div>
      <div class="grande"><div><small>${tit}</small><b class="hora">${hora}</b><div class="sub">${sub}</div></div>${cont}</div>
      ${linhaVivo(o, parada)}${comunicadosDoOnibus(chave)}${o.nota ? `<p class="aviso">${esc(o.nota)}</p>` : ''}
      <div class="acoes-mapa">
        <button data-acao="avisar-sel" ${jaTem || falta < 0 ? 'disabled' : ''}>${icone(jaTem ? 'check' : 'sino')}<span>${jaTem ? 'Marcado' : 'Avisar'}</span></button>
        <button data-acao="fav-sel" class="${fav ? 'on' : ''}" aria-pressed="${fav}">${icone('estrela', fav ? 'cheia' : '')}<span>${fav ? 'Salvo' : 'Salvar'}</span></button>
        ${vIda && parada ? `<button data-acao="ape">${icone('ape')}<span>Ir a pé</span></button>` : ''}
        <button data-acao="zap-sel">${icone('zap')}<span>WhatsApp</span></button>
      </div>
      <button class="btn google" data-acao="rota-google">${icone('rota')}<span>Ver o caminho no Google Maps<small>rota pelas ruas, no app do Google</small></span></button>
      ${blocoSinal(sel)}
      ${blocoPonto(sel, lugar)}
      ${blocoReal(sel)}
      ${outros.length ? `<section class="bloco"><h3>Outros horários</h3>${outros.map((it) => `<button class="linha-hor" data-acao="trocar" data-i="${S.resultado.itens.indexOf(it)}"><span>${it.o.sentido === 'Ida' ? `Passa <b>${it.parada && it.parada.min != null ? L.hhmm(it.parada.min) : it.o.saida}</b> no ${esc(it.parada ? it.parada.nome : 'seu ponto')}` : `Sai <b>${it.o.saida}</b>, desce no ${esc(it.parada ? it.parada.nome : 'porta a porta')}`}</span><small>${it.o.sentido === 'Ida' ? `chega ${it.o.chegada}` : it.o.chegada ? `fim ${it.o.chegada}` : ''}</small></button>`).join('')}</section>` : ''}
      ${Sinal.ATIVO && liga('reportar') ? `<section class="bloco"><button class="link" data-acao="er-onibus">${icone('alerta')}Reportar um erro neste ônibus</button></section>` : ''}
      <p class="mini">${o.caminho ? 'A linha turquesa é o caminho real do ônibus, gravado por um colega na viagem.' : 'Os círculos são os pontos da rota. A linha do caminho aparece quando um colega compartilha a viagem e o administrador aprova; até lá, veja o caminho no Google Maps.'} A hora no ponto é estimada.</p>`;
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
    return `<button class="${on ? 'on' : ''}" data-acao="ponto-onibus" data-nome="${esc(p.nome)}" aria-pressed="${!!on}">${on ? icone('check') : ''}${esc(p.nome)}${sug ? ' (sugerido)' : ''}${p.min != null ? ` <small>${L.hhmm(p.min)}</small>` : ''}</button>`;
  }).join('');
  return `<section class="bloco">${it ? dicaPonto(it, true) : ''}
    <h3>${ida ? 'Onde eu pego este ônibus' : 'Onde eu desço'}</h3>
    <div class="ped">${chips}<button data-acao="ponto-mapa">${icone('pin')}Marcar no mapa</button></div>
    <p class="mini">${S.paradaOnibus[chave] ? `Escolhido por você, só para o ônibus das ${sel.o.saida}. <button class="link" data-acao="ponto-auto">Voltar ao sugerido</button>` : `Fica salvo só para o ônibus das ${sel.o.saida}. Os outros continuam com o ponto deles.`}</p>
    ${ida && Sinal.ATIVO && liga('aguardando') ? `<button class="btn claro largo" data-acao="aguardando">🙋 Estou aguardando no ponto</button>
    <p class="mini">Manda onde você está esperando. Se o ponto do app estiver fora do lugar (até 100 m), o administrador confere e corrige para todos.</p>` : ''}</section>`;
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
  if (S.escolhaModo === 'casa' || S.escolhaModo === 'ponto' || S.escolhaModo === 'destino') {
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
  const voltarAdmin = S.escolhaModo === 'ponto' || S.escolhaModo === 'destino';
  $('folha').dataset.modo = ''; S.escolhendo = false; S.escolhendoChave = null; S.escolhaModo = null;
  if (voltarAdmin) setTimeout(() => abrirAdmin(), 0); document.body.classList.remove('escolhendo'); soltarMapa(); renderMapa(); }
function soltarMapa() { folgaMapa = -1; if (S.mapa && S.mapaPronto) S.mapa.setPadding({ top: 0, bottom: 0, left: 0, right: 0 }); }
function renderFolhaEscolha() {
  if (!S.escolhendo) return;
  if (S.escolhaModo === 'casa') { renderFolhaCasa(); return; }
  if (S.escolhaModo === 'ponto') { renderFolhaPontoAdmin(); return; }
  if (S.escolhaModo === 'destino') { renderFolhaDestino(); return; }
  if (S.escolhendoChave) { renderFolhaEscolhaOnibus(); return; }
  const f = $('folha');
  const c = centroEscolha();
  const lista = c ? L.onibusQuePassam(S.dadosBase, c) : [];
  const turno = L.onibusDoTurno(lista, S.turno);
  const doTurno = new Set([turno.ida, turno.volta].filter(Boolean).map((x) => x.o));
  let info;
  if (!c) info = '<div class="vazio">Não consegui o mapa nem sua localização. Toque em "Usar onde estou agora" quando estiver na parada.</div>';
  else if (!lista.length) info = `<div class="faixa facultativo">Nenhum ônibus passa a até ${Math.round(L.MAX_KM_MINHA_PARADA * 1000)} m daqui. Arraste o mapa para perto de um ponto.</div>`;
  else {
    const mp = lista.reduce((a, b) => (b.km < a.km ? b : a));
    const nomeP = (p) => (p.brf ? DEST() : p.nome);
    info = `<p class="mini">A ${Math.round(mp.km * 1000)} m da rota, entre ${esc(nomeP(mp.a))} e ${esc(nomeP(mp.b))}.</p>
      <p class="mini"><b>Ônibus que passam aqui (hora estimada):</b></p>
      ${[...lista].sort((x, y) => doTurno.has(y.o) - doTurno.has(x.o)).slice(0, 10).map((x) => {
        const ida = x.o.sentido === 'Ida', on = doTurno.has(x.o);
        return `<div class="det ${on ? 'on' : ''}"><span class="h">~${x.min != null ? L.hhmm(x.min) : '--'}</span><div>${ida ? 'Ida' : 'Volta'} das <b>${x.o.saida}</b>${ida ? `, chega em ${esc(DEST())} ${x.o.chegada}` : `, sai de ${esc(DEST())}`}<br><small class="mini">${L.diasTexto(x.o)}${on ? ' · <b>combina com seu turno</b>' : ''}</small></div></div>`;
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
    ${!S.turno ? '<p class="mini">Salve seu turno no Perfil para o app escolher sozinho o ônibus certo.</p>' : ''}
    <p class="mini">A hora é estimada pela distância entre os pontos. Confira no primeiro dia.</p>`);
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
  irPara('perfil'); renderTudo();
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
  const nomeP = (p) => (p.brf ? DEST() : p.nome);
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
  const nn = naoLidas(chave);
  const quem = typeof cont === 'number' ? `${plural(cont, 'colega marcou', 'colegas marcaram')}. ` : '';
  const agora = [
    liga('aoVivo') && !estouNele(chave) ? '<button class="btn azul" data-acao="embarquei">🚌 Estou no ônibus</button>' : '',
    liga('chegou') ? '<button class="btn chegou" data-acao="chegou">⏱ Chegou! (estou no ponto)</button>' : '',
    liga('sinalizar') ? '<button class="btn sinal" data-acao="sinalizar">📣 Sinalizar onde ele está</button>' : '',
  ].filter(Boolean);
  const explica = [
    liga('chegou') ? `"Chegou!" grava a hora em que ele parou no seu ponto${sel.parada ? ` (${esc(sel.parada.nome)})` : ''} e avisa quem vai pegar.` : '',
    liga('sinalizar') ? `"Sinalizar" vale de dentro do ônibus${S.nome ? '' : '; você aparece como "um colega" (seu nome fica no Perfil)'}.` : '',
  ].filter(Boolean).join(' ');
  return `<section class="bloco"><h3>Com os colegas</h3>
    <label class="troca vou"><input type="checkbox" data-acao="vou" ${vou ? 'checked' : ''}><span><b>Vou pegar este ônibus</b><small>${quem}Recebo os avisos de onde ele está${liga('chat') ? ' e entro no chat dele' : ''}.</small></span></label>
    ${vou && liga('chat') ? `<button class="btn chat" data-acao="chat-abrir">${icone('chat')}Chat do ônibus${nn ? ` <span class="badge">${nn}</span>` : ''}</button>` : ''}
    ${agora.length ? (rodando ? `<div class="rodando">${agora.join('')}${explica ? `<p class="mini">${explica}</p>` : ''}</div>`
      : `<p class="mini">${liga('aoVivo') ? '"Estou no ônibus", ' : ''}${[liga('chegou') && '"Chegou!"', liga('sinalizar') && '"Sinalizar"'].filter(Boolean).join(' e ')} aparece${agora.length > 1 ? 'm' : ''} no horário em que ele está rodando.</p>`) : ''}
    ${sinais.length ? `<div class="feed"><b>Sinais de hoje</b>${sinais.slice(0, 6).map((x) => `<div>${hhmmDe(x.quando)}: ${esc(x.ponto)}, por ${esc(x.uid === S.meuUid ? 'você' : x.nome || 'um colega')}</div>`).join('')}</div>` : ''}
    ${S.sinalErro ? '<p class="mini">Sem conexão com o servidor agora (sem internet?).</p>' : ''}
    <p class="mini">Os sinais chegam com o app aberto ou em segundo plano. Com o app fechado, ainda não chegam.</p></section>`;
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
  const nomeP = maisPerto.p.brf ? DEST() : maisPerto.p.nome;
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
  if (!Sinal.ATIVO || !sel || !liga('chegou')) return '';
  const chave = chaveOnibus(sel.o);
  const c = S.regs[chave];
  if (!c || Date.now() - c.quando > 10 * 60000) {
    if (!c || !c.carregando) {
      S.regs[chave] = { ...(c || {}), carregando: true, quando: c ? c.quando : 0 };
      Sinal.registros(chave, L.chaveDia(L.maisDias(new Date(), -30)))
        .then((lista) => { S.regs[chave] = { lista, quando: Date.now() }; if (S.aba === 'mapa' && !S.escolhendo) renderMapa(); })
        .catch(() => { S.regs[chave] = { lista: c && c.lista, quando: Date.now(), erro: true }; });
    }
    if (!c || !c.lista) return '<section class="bloco"><h3>Quando ele chega de verdade</h3><p class="mini">Carregando os registros dos colegas…</p></section>';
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
  return `<section class="bloco"><h3>Quando ele chega de verdade</h3>${linhas || '<p class="mini">Ainda sem registros. Quando o ônibus parar no seu ponto, toque em <b>Chegou!</b>: com 3 registros o app mostra o horário real.</p>'}
    <p class="mini">Últimos 30 dias, pelo "Chegou!" dos colegas.</p></section>`;
}
async function alternarVou(chave, ligar) {
  S.vou = ligar ? [...new Set([...S.vou, chave])] : S.vou.filter((k) => k !== chave);
  await pref.set('vou', S.vou);
  renderMapa(); // mostra na hora; a internet vem depois
  if (ligar) await permissaoAvisos();
  try {
    await Sinal.salvarVou(S.vou);
    S.contagem[chave] = await Sinal.contar(chave);
    toast(ligar ? `Pronto: você recebe os sinais${liga('chat') ? ' e entra no chat' : ''} deste ônibus.` : `Você saiu deste ônibus (sinais${liga('chat') ? ' e chat' : ''}).`);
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
    if (p.display !== 'granted') { toast(`Permita as notificações do ${NOME_APP} para receber os avisos.`); return false; }
    return true;
  } catch { return true; }
}
function textoAviso(o, parada, antes) {
  if (o.sentido === 'Ida') {
    return {
      title: `🚌 Ônibus das ${o.saida} em ${antes} min`,
      body: `Passa no ponto ${parada ? parada.nome : ''}${parada && parada.min != null ? ` por volta das ${L.hhmm(parada.min)}` : ''}. Chega em ${DEST()} às ${o.chegada}.`,
    };
  }
  return {
    title: `🚌 Volta das ${o.saida} em ${antes} min`,
    body: `Sai de ${DEST()} às ${o.saida}.${parada ? ` Desça no ${parada.nome}${parada.min != null ? ` (~${L.hhmm(parada.min)})` : ''}.` : ' Porta a porta.'}`,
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
  toast(NATIVO ? `Aviso marcado: ${quandoTexto(quando)}.` : `Aviso marcado: ${quandoTexto(quando)}. No iPhone ele só aparece com o ${NOME_APP} aberto na tela.`);
  if (S.exato === 'denied') toast(`Para o aviso sair na hora certa, permita "Alarmes e lembretes" para o ${NOME_APP}.`);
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
  let proximo;
  if (alvo) {
    const { o, parada, base, paradas } = alvo;
    const ida = o.sentido === 'Ida';
    const chave = chaveOnibus(o);
    const falta = Math.round((base - agora) / 60000);
    const num = falta < 0 ? `<span class="hora-grande passou">${hhmmDe(base)}</span>`
      : falta < 24 * 60 ? `<span class="hora-grande">${falta < 60 ? `${falta}<small>min</small>` : esc(L.duracao(falta))}</span><span class="letreiro-sub">às ${hhmmDe(base)}</span>`
        : `<span class="hora-grande menor">${esc(cap(nomeDia(alvo.data)))}</span><span class="letreiro-sub">às ${hhmmDe(base)}</span>`;
    const jaTem = S.lembretes.some((l) => l.chave === chave && l.parada === (parada ? parada.nome : null) && l.base === base.toISOString());
    const fav = S.favs.find((x) => x.chave === chave && x.parada === (parada ? parada.nome : null));
    const us = ultimoSinalDe(chave);
    const marca = (p) => (us && us.ponto.endsWith(p.brf ? DEST() : p.nome) ? ` <b class="sinalizado">✓ ${hhmmDe(us.quando)}</b>` : '');
    proximo = `<div class="cartao-noite prox">
        <p class="prox-tit">${falta < 0 ? (ida ? 'Já passou às' : 'Já saiu às') : ida ? 'Seu ônibus passa em' : 'Sua volta sai em'}</p>
        <div class="letreiro">${num}</div>
        <p class="prox-onde">${ida ? `no ponto <b>${esc(parada ? parada.nome : '')}</b>` : parada ? `desça em <b>${esc(parada.nome)}</b>${parada.min != null ? ` por volta de ${L.hhmm(parada.min)}` : ''}` : 'porta a porta'}</p>
        <p class="prox-linha">${ida ? `Ônibus das ${o.saida}, chega em ${esc(DEST())} às ${o.chegada}` : `Sai de ${esc(DEST())} às ${o.saida}`}</p>
        ${comunicadosDoOnibus(chave)}
        <div class="prox-bt">
          <button class="btn turq" data-acao="avisar-sel" ${jaTem || falta < 0 ? 'disabled' : ''}>${icone(jaTem ? 'check' : 'sino')}${jaTem ? 'Aviso marcado' : `Avisar ${S.cfg.aviso} min antes`}</button>
          <button class="btn fantasma" data-acao="todo-dia" aria-pressed="${!!(fav && fav.avisar)}">${fav && fav.avisar ? `${icone('check')}Avisa todo dia` : 'Avisar todo dia'}</button>
        </div></div>
      ${us ? `<div class="feed">Último sinal: <b>${esc(us.ponto)}</b> às ${hhmmDe(us.quando)}, por ${esc(us.uid === S.meuUid ? 'você' : us.nome || 'um colega')}.</div>` : ''}
      <div class="linha-tempo" aria-label="Pontos da rota">${paradas.map((p) => `<div class="st ${parada && p.nome === parada.nome ? 'me' : ''} ${p.brf ? 'brf' : ''}"><span class="h">${p.min != null ? L.hhmm(p.min) : '—'}</span><i></i><span>${esc(p.nome)}${marca(p)}</span></div>`).join('')}</div>`;
  } else {
    proximo = '<p class="vazio">Nenhum lembrete ainda. No Início, toque em <b>Avisar</b> no seu ônibus, ou ligue <b>Avisar todo dia</b> nos seus ônibus do Perfil.</p>';
  }
  const ativos = [];
  for (const l of S.lembretes.filter((x) => new Date(x.base) > agora).sort((a, b) => new Date(a.base) - new Date(b.base))) {
    const o = acharOnibus(l.chave);
    if (o) ativos.push(`<div class="lem"><div><b>${o.sentido === 'Ida' ? `Ônibus das ${o.saida}` : `Volta das ${o.saida}`}</b><small>${esc(l.parada || 'Porta a porta')}. Aviso ${esc(quandoTexto(new Date(l.quando)))}.</small></div><button class="ic-btn" data-acao="apagar-lem" data-nid="${l.nid}" aria-label="Apagar aviso">${icone('lixo')}</button></div>`);
  }
  for (const fv of S.favs.filter((x) => x.avisar)) {
    const p = proximoDoFavorito(fv);
    if (p) ativos.push(`<div class="lem"><div><b>${p.o.sentido === 'Ida' ? `Ônibus das ${p.o.saida}` : `Volta das ${p.o.saida}`}, todo dia</b><small>${esc(fv.parada || 'Porta a porta')}. Próximo ${p.base ? esc(quandoTexto(p.base)) : 'sem data'}.</small></div><button class="ic-btn" data-acao="parar-fav" data-chave="${esc(fv.chave)}" data-parada="${esc(fv.parada || '')}" aria-label="Parar aviso diário">${icone('lixo')}</button></div>`);
  }
  const coms = ativosCom();
  el.innerHTML = `<header class="topo-aba"><h1>Avisos</h1><p>Comunicados do administrador e os lembretes do seu ônibus.</p></header>
    <h2 class="sec">Comunicados</h2>
    ${coms.length ? coms.map((c) => cartaoComunicado(c)).join('') : '<p class="vazio">Nenhum comunicado agora. Quando houver atraso, feriado ou mudança de rota, o aviso aparece aqui.</p>'}
    <h2 class="sec">Seu ônibus</h2>${proximo}
    <h2 class="sec">Lembretes marcados</h2>
    ${ativos.length ? `<div class="lista-lem">${ativos.join('')}</div>` : '<p class="vazio">Nenhum lembrete marcado.</p>'}
    ${S.exato === 'denied' ? '<div class="faixa facultativo" style="margin-top:12px">Para o aviso sair na hora certa, permita "Alarmes e lembretes". <button class="link" data-acao="exato">Abrir permissão</button></div>' : ''}
    <div class="btns"><button class="btn claro" data-acao="testar">${icone('sino')}Testar o aviso agora</button></div>`;
  marcarComunicadosVistos();
}

// ---------------------------------------------------------------- Perfil (meus ônibus, lugares, turno e ajustes)
function renderPerfil() {
  const el = $('perfil');
  if (!el || !S.dados) return;
  const casa = S.casa ? `Perto de ${esc(perto(S.casa))}` : 'Ainda não salva';
  const turno = S.turno ? `${esc(S.turno.entrada)} às ${esc(S.turno.saida)}, ${esc(L.folgasTexto(S.turno))}` : 'Ainda não salvo';
  const nMinha = S.minha ? S.dados.onibus.filter((o) => o.paradas.includes(S.minha.nome)).length : 0;
  const minha = S.minha ? `${esc(nomeMinha())}: ${plural(nMinha, 'ônibus passa', 'ônibus passam')} nela` : 'Ainda não marcada';
  const item = (acao, ic, titulo, sub = '', extra = '') => `<button class="item" data-acao="${acao}"><span class="item-ic">${icone(ic)}</span><span class="item-tx"><b>${titulo}</b>${sub ? `<small>${sub}</small>` : ''}</span>${extra || '<span></span>'}<span class="seta">${icone('seta')}</span></button>`;
  const favs = S.favs.map((fv, i) => {
    const o = acharOnibus(fv.chave);
    if (!o) return `<div class="fav-lin"><div class="op"><span class="op-h">—</span><span class="op-tx"><b>Ônibus que não existe mais</b><small>Ele saiu da lista de horários.</small></span><span></span></div>
      <div class="fav-pe"><span></span><button class="link perigo" data-acao="rem-fav" data-f="${i}">Remover</button></div></div>`;
    const parada = L.paradasComHora(o, S.dados).find((p) => p.nome === fv.parada) || null;
    const p = proximoDoFavorito(fv);
    const ida = o.sentido === 'Ida';
    const hora = ida && parada && parada.min != null ? L.hhmm(parada.min) : o.saida;
    return `<div class="fav-lin">
      <div class="op" data-acao="fav-mapa" data-f="${i}" role="button" tabindex="0"><span class="op-h">${hora}</span>
        <span class="op-tx"><b>${ida ? `Ida das ${o.saida}` : `Volta das ${o.saida}`}</b><small>${ida ? `Ponto ${esc(fv.parada || '')}` : `Desce em ${esc(fv.parada || 'porta a porta')}`}, ${esc(L.diasTexto(o))}.</small><small>Próximo: ${p && p.base ? esc(quandoTexto(p.base)) : 'nenhum nas próximas 2 semanas'}.</small></span>
        <span class="seta">${icone('seta')}</span></div>
      <div class="fav-pe"><label class="chave"><input type="checkbox" data-acao="fav-avisar" data-f="${i}" ${fv.avisar ? 'checked' : ''}>Avisar todo dia</label>
        <button class="ic-btn" data-acao="rem-fav" data-f="${i}" aria-label="Tirar dos meus ônibus">${icone('lixo')}</button></div></div>`;
  }).join('');
  const su = surdo();
  const contato = S.conf && S.conf.textos && S.conf.textos.contato;
  el.innerHTML = `<header class="topo-aba"><h1>${S.nome ? esc(S.nome) : 'Perfil'}</h1>
      <p>${S.nome ? 'Seu nome aparece nos sinais e no chat.' : 'Coloque seu nome para os colegas saberem quem avisou.'} <button class="link" data-acao="perfil-nome">${S.nome ? 'Mudar o nome' : 'Colocar meu nome'}</button></p></header>
    ${S.admin ? `<button class="item adm-entrada" data-acao="painel"><span class="item-ic">${icone('painel')}</span><span class="item-tx"><b>Administração</b><small>Comunicados, rotas, pessoas, chat e funções do app</small></span><span></span><span class="seta">${icone('seta')}</span></button>` : ''}
    <h2 class="sec">Meus ônibus</h2>
    ${favs || '<p class="vazio">Toque na estrela do seu ônibus no Início para ele aparecer aqui.</p>'}
    <h2 class="sec">Turno e lugares</h2>
    <div class="grupo">
      ${item('perfil-turno', 'relogio', 'Meu turno', turno)}
      ${item('casa-mapa', 'casa', 'Minha casa', casa)}
      ${item('escolher-parada', 'pin', 'Minha parada', minha)}
    </div>
    <h2 class="sec">Ajustes</h2>
    <div class="grupo">
      ${item('perfil-avisos', 'sino', 'Avisos e som', `${S.cfg.aviso} min antes${NATIVO && S.cfg.som && S.cfg.som.titulo ? `, ${esc(S.cfg.som.titulo)}` : ''}`)}
      ${item('perfil-busca', 'ape', 'Distância e horários', `Andar até ${String(S.cfg.maxKm).replace('.', ',')} km; chegar até ${L.duracao(S.cfg.janela)} antes`)}
      ${item('perfil-acess', 'ouvido', 'Acessibilidade', su ? 'Aviso sem som ligado' : 'Aviso sem som: vibrar e piscar')}
    </div>
    <h2 class="sec">Ajuda</h2>
    <div class="grupo">
      ${item('tutorial', 'ajuda', 'Ver o tutorial de novo')}
      ${Sinal.ATIVO && liga('reportar') ? item('er-abrir', 'alerta', 'Reportar um problema', S.errosPendentes.length ? `${plural(S.errosPendentes.length, 'relato esperando', 'relatos esperando')} internet` : 'Horário errado, ponto fora do lugar, sugestão') : ''}
      ${contato ? item('falar-adm', 'zap', 'Falar com o administrador', 'Pelo WhatsApp') : ''}
      ${item('zap-app', 'compartilhar', `Mandar o ${NOME_APP} para um colega`, 'Pelo WhatsApp')}
    </div>
    <h2 class="sec">Sobre</h2>
    <div class="grupo">${item('perfil-sobre', 'info', `Sobre o ${NOME_APP}`, `Versão ${esc(S.versaoApp || 'web')}${S.versaoNova ? `. Versão ${esc(S.versaoNova)} disponível` : ''}`, S.versaoNova ? '<span class="badge">1</span>' : '')}</div>
    <p class="autor">Criado por <b>Andrey Erick</b></p>`;
}
const linkWhats = (n) => { let d = String(n || '').replace(/\D/g, ''); if (d.length === 10 || d.length === 11) d = '55' + d; return d.length >= 12 ? `https://wa.me/${d}` : ''; };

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
    const alvo = ida ? relSaida(o, L.paraMin(o.chegada)) : f.parada ? noPonto : fim;
    const falta = Math.round(alvo - agora);
    const tit = ida ? `Você está no ônibus. Chega em ${esc(DEST())}` : f.parada ? `Você está no ônibus. Desce em ${esc(f.parada)}` : 'Você está no ônibus. A rota termina';
    return `<div class="prox fixo-a-bordo">
      <div class="prox-topo"><p class="prox-tit"><span class="bola" aria-hidden="true"></span>${tit}</p></div>
      <div class="letreiro"><span class="hora-grande">${falta > 0 ? (falta < 60 ? `${falta}<small>min</small>` : esc(L.duracao(falta))) : 'chegando'}</span>${falta > 0 ? `<span class="letreiro-sub">por volta de ${L.hhmm(alvo % 1440)}</span>` : ''}</div>
      <p class="prox-onde">${pertoDe ? `Agora perto de <b>${esc(pertoDe)}</b>` : 'A caminho'}</p>
      <p class="prox-linha">${ida ? 'Ida' : 'Volta'} das ${o.saida}</p>
      ${Sinal.ATIVO && liga('aoVivo') ? (comp
        ? '<p class="prox-ao">📡 Compartilhando sua localização com os colegas. <button class="link claro" data-acao="comp-parar">Parar</button></p>'
        : '<p class="prox-ao">📡 Sua localização não está sendo compartilhada. <button class="link claro" data-acao="comp-pedir">Compartilhar</button></p>') : ''}
      <div class="prox-bt"><button class="btn turq" data-acao="fixo-mapa">${icone('mapa')}Ver no mapa</button><button class="btn fantasma" data-acao="fixo-sair">Não estou nele</button></div>
    </div>`;
  }
  if (agora < noPonto) return '';
  const ha = agora - noPonto;
  return `<div class="prox fixo-passou">
    <div class="prox-topo"><p class="prox-tit">${ida ? 'O seu ônibus já passou no ponto' : 'A sua volta já saiu'}</p></div>
    <div class="letreiro"><span class="hora-grande passou">${L.hhmm(noPonto % 1440)}</span><span class="letreiro-sub">${ha < 1 ? 'agora' : `há ${esc(L.duracao(ha))}`}</span></div>
    <p class="prox-onde">${f.parada ? `no ponto <b>${esc(f.parada)}</b>` : `${ida ? 'Ida' : 'Volta'} das ${o.saida}`}</p>
    <p class="prox-linha">Você está nele? Marque para os colegas verem onde ele está.</p>
    <div class="prox-bt"><button class="btn turq" data-acao="embarquei" data-o="fixo">🚌 Estou no ônibus</button><button class="btn fantasma" data-acao="fixo-perdi">${ida ? 'Perdi' : 'Não peguei'}</button></div>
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
  if (Sinal.ATIVO && liga('aoVivo') && !(S.comp && S.comp.chave === S.fixo.chave)) pedirCompartilhar();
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
      <li>Para sozinho quando o ônibus chega ${ida ? `em <b>${esc(DEST())}</b>` : 'no <b>fim da rota</b>'} (ou em 2 horas), ou quando você tocar em Parar.</li>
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
        backgroundTitle: `${NOME_APP} · ônibus das ${o.saida}`,
        backgroundMessage: `Mostrando aos colegas onde o ônibus está ${ida ? `até ${DEST()}` : 'até o fim da rota'}. Abra o app para parar.`,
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
  if (ida && L.km(g, S.dados.brf) <= 0.3) { await pararCompartilhar(`Chegou em ${DEST()}: parei de compartilhar. Obrigado!`, true); return; }
  if (!ida && r && r.i === r.paradas.length - 2 && r.t > 0.9 && r.km < 0.3) { await pararCompartilhar('Fim da rota: parei de compartilhar. Obrigado!', true); return; }
  if (r && r.km > 1.0) { c.fora++; if (c.fora >= 4) { await pararCompartilhar('Você saiu da rota do ônibus: parei de compartilhar.'); return; } } else c.fora = 0;
  if (g.prec > 150) return;
  const moveu = c.ultPos ? L.km(c.ultPos, g) : 99;
  if (Date.now() - c.ult < 40000 && moveu < 0.25) return;
  c.ult = Date.now(); c.ultPos = g;
  let mp = null;
  for (const p of (r ? r.paradas : [])) { const d = L.km(g, p); if (!mp || d < mp.d) mp = { p, d }; }
  const nomeP = mp ? (mp.p.brf ? DEST() : mp.p.nome) : '';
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
  if (!liga('chat')) return; // chat desligado pelo administrador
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
      <div><b>💬 ${o.sentido} das ${o.saida}</b><small>${typeof S.contagem[chave] === 'number' ? `${S.contagem[chave]} pessoas · ` : ''}o chat apaga quando o ônibus chega ${o.sentido === 'Ida' ? `em ${esc(DEST())}` : 'no fim da rota'} (~${L.hhmm(fimDaViagem(o) % 1440)})</small></div></div>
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
const vazioPatch = () => ({ pontos: {}, onibus: {}, feriados: {}, brf: null });
// O que está publicado hoje, no mesmo formato do rascunho (patches antigos não tinham feriados nem destino).
const patchBase = () => (S.patch ? { pontos: S.patch.pontos || {}, onibus: S.patch.onibus || {}, feriados: S.patch.feriados || {}, brf: S.patch.brf || null } : vazioPatch());
function rascunho() { if (!S.rasc) S.rasc = JSON.parse(JSON.stringify(patchBase())); return S.rasc; }
const dadosRasc = () => L.aplicarPatch(S.planilha, rascunho());
const mudancas = () => {
  const r = rascunho(), p = patchBase();
  if (JSON.stringify(r) === JSON.stringify(p)) return 0;
  const dif = (a, b) => [...new Set([...Object.keys(a || {}), ...Object.keys(b || {})])].filter((k) => JSON.stringify(a[k]) !== JSON.stringify((b || {})[k])).length;
  return Math.max(1, dif(r.pontos, p.pontos) + dif(r.onibus, p.onibus) + dif(r.feriados, p.feriados) + (JSON.stringify(r.brf) !== JSON.stringify(p.brf) ? 1 : 0));
};
function abrirAdmin(aba) {
  if (!S.admin) return;
  fecharAjustes();
  if (aba) { S.admSec = 'rotas'; S.admAba = aba; }
  $('admin').hidden = false;
  renderAdmin();
}
function abrirPainel(sec = 'geral') {
  if (!S.admin) return;
  fecharAjustes();
  S.admSec = sec; S.admEdit = null; S.admCom = null;
  if (sec === 'geral') S.admResumo = null;
  $('admin').hidden = false;
  renderAdmin();
}
const atualizarAdm = () => { if (!$('admin').hidden) renderAdmin(); };
function fecharAdmin() { $('admin').hidden = true; $('admin').innerHTML = ''; S.admEdit = null; S.admCom = null; S.admFer = null; if (S.aba === 'perfil') renderPerfil(); }
const SECOES_ADM = [
  ['geral', 'Administração', 'painel', ''],
  ['comunicados', 'Comunicados', 'megafone', 'Avisos para todos, para quem vai, para quem volta ou para um ônibus'],
  ['rotas', 'Rotas, pontos e feriados', 'rota', 'Ônibus, pontos, feriados, destino, trajetos e esperas'],
  ['pessoas', 'Pessoas e acessos', 'pessoa', 'Códigos, aparelhos liberados, administradores e bloqueios'],
  ['chat', 'Chat de hoje', 'chat', 'Ver e apagar mensagens, bloquear quem abusar'],
  ['erros', 'Problemas reportados', 'alerta', 'O que os colegas mandaram pelo app'],
  ['app', 'Funções e textos', 'ajustes', 'Ligar e desligar funções, aviso, Sobre e contato'],
];
const ABAS_ROTAS = [['onibus', 'Ônibus'], ['pontos', 'Pontos'], ['feriados', 'Feriados'], ['destino', 'Destino'], ['trajetos', 'Trajetos'], ['sugestoes', 'Esperas']];
function renderAdmin() {
  const el = $('admin');
  const sec = S.admSec || 'geral';
  const q = (S.admBusca || '').toLowerCase();
  const rolagem = (() => { const c = $('adm-corpo'); return c && el.dataset.sec === `${sec}|${S.admAba}|${S.admEdit ? 1 : 0}|${S.admCom ? 1 : 0}` ? c.scrollTop : 0; })();
  let corpo = '', titulo = (SECOES_ADM.find((x) => x[0] === sec) || SECOES_ADM[0])[1], abas = '', rodape = '';
  if (sec === 'rotas') {
    const d = dadosRasc(); const n = mudancas();
    S.admAba = S.admAba || 'onibus';
    if (S.admEdit) { corpo = formOnibus(d); titulo = S.admEdit.novo ? 'Novo ônibus' : `${S.admEdit.sentido} das ${S.admEdit.saida}`; }
    else if (S.admAba === 'onibus') {
      const lista = d.onibus.filter((o) => !q || `${o.sentido} ${o.saida} ${o.paradas.join(' ')} ${o.dias}`.toLowerCase().includes(q))
        .sort((a, b) => (a.sentido < b.sentido ? -1 : a.sentido > b.sentido ? 1 : a.saida < b.saida ? -1 : 1));
      corpo = `<input class="adm-busca" id="adm-busca" placeholder="Procurar ônibus ou ponto" aria-label="Procurar ônibus ou ponto" value="${esc(S.admBusca || '')}">
        <button class="btn turq largo" data-acao="adm-novo">${icone('mais')}Novo ônibus</button>
        <h3>${plural(lista.length, 'ônibus', 'ônibus')}</h3>
        ${lista.map((o) => `<button class="adm-it" data-acao="adm-onibus" data-id="${esc(o.id)}"><div><b>${o.sentido} das ${o.saida}</b><small>${o.chegada ? `Chega ${o.chegada}. ` : ''}${o.porta ? 'Porta a porta' : esc(o.paradas.slice(0, 3).join(', '))}${o.paradas.length > 3 ? ` e mais ${o.paradas.length - 3}` : ''}. ${esc(cap(L.diasTexto(o)))}.</small></div>${rascunho().onibus[o.id] !== undefined ? '<span class="tag">editado</span>' : `<span class="seta">${icone('seta')}</span>`}</button>`).join('')}`;
    } else if (S.admAba === 'pontos') {
      const lista = Object.entries(d.pontos).filter(([nm]) => !q || nm.toLowerCase().includes(q)).sort((a, b) => a[0].localeCompare(b[0]));
      corpo = `<input class="adm-busca" id="adm-busca" placeholder="Procurar ponto" aria-label="Procurar ponto" value="${esc(S.admBusca || '')}">
        <button class="btn turq largo" data-acao="adm-ponto-novo">${icone('mais')}Novo ponto (no mapa)</button>
        <h3>${plural(lista.length, 'ponto', 'pontos')}</h3>
        ${lista.map(([nm, p]) => { const usam = d.onibus.filter((o) => o.paradas.includes(nm)).length;
          return `<button class="adm-it" data-acao="adm-ponto" data-nome="${esc(nm)}"><div><b>${esc(nm)}</b><small>${esc(p.cidade || '')}${p.cidade ? '. ' : ''}${plural(usam, 'ônibus passa', 'ônibus passam')} aqui.</small></div>${nm in rascunho().pontos ? '<span class="tag">editado</span>' : `<span class="seta">${icone('seta')}</span>`}</button>`; }).join('')}`;
    } else if (S.admAba === 'feriados') corpo = blocoFeriadosAdm();
    else if (S.admAba === 'destino') corpo = blocoDestinoAdm();
    else if (S.admAba === 'sugestoes') corpo = blocoSugestoesAdm();
    else corpo = blocoTrajetosAdm();
    if (!S.admEdit) {
      abas = `<div class="adm-abas" role="tablist">${ABAS_ROTAS.map(([k, t]) => `<button class="${S.admAba === k ? 'on' : ''}" data-acao="adm-aba" data-a="${k}" role="tab" aria-selected="${S.admAba === k}">${t}</button>`).join('')}</div>`;
      rodape = `<div class="adm-rodape">
        <button class="btn verde largo" data-acao="adm-publicar" ${n ? '' : 'disabled'}>${n ? `Publicar ${plural(n, 'alteração', 'alterações')} para todos` : 'Nada para publicar'}</button>
        <div class="dois"><button class="link" data-acao="adm-descartar" ${n ? '' : 'disabled'}>Descartar o rascunho</button><button class="link" data-acao="adm-desfazer">Desfazer a última publicação</button></div></div>`;
    }
  } else if (sec === 'comunicados') { corpo = S.admCom ? formComunicado(S.admCom) : blocoComunicadosAdm(); if (S.admCom) titulo = S.admCom.editando ? 'Editar comunicado' : 'Novo comunicado'; }
  else if (sec === 'pessoas') corpo = blocoPessoasAdm();
  else if (sec === 'chat') corpo = blocoChatAdm();
  else if (sec === 'erros') corpo = blocoErros();
  else if (sec === 'app') corpo = blocoAppAdm();
  else corpo = blocoGeralAdm();
  const raiz = sec === 'geral' && !S.admEdit;
  el.dataset.sec = `${sec}|${S.admAba}|${S.admEdit ? 1 : 0}|${S.admCom ? 1 : 0}`;
  el.innerHTML = `<div class="adm" role="dialog" aria-label="${esc(titulo)}">
    <div class="adm-topo"><button class="ic-btn branco" data-acao="${raiz ? 'adm-fechar' : 'adm-voltar'}" aria-label="${raiz ? 'Fechar' : 'Voltar'}">${icone(raiz ? 'x' : 'voltar')}</button>
      <div><b>${esc(titulo)}</b><small>${raiz ? 'Só administradores veem esta área' : sec === 'rotas' ? 'Nada muda para os colegas até você publicar' : 'Administração'}</small></div></div>
    ${abas}<div class="adm-corpo" id="adm-corpo">${corpo}</div>${rodape}
  </div>`;
  if (rolagem) $('adm-corpo').scrollTop = rolagem;
}
function formOnibus(d) {
  const e = S.admEdit;
  const dias = [...new Set(S.planilha.onibus.map((o) => o.dias))];
  const nomes = Object.keys(d.pontos).sort((a, b) => a.localeCompare(b));
  return `    <div class="grade"><label>Sentido<select id="ae-sentido">${['Ida', 'Volta'].map((x) => `<option ${e.sentido === x ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
      <label>Dias<select id="ae-dias">${dias.map((x) => `<option ${e.dias === x ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></label></div>
    <div class="grade"><label>Saída<input id="ae-saida" type="time" value="${esc(e.saida || '')}"></label>
      <label>${e.sentido === 'Ida' ? `Chega em ${esc(DEST())}` : 'Chega no fim'}<input id="ae-chegada" type="time" value="${esc(e.chegada || '')}"></label></div>
    <label>Região<input id="ae-regiao" value="${esc(e.regiao || '')}"></label>
    <label>Observação para todos (opcional)<input id="ae-nota" maxlength="120" value="${esc(e.nota || '')}" placeholder="Ex.: sai do terminal, não da praça"></label>
    ${!e.novo ? '<p class="mini">⚠️ Mudar saída, dias ou o 1º ponto faz quem salvou este ônibus nos favoritos perder o favorito.</p>' : ''}
    <b>Pontos, na ordem</b>
    ${e.paradas.map((nm, i) => `<div class="adm-pt"><span>${i + 1}. ${esc(nm)}</span>
      <button data-acao="ae-subir" data-i="${i}" ${i ? '' : 'disabled'} aria-label="Subir">↑</button><button data-acao="ae-descer" data-i="${i}" ${i < e.paradas.length - 1 ? '' : 'disabled'} aria-label="Descer">↓</button><button data-acao="ae-tirar" data-i="${i}" aria-label="Tirar">✕</button></div>`).join('') || '<p class="mini">Nenhum ponto ainda.</p>'}
    <div class="grade"><select id="ae-add" aria-label="Ponto para acrescentar"><option value="">Escolha um ponto…</option>${nomes.map((nm) => `<option>${esc(nm)}</option>`).join('')}</select>
      <button class="btn claro" data-acao="ae-add">${icone('mais')}Acrescentar</button></div>
    <p class="mini">Ponto que não existe? Crie em <b>Pontos → Novo ponto</b> e volte aqui.</p>
    ${e.caminho ? `<p class="mini">✅ Usa o caminho real dos colegas${e.tempos ? ' e os horários reais' : ''}. <button class="link" data-acao="ae-sem-caminho">Tirar o caminho (fica só com os pontos)</button></p>` : ''}
    <div class="botoes"><button class="btn turq" data-acao="ae-salvar">Guardar no rascunho</button><button class="btn claro" data-acao="ae-voltar">Voltar</button></div>
    ${!e.novo ? '<button class="link perigo" data-acao="ae-apagar">Apagar este ônibus</button>' : ''}`;
}
function lerFormOnibus() {
  const e = S.admEdit; if (!e) return;
  e.sentido = $('ae-sentido').value; e.dias = $('ae-dias').value; e.saida = $('ae-saida').value; e.chegada = $('ae-chegada').value || null; e.regiao = $('ae-regiao').value.trim(); e.nota = ($('ae-nota') ? $('ae-nota').value : e.nota || '').trim().slice(0, 120);
}
function salvarFormOnibus() {
  lerFormOnibus(); const e = S.admEdit;
  if (!/^\d\d:\d\d$/.test(e.saida || '')) { toast('Coloque a hora de saída.'); return; }
  if (e.sentido === 'Ida' && !e.chegada) { toast(`Na ida, coloque a hora de chegada em ${DEST()}.`); return; }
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
      const tag = novos ? `<span class="tag">${novos} ${novos === 1 ? 'novo' : 'novos'}</span>` : l.length >= 3 ? '<span class="tag verde">pronto</span>' : `<span class="seta">${icone('seta')}</span>`;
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
  a.ps.forEach((p, i) => marca('pt-num' + (p.brf ? ' brf' : ''), p.brf ? DEST() : String(i + 1), p.nome, p));
  a.trilhas.forEach((t) => { if (t.length) marca('pt-emb', '🚏', 'embarcou aqui', t[0]); });
  for (const p of a.fora) marca('pt-par', `${p.seg}s`, `parou ${p.seg} s`, p);
  const b = new maplibregl.LngLatBounds(); a.trilhas.flat().concat(a.ps).forEach((p) => b.extend([p.lng, p.lat]));
  if (!b.isEmpty()) m.fitBounds(b, { padding: { top: 90, bottom: 380, left: 30, right: 30 }, duration: 0 });
}
function limparTrajetosMapa() { const m = S.mapa; if (!m) return; for (const id of ['trajs', 'traj-rep']) if (m.getSource(id)) m.getSource(id).setData({ type: 'FeatureCollection', features: [] }); }
function renderFolhaTrajeto(a) {
  const nomeT = (n) => (n === 'MBRF' ? DEST() : n); // 'MBRF' é a chave interna do destino nos tempos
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
const rascunhoSemEdicoes = () => JSON.stringify(rascunho()) === JSON.stringify(patchBase());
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
      return `<button class="adm-it" data-acao="adm-sug" data-ponto="${esc(nome)}"><div><b>${esc(nome)}</b><small>${l.length} ${l.length === 1 ? 'pessoa' : 'pessoas'}${m != null ? ` · sugere mover ${m} m` : ' · ponto não existe mais'}</small></div>${l.length >= 2 ? '<span class="tag verde">confere</span>' : `<span class="seta">${icone('seta')}</span>`}</button>`; }).join('')}`;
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

// ---------------------------------------------------------------- Administração: visão geral, comunicados, feriados, destino, pessoas, chat e funções
function blocoGeralAdm() {
  if (S.admResumo == null) {
    S.admResumo = 'carregando';
    Promise.all([Sinal.resumoAdmin(hojeChave()), Sinal.aoVivoHoje(hojeChave()).catch(() => [])])
      .then(([r, v]) => { S.admResumo = { ...r, aoVivo: v.filter((x) => x.quando && Date.now() - x.quando.getTime() < 6 * 60000).length }; if (S.admSec === 'geral') atualizarAdm(); })
      .catch(() => { S.admResumo = 'erro'; if (S.admSec === 'geral') atualizarAdm(); });
  }
  const r = typeof S.admResumo === 'object' ? S.admResumo : {};
  const n = (v) => (v == null ? '—' : v);
  const pend = [
    r.errosNovos ? ['erros', 'alerta', plural(r.errosNovos, 'problema novo reportado', 'problemas novos reportados')] : null,
    r.trajetos ? ['rotas:trajetos', 'rota', `${plural(r.trajetos, 'viagem gravada', 'viagens gravadas')} para conferir o caminho`] : null,
    r.esperas ? ['rotas:sugestoes', 'pin', `${plural(r.esperas, 'espera', 'esperas')} para conferir o lugar dos pontos`] : null,
    mudancas() ? ['rotas', 'editar', 'Edições de rota ainda não publicadas'] : null,
  ].filter(Boolean);
  const coms = ativosCom().length;
  return `${S.admResumo === 'erro' ? '<p class="mini">Não consegui carregar os números. Confira a internet. <button class="link" data-acao="adm-resumo">Tentar de novo</button></p>' : ''}
    <h3>Para fazer</h3>
    ${S.admResumo === 'carregando' ? '<p class="mini">Conferindo…</p>' : pend.length ? pend.map(([s, ic, t]) => `<button class="adm-it pend" data-acao="adm-sec" data-s="${s}"><span class="adm-ic">${icone(ic)}</span><div><b>${t}</b></div><span class="seta">${icone('seta')}</span></button>`).join('') : '<p class="mini">Nada pendente.</p>'}
    <h3>Agora</h3>
    <div class="numeros">
      <div><b>${n(r.aoVivo)}</b><small>compartilhando onde o ônibus está</small></div>
      <div><b>${n(r.mensagens)}</b><small>mensagens no chat hoje</small></div>
      <div><b>${n(r.acessos)}</b><small>aparelhos liberados por código</small></div>
      <div><b>${n(r.livres)}</b><small>códigos ainda sem uso</small></div>
      <div><b>${coms}</b><small>${coms === 1 ? 'comunicado no ar' : 'comunicados no ar'}</small></div>
      <div><b>${S.dadosBase ? S.dadosBase.onibus.length : '—'}</b><small>ônibus na lista</small></div>
    </div>
    <button class="link" data-acao="adm-resumo" style="margin-top:10px">Atualizar os números</button>
    <h3>Gerenciar</h3>
    ${SECOES_ADM.slice(1).map(([k, t, ic, sub]) => `<button class="adm-it" data-acao="adm-sec" data-s="${k}"><span class="adm-ic">${icone(ic)}</span><div><b>${t}</b><small>${sub}</small></div><span class="seta">${icone('seta')}</span></button>`).join('')}`;
}

// Comunicados: lista em rotas/avisos (no máximo 40, os vencidos saem primeiro).
const idNovo = () => Array.from(crypto.getRandomValues(new Uint8Array(9)), (x) => x.toString(36).padStart(2, '0')).join('').slice(0, 14);
const paraInput = (d) => { const z = (x) => String(x).padStart(2, '0'); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}T${z(d.getHours())}:${z(d.getMinutes())}`; };
function prazoCom(tipo) {
  const hoje = L.soDia(new Date());
  if (tipo === 'hoje') return new Date(hoje.getTime() + (23 * 60 + 59) * 60000);
  if (tipo === 'amanha') return new Date(L.maisDias(hoje, 1).getTime() + (23 * 60 + 59) * 60000);
  return new Date(L.maisDias(hoje, 7).getTime() + (23 * 60 + 59) * 60000);
}
function blocoComunicadosAdm() {
  const todos = S.comunicados || [];
  const ativos = ativosCom();
  const vencidos = todos.filter((c) => !ativos.includes(c));
  return `<button class="btn turq largo" data-acao="com-novo">${icone('mais')}Novo comunicado</button>
    <p class="mini">Aparece no Início e na aba Avisos de quem tem o app, assim que abrir com internet. Quem estiver com o app aberto ou em segundo plano recebe um aviso na hora.</p>
    <h3>No ar (${ativos.length})</h3>
    ${ativos.length ? ativos.map((c) => cartaoComunicado(c, { adm: true })).join('') : '<p class="mini">Nenhum comunicado no ar.</p>'}
    ${vencidos.length ? `<h3>Vencidos (${vencidos.length})</h3>${vencidos.slice(0, 10).map((c) => cartaoComunicado(c, { adm: true })).join('')}
      <button class="link perigo" data-acao="com-limpar" style="margin-top:10px">Apagar os vencidos</button>` : ''}`;
}
function formComunicado(c) {
  const ons = (S.dadosBase ? S.dadosBase.onibus : []).slice().sort((a, b) => (a.sentido < b.sentido ? -1 : a.sentido > b.sentido ? 1 : a.saida < b.saida ? -1 : 1));
  const opt = (v, t) => `<option value="${esc(v)}" ${c.alvo === v ? 'selected' : ''}>${esc(t)}</option>`;
  return `<label>Título<input id="com-titulo" maxlength="70" value="${esc(c.titulo || '')}" placeholder="Ex.: Ônibus das 05:45 atrasado"></label>
    <label>Mensagem<textarea id="com-texto" maxlength="600" rows="4" placeholder="Ex.: Pneu furado em Livramento. Atraso de uns 20 minutos.">${esc(c.texto || '')}</textarea></label>
    <label>Tipo</label>
    <div class="tipos">${[['info', 'Informação'], ['atencao', 'Atenção'], ['urgente', 'Urgente']].map(([k, t]) => `<button class="tipo ${k} ${c.tipo === k ? 'on' : ''}" data-acao="com-tipo" data-t="${k}" aria-pressed="${c.tipo === k}">${t}</button>`).join('')}</div>
    <label>Para quem<select id="com-alvo">${opt('todos', 'Todos')}${opt('Ida', 'Quem vai (ida)')}${opt('Volta', 'Quem volta')}${ons.map((o) => opt(chaveOnibus(o), `Só o ônibus: ${o.sentido} das ${o.saida} (${L.diasTexto(o)})`)).join('')}</select></label>
    <label>Fica no ar até<input id="com-ate" type="datetime-local" value="${esc(c.ate ? paraInput(new Date(c.ate)) : '')}"></label>
    <div class="prazos"><button data-acao="com-prazo" data-d="hoje">Fim de hoje</button><button data-acao="com-prazo" data-d="amanha">Fim de amanhã</button><button data-acao="com-prazo" data-d="semana">Uma semana</button></div>
    <div class="botoes" style="margin-top:20px"><button class="btn turq" data-acao="com-salvar">${c.editando ? 'Salvar' : 'Publicar'}</button><button class="btn claro" data-acao="com-cancelar">Cancelar</button></div>`;
}
function lerFormCom() {
  const c = S.admCom; if (!c) return;
  if ($('com-titulo')) c.titulo = $('com-titulo').value.trim().slice(0, 70);
  if ($('com-texto')) c.texto = $('com-texto').value.trim().slice(0, 600);
  if ($('com-alvo')) c.alvo = $('com-alvo').value;
  if ($('com-ate') && $('com-ate').value) { const d = new Date($('com-ate').value); if (!Number.isNaN(d.getTime())) c.ate = d.toISOString(); }
}
async function gravarComunicados(lista, ok) {
  try {
    const agora = Date.now();
    // guarda no máximo 40: os vencidos há mais tempo saem primeiro
    const l = [...lista].sort((a, b) => (b.ate ? new Date(b.ate).getTime() : 9e15) - (a.ate ? new Date(a.ate).getTime() : 9e15)).slice(0, 40)
      .filter((c) => !c.ate || new Date(c.ate).getTime() > agora - 30 * 86400000);
    await Sinal.gravarRotas('avisos', l);
    S.comunicados = l; await pref.set('comunicados', l);
    toast(ok); return true;
  } catch (e) { toast(e && e.code === 'permission-denied' ? 'Só o administrador pode mudar os comunicados.' : 'Não consegui salvar. Confira a internet.'); return false; }
}
async function salvarComunicado() {
  lerFormCom(); const c = S.admCom; if (!c) return;
  if ((c.titulo || '').length < 3) { toast('Escreva um título (pelo menos 3 letras).'); return; }
  if (c.ate && new Date(c.ate).getTime() <= Date.now()) { toast('A data de "fica no ar até" já passou.'); return; }
  const { editando, ...limpo } = c;
  const novo = { ...limpo, tipo: ['info', 'atencao', 'urgente'].includes(c.tipo) ? c.tipo : 'info', alvo: c.alvo || 'todos', criado: c.criado || new Date().toISOString() };
  const lista = [novo, ...(S.comunicados || []).filter((x) => x.id !== c.id)];
  if (await gravarComunicados(lista, editando ? 'Comunicado atualizado.' : 'Comunicado publicado.')) { S.admCom = null; S.comVistos = [...S.comVistos, novo.id]; renderAdmin(); renderResultado(); }
}
async function apagarComunicado(id) {
  if (await gravarComunicados((S.comunicados || []).filter((x) => x.id !== id), 'Comunicado apagado.')) { renderAdmin(); renderResultado(); }
}

// Feriados e pontos facultativos (vão no rascunho das rotas e valem ao publicar).
const dataLonga = (k) => { const [y, m, dd] = k.split('-').map(Number); const d = new Date(y, m - 1, dd); return `${cap(L.NOMES_DIAS[d.getDay()])}, ${String(dd).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`; };
function blocoFeriadosAdm() {
  const d = dadosRasc(); const hoje = hojeChave();
  const e = S.admFer || { data: '', nome: '', tipo: 'feriado' };
  const futuros = (d.feriados || []).filter((x) => x.data >= hoje);
  const ed = (k) => rascunho().feriados && k in rascunho().feriados && JSON.stringify(rascunho().feriados[k]) !== JSON.stringify((patchBase().feriados || {})[k]);
  return `<p class="mini"><b>Feriado</b>: os ônibus de segunda a sexta e de segunda a sábado não rodam; os de domingo rodam, com aviso. <b>Ponto facultativo</b>: tudo roda, com aviso de que os horários podem mudar.</p>
    <h3>${e.editando ? `Mudar ${esc(dataLonga(e.editando))}` : 'Acrescentar um dia'}</h3>
    <div class="grade"><label>Dia<input id="fer-data" type="date" value="${esc(e.data)}"></label><label>Nome<input id="fer-nome" maxlength="60" value="${esc(e.nome)}" placeholder="Ex.: Feriado municipal"></label></div>
    <div class="tipos"><button class="tipo ${e.tipo === 'feriado' ? 'on' : ''}" data-acao="fer-tipo" data-t="feriado" aria-pressed="${e.tipo === 'feriado'}">Feriado</button><button class="tipo ${e.tipo === 'facultativo' ? 'on' : ''}" data-acao="fer-tipo" data-t="facultativo" aria-pressed="${e.tipo === 'facultativo'}">Ponto facultativo</button></div>
    <div class="botoes"><button class="btn turq" data-acao="fer-salvar">Guardar no rascunho</button>${e.editando ? '<button class="btn claro" data-acao="fer-cancelar">Cancelar</button>' : ''}</div>
    <h3>Próximos dias (${futuros.length})</h3>
    ${futuros.map((x) => `<div class="adm-it"><div><b>${esc(dataLonga(x.data))}</b><small>${esc(x.nome)}. ${x.tipo === 'feriado' ? 'Feriado' : 'Ponto facultativo'}.</small></div>${ed(x.data) ? '<span class="tag">editado</span>' : ''}<button class="link" data-acao="fer-editar" data-d="${x.data}">Mudar</button><button class="link perigo" data-acao="fer-tirar" data-d="${x.data}">Tirar</button></div>`).join('') || '<p class="mini">Nenhum dia especial daqui para a frente.</p>'}`;
}
function lerFormFer() { const e = S.admFer || (S.admFer = { data: '', nome: '', tipo: 'feriado' }); if ($('fer-data')) e.data = $('fer-data').value; if ($('fer-nome')) e.nome = $('fer-nome').value.trim().slice(0, 60); return e; }
function salvarFeriadoAdm() {
  const e = lerFormFer();
  if (!/^\d{4}-\d\d-\d\d$/.test(e.data || '')) { toast('Escolha o dia.'); return; }
  if ((e.nome || '').length < 2) { toast('Escreva o nome do dia (ex.: Feriado municipal).'); return; }
  const r = rascunho(); r.feriados = r.feriados || {};
  if (e.editando && e.editando !== e.data) r.feriados[e.editando] = null;
  r.feriados[e.data] = { nome: e.nome, tipo: e.tipo === 'facultativo' ? 'facultativo' : 'feriado' };
  S.admFer = null; renderAdmin(); toast('Guardado no rascunho. Toque em Publicar para valer para todos.');
}

// Destino: nome e lugar (vão no rascunho das rotas).
function blocoDestinoAdm() {
  const b = dadosRasc().brf;
  return `<p class="mini">O lugar para onde as idas vão e de onde as voltas saem. O nome aparece no app inteiro, como em "Ir para ${esc(b.nome || 'MBRF')}".</p>
    <label>Nome do destino<input id="dest-nome" maxlength="30" value="${esc(b.nome || '')}"></label>
    <button class="btn claro" data-acao="dest-nome">Guardar o nome no rascunho</button>
    <h3>Lugar no mapa</h3>
    <p class="mini">Hoje em ${Number(b.lat).toFixed(5)}, ${Number(b.lng).toFixed(5)}. Os ônibus de ida param de compartilhar a viagem quando chegam a 300 m daqui.</p>
    <button class="btn claro" data-acao="dest-mapa">${icone('pin')}Mudar o lugar no mapa</button>`;
}
function renderFolhaDestino() {
  const c = centroEscolha(); const antes = dadosRasc().brf;
  montarFolhaEscolha($('folha'), 'destino', `<div class="alca"></div>
    <h3 style="margin-top:0">Lugar de ${esc(DEST())}</h3>
    <p class="mini">Arraste o mapa até a entrada onde os ônibus param.</p>`,
  `${c && antes ? `<p class="mini">Movido ${Math.round(L.km(antes, c) * 1000)} m.</p>` : ''}
    <div class="botoes"><button class="btn turq" data-acao="mp-salvar" ${c ? '' : 'disabled'}>Guardar no rascunho</button></div>`,
  '<div class="botoes"><button class="btn claro" data-acao="mp-cancelar">Cancelar</button></div>');
}
function salvarDestinoAdmin() {
  const c = centroEscolha(); if (!c) return;
  const r = rascunho(); r.brf = { ...(r.brf || {}), lat: Math.round(c.lat * 1e6) / 1e6, lng: Math.round(c.lng * 1e6) / 1e6 };
  S.admSec = 'rotas'; S.admAba = 'destino'; sairEscolha();
  toast('Lugar guardado no rascunho. Toque em Publicar para valer para todos.');
}

// Pessoas: códigos, aparelhos liberados, administradores e bloqueados no chat.
function carregarAdm(chave, fn) {
  if (S[chave] === undefined || S[chave] === null) {
    S[chave] = 'carregando';
    fn().then((l) => { S[chave] = l; atualizarAdm(); }).catch((e) => { S[chave] = e && e.code === 'permission-denied' ? 'regras' : 'erro'; atualizarAdm(); });
  }
  return S[chave];
}
const idCurto = (u) => (u ? `${u.slice(0, 6)}…${u.slice(-4)}` : '');
function blocoPessoasAdm() {
  const quando = (d) => (d ? `${nomeDia(d)} às ${hhmmDe(d)}` : '');
  const acessos = carregarAdm('admAcessos', Sinal.listarAcessos);
  const admins = carregarAdm('admAdmins', Sinal.listarAdmins);
  const bloq = carregarAdm('admBloq', Sinal.listarBloqueados);
  const estado = (v, vazio) => (v === 'carregando' ? '<p class="mini">Carregando…</p>' : v === 'erro' ? '<p class="mini">Não consegui carregar. Confira a internet.</p>'
    : v === 'regras' ? '<p class="mini">Para usar esta parte, publique as regras novas do Firebase (arquivo firestore.rules desta versão).</p>' : Array.isArray(v) && !v.length ? `<p class="mini">${vazio}</p>` : '');
  return `${blocoCodigos()}
    <h3>Aparelhos liberados${Array.isArray(acessos) ? ` (${acessos.length})` : ''}</h3>
    ${estado(acessos, 'Nenhum aparelho liberado por código ainda.')}
    ${Array.isArray(acessos) && acessos.length ? `<details><summary class="mini">Ver a lista</summary>${acessos.map((a) => `<div class="adm-it"><div><b>Código ${esc(a.codigo ? L.mostrarCodigo(a.codigo) : '?')}</b><small>Entrou ${esc(quando(a.em))}. Aparelho ${esc(idCurto(a.uid))}.</small></div><button class="link perigo" data-acao="acesso-tirar" data-u="${esc(a.uid)}">Tirar acesso</button></div>`).join('')}</details>` : ''}
    <h3>Administradores</h3>
    ${estado(admins, 'Nenhum administrador.')}
    ${Array.isArray(admins) ? admins.map((a) => `<div class="adm-it"><div><b>${a.uid === S.meuUid ? 'Este aparelho (você)' : `Aparelho ${esc(idCurto(a.uid))}`}</b><small>${a.em ? `Desde ${esc(quando(a.em))}.` : 'Criado pelo console do Firebase.'}</small></div>${a.uid === S.meuUid ? '' : `<button class="link perigo" data-acao="adm-tirar-admin" data-u="${esc(a.uid)}">Tirar</button>`}</div>`).join('') : ''}
    ${admins !== 'regras' ? `<label>ID do aparelho do novo administrador<input id="adm-novo-uid" maxlength="128" autocomplete="off" spellcheck="false" placeholder="A pessoa vê em Perfil → Sobre"></label>
    <button class="btn claro" data-acao="adm-add-admin">${icone('mais')}Tornar administrador</button>
    <p class="mini">O administrador vê e muda tudo nesta área. Dê só para quem você confia.</p>` : ''}
    <h3>Bloqueados no chat</h3>
    ${estado(bloq, 'Ninguém bloqueado.')}
    ${Array.isArray(bloq) ? bloq.map((x) => `<div class="adm-it"><div><b>Aparelho ${esc(idCurto(x.uid))}</b><small>${x.em ? `Bloqueado ${esc(quando(x.em))}.` : ''}</small></div><button class="link" data-acao="adm-desbloquear" data-u="${esc(x.uid)}">Desbloquear</button></div>`).join('') : ''}`;
}

// Chat de hoje: todas as mensagens, por ônibus.
function blocoChatAdm() {
  const l = carregarAdm('admMsgs', () => Sinal.mensagensDoDia(hojeChave()));
  if (l === 'carregando') return '<p class="mini">Carregando as mensagens de hoje…</p>';
  if (!Array.isArray(l)) return '<p class="mini">Não consegui carregar. Confira a internet. <button class="link" data-acao="adm-msgs">Tentar de novo</button></p>';
  if (!l.length) return '<p class="mini">Nenhuma mensagem hoje. As mensagens somem sozinhas quando o ônibus chega.</p><button class="link" data-acao="adm-msgs">Atualizar</button>';
  const grupos = new Map();
  for (const m of l) { if (!grupos.has(m.chave)) grupos.set(m.chave, []); grupos.get(m.chave).push(m); }
  return `<p class="mini">${plural(l.length, 'mensagem', 'mensagens')} hoje. Apagar tira a mensagem do chat de todos; bloquear impede a pessoa de escrever.</p>
    <button class="link" data-acao="adm-msgs">Atualizar</button>
    ${[...grupos].map(([chave, ms]) => `<h3>${esc(rotuloChave(chave))} (${ms.length})</h3>${ms.map((m) => `<div class="adm-it"><div><b>${esc(m.nome || 'um colega')} às ${hhmmDe(m.quando)}</b><small>${esc(m.texto)}</small></div>
      <button class="link perigo" data-acao="admmsg-apagar" data-id="${esc(m.id)}">Apagar</button>${m.uid !== S.meuUid ? `<button class="link perigo" data-acao="admmsg-bloquear" data-u="${esc(m.uid)}">Bloquear</button>` : ''}</div>`).join('')}`).join('')}`;
}

// Funções e textos do app (rotas/config): vale para todos ao salvar.
function blocoAppAdm() {
  const c = S.admConf || (S.admConf = { funcoes: { ...((S.conf && S.conf.funcoes) || {}) }, textos: { aviso: '', sobre: '', contato: '', ...((S.conf && S.conf.textos) || {}) } });
  return `<h3>Funções</h3><p class="mini">Desligue o que não quiser que os colegas usem. Muda para todos ao salvar.</p>
    ${FUNCOES.map(([k, t, sub]) => `<label class="troca"><input type="checkbox" data-conf-funcao="${k}" ${c.funcoes[k] !== false ? 'checked' : ''}><span><b>${t}</b><small>${sub}</small></span></label>`).join('')}
    <h3>Textos</h3>
    <label>Aviso de responsabilidade (no tutorial e no Sobre)<textarea id="conf-aviso" rows="5" maxlength="800" placeholder="Vazio: usa o texto padrão.">${esc(c.textos.aviso || '')}</textarea></label>
    <label>Sobre o app<textarea id="conf-sobre" rows="3" maxlength="500" placeholder="Vazio: usa o texto padrão.">${esc(c.textos.sobre || '')}</textarea></label>
    <label>WhatsApp do administrador<input id="conf-contato" inputmode="tel" maxlength="20" value="${esc(c.textos.contato || '')}" placeholder="Ex.: 81 99999-9999"></label>
    <p class="mini">Com o número, aparece "Falar com o administrador" no Perfil de todos.</p>
    <button class="btn turq largo" data-acao="conf-salvar">Salvar para todos</button>`;
}
async function salvarConfigAdm() {
  const funcoes = {};
  document.querySelectorAll('[data-conf-funcao]').forEach((i) => { if (!i.checked) funcoes[i.dataset.confFuncao] = false; });
  const contato = ($('conf-contato').value || '').trim().slice(0, 20);
  if (contato && !linkWhats(contato)) { toast('O WhatsApp precisa ter DDD e número, como 81 99999-9999.'); return; }
  const c = { funcoes, textos: { aviso: ($('conf-aviso').value || '').trim().slice(0, 800), sobre: ($('conf-sobre').value || '').trim().slice(0, 500), contato } };
  try {
    await Sinal.gravarRotas('config', c);
    S.admConf = null; receberConfig(c); renderAdmin(); toast('Salvo. Os colegas recebem ao abrir o app.');
  } catch (e) { toast(e && e.code === 'permission-denied' ? 'Só o administrador pode mudar isso.' : 'Não consegui salvar. Confira a internet.'); }
}
async function acaoAdm(fn, ok, recarregar) {
  try { await fn(); toast(ok); for (const k of recarregar) S[k] = null; S.admResumo = null; renderAdmin(); }
  catch (e) { toast(e && e.code === 'permission-denied' ? 'Sem permissão. Confira se as regras novas do Firebase foram publicadas.' : 'Não consegui. Confira a internet.'); }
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
        await PushNotifications.createChannel({ id: 'novidades', name: 'Versões novas do app', description: `Avisa quando sai uma atualização do ${NOME_APP}`, importance: 4, visibility: 1 }).catch(() => {});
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
    if (r !== 'granted') { toast(`Sem permissão de notificação. Libere nos ajustes do iPhone para o ${NOME_APP}.`); return; }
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
  if (ehIphone() && !pushWebPossivel()) return `<p class="mini">🔔 Para receber avisos com o app fechado, primeiro adicione o ${NOME_APP} à Tela de Início (iOS 16.4 ou mais novo).</p>`;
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
  $('ajustes').innerHTML = `<div class="painel pergunta versao-nova" role="dialog" aria-modal="true" aria-label="Versão nova do ${NOME_APP}">
    <img src="img/marca.png" class="logo" alt="">
    <h2>Versão nova do ${NOME_APP}</h2>
    <p class="mini" style="text-align:center">${web ? 'A versão nova já foi baixada. Toque em <b>Atualizar agora</b> para usar.'
      : `A versão <b>${esc(versao)}</b> está disponível. Você tem a <b>${esc(S.versaoApp || '?')}</b>.`}</p>
    ${web ? '' : '<p class="mini" style="text-align:center">Depois de baixar, abra o arquivo e toque em <b>Atualizar</b>. Seus favoritos, lembretes e o código de acesso continuam.</p>'}
    <button class="btn turq" data-acao="versao-agora" data-v="${esc(versao)}">${web ? '🔄 Atualizar agora' : '⬇️ Baixar a versão nova'}</button>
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
  return `<label class="troca forte"><input type="checkbox" id="su-ativo" ${su.ativo ? 'checked' : ''}><span><b>🧏 Aviso sem som: vibrar e piscar</b><br><small>Para quem não escuta o aviso${NATIVO ? '. Troca o som pela vibração forte e pela tela cheia.' : '. No iPhone funciona com o app aberto.'}</small></span></label>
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
  id: '2026-12-vai-e-volta-push',
  itens: [
    ['🔔', 'Aviso de versão nova com o app fechado', 'Quando sair versão nova, o celular avisa mesmo com o app fechado. No iPhone, ligue em Perfil → Avisos e som.'],
    ['🚌', `Agora o app se chama ${NOME_APP}`, 'Nome novo, com o mesmo ícone e as mesmas funções.'],
    ['⏱️', 'Seu ônibus primeiro', 'O Início abre mostrando quanto falta para o seu ônibus passar e em qual ponto.'],
    ['📣', 'Comunicados', 'Avisos do administrador sobre atraso, feriado ou mudança de rota aparecem no Início e na aba Avisos.'],
    ['👤', 'Aba Perfil', 'Seus ônibus, a casa, a parada, o turno e os ajustes ficam num lugar só.'],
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
  { aba: 'inicio', sel: '.segmento', t: 'Ida ou volta?', x: () => `Toque em <b>Ir para ${esc(DEST())}</b> ou <b>Voltar para casa</b>. Com o seu turno salvo, o app já abre no sentido certo.` },
  { aba: 'inicio', sel: '#painel-proximo', t: 'Este é o seu ônibus', x: 'Mostra quanto falta, em qual ponto pegar e a hora. Toque em <b>Avisar</b> para o celular tocar antes de ele passar.' },
  { aba: 'inicio', sel: '#filtro', t: 'De onde e a que horas', x: 'O app usa onde você está e o seu turno. Toque numa linha para mudar o lugar, a hora ou o dia.' },
  { aba: 'mapa', sel: '.ped', t: 'Marque onde você pega', x: 'Toque no ponto em que você pega <b>este</b> ônibus. Não está na lista? Toque em <b>Marcar no mapa</b> e arraste até o lugar.' },
  { aba: 'mapa', sel: '.troca.vou', t: 'Vou pegar, chat e ao vivo', x: 'Marque <b>Vou pegar</b> para ver onde o ônibus está e entrar no chat dele. No horário, toque em <b>Estou no ônibus</b> para ajudar os colegas e em <b>Chegou!</b> quando ele parar no seu ponto.' },
  { aba: 'mapa', sel: '[data-acao=er-onibus]', t: 'Rota ou ponto errado?', x: 'Toque aqui e conte o que está errado. Também dá para mandar pelo <b>Perfil → Reportar um problema</b>.' },
  { aba: 'lembretes', sel: '#lembretes .sec', t: 'Avisos', x: 'Aqui ficam os comunicados do administrador (atraso, feriado, mudança de rota) e os lembretes que você marcou.' },
  { aba: 'perfil', sel: '#perfil .grupo', t: 'Seu perfil', x: 'Salve seu <b>turno</b> e suas <b>2 folgas</b>, a sua casa e a sua parada. Os ajustes de aviso e som também ficam aqui. Pronto, é isso!' },
];
function abrirTutorial() { fecharAjustes(); S.tour = { i: 0, aceite: false }; mostrarPasso(); }
async function fimTutorial() {
  clearInterval(tourVigia);
  $('tour').hidden = true; $('tour').innerHTML = ''; S.tour = null;
  await pref.set('tutorialVisto', true);
  await pref.set('novidadesVistas', NOVIDADES.id); // quem acabou de ver o tutorial não precisa das novidades
  irPara('inicio');
}

function mostrarPasso() {
  const t = S.tour; if (!t) return;
  const el = $('tour'); el.hidden = false;
  const p = PASSOS[t.i];
  if (p.aviso) {
    el.innerHTML = `<div class="tour-fundo centro"><div class="tour-aviso" role="dialog" aria-label="Aviso importante">
      <img src="img/marca.png" alt="" class="logo">
      <h2>Bem-vindo ao ${NOME_APP}</h2><p>Em 1 minuto eu te mostro como usar.</p>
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
      <div class="passo-t">Passo ${t.i} de ${total}</div>
      <div style="font-size:52px">🧏</div>
      <h2>Você é surdo ou não escuta bem o celular?</h2>
      <p>O ${NOME_APP} pode avisar <b>sem som</b>: <b>vibração forte</b>, <b>tela cheia piscando</b>${NATIVO ? ' (mesmo com o celular bloqueado)' : ''} e uma <b>contagem regressiva</b> grande quando o ônibus estiver chegando.</p>
      <button class="btn vermelho" data-acao="tour-surdo">Sim, ligar o aviso sem som</button>
      <button class="btn claro" data-acao="tour-prox">Não, obrigado</button>
      <p class="mini">Dá para mudar depois em Perfil → Acessibilidade.</p>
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
      <div class="passo">Passo ${n} de ${total}</div>
      <h3>${p.t}</h3><p>${typeof p.x === 'function' ? p.x() : p.x}</p>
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
    <img src="img/marca.png" class="logo" alt="">
    <h2>${NOME_APP}</h2>
    <p>Os horários e os pontos do seu ônibus de trabalho, com aviso antes de ele passar.</p>
    <label class="gate-rot" for="cod-entrada">Código de acesso</label>
    <input id="cod-entrada" class="codigo" maxlength="9" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="XXXX-XXXX" inputmode="text">
    <button class="btn turq" data-acao="portao-entrar">Entrar</button>
    <div id="portao-msg" class="gate-msg" role="alert">${esc(msg)}</div>
    <small>Cada código funciona uma vez só. Não tem código? Peça a quem te mandou o app. Só nesta primeira vez precisa de internet.</small>
    <div class="gate-id">ID deste aparelho<br><button class="link claro" data-acao="portao-copiar" id="portao-id">carregando…</button><br>
      <button class="link claro" data-acao="portao-admin">Já sou administrador</button></div>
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
  toast(admin ? 'Modo administrador: a Administração fica no Perfil.' : `Pronto! Bem-vindo ao ${NOME_APP}.`);
  reouvir(); reouvirVivo(); reouvirChat(); ouvirExtras();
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
function copiarId() { copiarTexto(S.meuUid || '', 'ID copiado.', $('portao-id')); }
function copiarTexto(t, ok, el = null) {
  if (!t) return;
  (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject())
    .then(() => toast(ok))
    .catch(() => { if (el) { const r = document.createRange(); r.selectNodeContents(el); const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r); } toast('Segure o texto e toque em Copiar.'); });
}
// Com acesso salvo: confere no servidor (sem travar se estiver sem internet).
async function conferirAcesso() {
  try {
    const sit = await Sinal.situacaoAcesso();
    if (sit === 'sem') { S.acesso = false; S.admin = false; await pref.set('acesso', false); mostrarPortao('O acesso deste aparelho foi retirado. Peça um código novo.'); return; }
    S.admin = await Sinal.souAdmin();
    if (S.aba === 'perfil') renderPerfil();
  } catch { /* sem internet: continua liberado */ }
}
function gerarAleatorio() {
  const a = new Uint32Array(8); crypto.getRandomValues(a);
  return [...a].map((x) => L.LETRAS_CODIGO[x % L.LETRAS_CODIGO.length]).join('');
}
const textoCodigo = (c) => `🚌 ${NOME_APP}: seu código de acesso é ${L.mostrarCodigo(c)} (vale uma vez só).\n${LINKS_TEXTO}`;
function blocoCodigos() {
  if (S.codigos === null) {
    S.codigos = 'carregando';
    Sinal.listarCodigos().then((l) => { S.codigos = l; atualizarAdm(); })
      .catch(() => { S.codigos = 'erro'; atualizarAdm(); });
  }
  const quando = (d) => (d ? `${nomeDia(d)} ${hhmmDe(d)}` : '');
  const lista = Array.isArray(S.codigos) ? S.codigos.map((c) => `<div class="cod"><code>${L.mostrarCodigo(c.codigo)}</code>${c.usado
    ? `<span class="st2 usado">usado ${esc(quando(c.usadoEm))}</span>${c.usadoPor ? `<button class="link" data-acao="cod-tirar" data-u="${esc(c.usadoPor)}" data-c="${c.codigo}">tirar acesso</button>` : ''}`
    : `<span class="st2 livre">livre</span><button class="link" data-acao="cod-apagar" data-c="${c.codigo}">apagar</button>`}</div>`).join('') : '';
  return `<h3>Códigos de acesso</h3>
    <button class="btn turq largo" data-acao="cod-gerar">${icone('mais')}Gerar código novo</button>
    ${S.codigoNovo ? `<div class="novo2">Código novo, ainda não usado:<code>${L.mostrarCodigo(S.codigoNovo)}</code><button class="btn claro" data-acao="cod-zap">${icone('zap')}Mandar no WhatsApp</button></div>` : ''}
    ${S.codigos === 'carregando' ? '<p class="mini">Carregando os códigos…</p>' : S.codigos === 'erro' ? '<p class="mini">Não consegui carregar os códigos. <button class="link" data-acao="cod-atualizar">Tentar de novo</button></p>' : lista || '<p class="mini">Nenhum código ainda.</p>'}
    <p class="mini">Cada código libera um aparelho, uma vez só. "Tirar acesso" trava o app daquela pessoa na próxima vez que ele abrir com internet.</p>`;
}
async function gerarCodigo() {
  try { S.codigoNovo = await Sinal.criarCodigo(gerarAleatorio); S.codigos = null; renderAdmin(); toast(`Código ${L.mostrarCodigo(S.codigoNovo)} criado.`); }
  catch (e) { toast(e && e.code === 'permission-denied' ? 'Só o administrador pode gerar códigos.' : 'Não consegui gerar o código. Confira a internet.'); }
}
async function apagarCod(c) {
  try { await Sinal.apagarCodigo(c); if (S.codigoNovo === c) S.codigoNovo = null; S.codigos = null; renderAdmin(); toast('Código apagado.'); }
  catch { toast('Não consegui apagar o código.'); }
}
async function tirarAcessoDe(uid, c) {
  try { await Sinal.tirarAcesso(uid); S.codigos = null; S.admAcessos = null; renderAdmin(); toast(`Acesso do código ${L.mostrarCodigo(c)} retirado.`); }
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
    Sinal.listarErros().then((l) => { S.erros = l; atualizarAdm(); })
      .catch(() => { S.erros = 'erro'; atualizarAdm(); });
  }
  if (!Array.isArray(S.erros)) {
    return `<p class="mini">${S.erros === 'erro' ? 'Não consegui carregar. <button class="link" data-acao="erros-atualizar">Tentar de novo</button>' : 'Carregando…'}</p>`;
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
  return `<p class="mini">${novos ? `${plural(novos, 'problema novo', 'problemas novos')}. ` : ''}Mandados pelo app, com a versão e o modelo do celular. A localização não vem.</p>
    ${lista || '<p class="mini">Nenhum erro reportado.</p>'}
    <button class="link" data-acao="erros-atualizar">Atualizar lista</button>`;
}
async function mudarErro(id, status) {
  try {
    if (status) await Sinal.marcarErro(id, status); else await Sinal.apagarErro(id);
    S.erros = null; S.admResumo = null; renderAdmin();
  } catch { toast('Não consegui atualizar. Confira a internet.'); }
}

// ---------------------------------------------------------------- Ajustes (cada grupo abre numa folha, a partir do Perfil)
const TITULOS_AJ = { turno: 'Meu turno', avisos: 'Avisos e som', busca: 'Distância e horários', acess: 'Acessibilidade', nome: 'Seu nome', sobre: `Sobre o ${NOME_APP}` };
const AVISO_PADRAO = 'As rotas, os pontos e os horários deste aplicativo são os <b>informados pela empresa de transporte</b>. A hora em cada ponto é uma <b>estimativa</b>.<br><br>O aplicativo e quem o criou <b>não se responsabilizam</b> por erros nas rotas, atrasos, mudanças de horário ou ônibus perdido. Na dúvida, confirme com a empresa de ônibus.';
const textoDoAdm = (k) => (S.conf && S.conf.textos && String(S.conf.textos[k] || '').trim()) || '';
function textoResponsabilidade() { const t = textoDoAdm('aviso'); return t ? esc(t).replace(/\n/g, '<br>') : AVISO_PADRAO; }
function textoSobre() {
  const t = textoDoAdm('sobre');
  return t ? esc(t).replace(/\n/g, '<br>') : `O ${NOME_APP} mostra os horários e os pontos do ônibus de trabalho até ${esc(DEST())}, com aviso antes de ele passar. A hora em cada ponto é estimada pela distância entre os pontos.`;
}
function abrirAjustes(secao) {
  if (secao) S.ajSec = secao;
  const sec = S.ajSec || 'avisos';
  const pn0 = $('ajustes').querySelector('[data-ajustes]');
  const rolagem = pn0 && !$('ajustes').hidden && pn0.dataset.ajustes === sec ? pn0.scrollTop : 0;
  const op = (v, atual, txt) => `<option value="${v}" ${String(v) === String(atual) ? 'selected' : ''}>${txt}</option>`;
  let corpo = '';
  if (sec === 'turno') {
    const t = S.turno || { entrada: '07:00', saida: '16:48', folgas: [6, 0] };
    if (!S.folgasEdit) S.folgasEdit = [...(L.folgasDoTurno(t) || [])];
    corpo = `<p class="mini">Com o turno salvo, o app já abre no ônibus certo e não avisa nas suas folgas.</p>
      <div class="grade"><label>Entrada<input id="aj-entrada" type="time" value="${esc(t.entrada)}"></label><label>Saída<input id="aj-saida" type="time" value="${esc(t.saida)}"></label></div>
      <label>Meus 2 dias de folga (toque para marcar)</label>
      <div class="dsem">${[1, 2, 3, 4, 5, 6, 0].map((d) => `<button data-folga="${d}" class="${S.folgasEdit.includes(d) ? 'folga' : ''}" aria-pressed="${S.folgasEdit.includes(d)}">${L.CURTO_DIAS[d]}</button>`).join('')}</div>
      <p class="mini" id="folgas-txt">${textoFolgasEdit()}</p>
      <div class="botoes"><button class="btn vermelho" data-acao="salvar-turno">Salvar turno</button>${S.turno ? '<button class="btn claro" data-acao="apagar-turno">Apagar turno</button>' : ''}</div>`;
  } else if (sec === 'avisos') {
    const som = S.cfg.som || { tipo: 'padrao' };
    const opSom = (tipo, titulo, sub) => `<button class="som ${som.tipo === tipo ? 'on' : ''}" data-acao="som-${tipo}" aria-pressed="${som.tipo === tipo}"><span class="r"></span><span class="tx">${titulo}<small>${sub}</small></span></button>`;
    corpo = `<label>Avisar antes de o ônibus passar<select id="aj-aviso">${[5, 10, 15, 20, 30, 45].map((v) => op(v, S.cfg.aviso, v + ' min')).join('')}</select></label>
      <button class="btn vermelho" data-acao="salvar-cfg">Salvar</button>
      ${NATIVO ? `<h3>Som do aviso</h3>
      ${opSom('padrao', 'Som de notificação do celular', 'O som normal de notificações')}
      ${opSom('alarme', 'Toque de alarme do celular', som.tipo === 'alarme' ? `Escolhido: ${esc(som.titulo)}. Toque para trocar` : 'Escolher um dos toques de alarme')}
      ${opSom('arquivo', 'Som personalizado', som.tipo === 'arquivo' ? `Escolhido: ${esc(som.titulo)}. Toque para trocar` : 'Escolher um áudio do celular (até 5 MB)')}
      <button class="btn claro" data-acao="som-ouvir">▶ Ouvir o som escolhido</button>
      <p class="mini">Os toques de alarme tocam no volume do alarme, mesmo com o celular no silencioso (depende do celular).</p>` : '<p class="mini">Na versão de iPhone o aviso usa o som de notificação do celular.</p>'}
      <button class="btn claro" data-acao="testar">${icone('sino')}Testar o aviso agora</button>
      ${blocoPushAjustes()}`;
  } else if (sec === 'busca') {
    corpo = `<label>Andar no máximo até o ponto<select id="aj-km">${[0.5, 1, 1.5, 2, 3, 5].map((v) => op(v, S.cfg.maxKm, String(v).replace('.', ',') + ' km')).join('')}</select></label>
      <label>Na ida, chegar no máximo antes do horário<select id="aj-janela">${[30, 60, 90, 120, 180].map((v) => op(v, S.cfg.janela, L.duracao(v))).join('')}</select></label>
      <p class="mini">Na volta, o app mostra os ônibus que saem até esse tempo depois do horário pedido.</p>
      <button class="btn vermelho" data-acao="salvar-cfg">Salvar</button>`;
  } else if (sec === 'acess') {
    corpo = blocoAcessibilidade();
  } else if (sec === 'nome') {
    corpo = `<label>Seu nome nos sinais e no chat<input id="aj-nome" maxlength="40" value="${esc(S.nome)}" placeholder="Ex.: Andrey" autocomplete="given-name"></label>
      <p class="mini">Deixe vazio para aparecer como "um colega".</p>
      <button class="btn vermelho" data-acao="salvar-nome">Salvar</button>`;
  } else if (sec === 'sobre') {
    corpo = `<p>${textoSobre()}</p>${S.dados.feriados_fonte ? `<p class="mini">${esc(S.dados.feriados_fonte)}</p>` : ''}
      <div class="aviso-texto"><b>⚠️ Aviso</b><br>${textoResponsabilidade()}</div>
      <h3>Horários</h3>
      <p class="mini">Versão ${esc(S.dados.versao)}, atualizada em ${esc(S.dados.atualizado)}. O app procura horários novos sozinho quando tem internet.</p>
      <button class="btn claro" data-acao="atualizar">Procurar horários novos</button>
      <h3>Versão do app</h3>
      ${NATIVO ? `<p class="mini">Você está na versão ${esc(S.versaoApp || '?')}.</p>
      <button class="btn claro" data-acao="procurar-atualizacao">🔄 Procurar atualização</button>
      ${blocoAtualizacao(false)}` : '<p class="mini">Na versão de iPhone o app se atualiza sozinho quando você abre com internet.</p>'}
      ${Sinal.ATIVO ? `<h3>ID deste aparelho</h3><p class="mini">O administrador usa este número para dar acesso de administrador. Toque para copiar.</p>
      <button class="id-aparelho" data-acao="copiar-id">${esc(S.meuUid || 'Abra com internet para ver')}</button>` : ''}
      <p class="autor">Criado por <b>Andrey Erick</b></p>
      <p class="mini">Mapa: OpenFreeMap · © OpenMapTiles · dados © colaboradores do OpenStreetMap. Letra Barlow (SIL Open Font License).</p>`;
  }
  const titulo = TITULOS_AJ[sec] || 'Ajustes';
  $('ajustes').innerHTML = `<div class="painel" role="dialog" data-ajustes="${sec}" aria-label="${esc(titulo)}">
    <div class="cab"><h2>${esc(titulo)}</h2><button class="ic-btn" data-acao="fechar" aria-label="Fechar">${icone('x')}</button></div>${corpo}</div>`;
  $('ajustes').hidden = false;
  if (rolagem) $('ajustes').querySelector('.painel').scrollTop = rolagem;
}
// O painel aberto é um dos ajustes (e não o formulário de erro ou uma pergunta)?
const ajustesAbertos = () => !$('ajustes').hidden && !!$('ajustes').querySelector('[data-ajustes]');
const fecharAjustes = () => { $('ajustes').hidden = true; S.folgasEdit = null; S.origemAberta = false; if (S.aba === 'perfil') renderPerfil(); };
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
    return `🚌 Pega o ônibus das ${o.saida} no ponto ${paradaNome || ''}${p && p.min != null ? ` (passa ~${L.hhmm(p.min)})` : ''}. Chega em ${DEST()} às ${o.chegada}. Roda ${dias}.\n\n${NOME_APP}: ${LINKS_TEXTO}`;
  }
  return `🚌 Volta das ${o.saida} saindo de ${DEST()}. ${paradaNome ? `Desce no ${paradaNome}${p && p.min != null ? ` (~${L.hhmm(p.min)})` : ''}` : 'Porta a porta'}. Roda ${dias}.\n\n${NOME_APP}: ${LINKS_TEXTO}`;
}
const zap = (txt) => abrirLink('https://wa.me/?text=' + encodeURIComponent(txt));

// ---------------------------------------------------------------- abas e eventos
function irPara(aba) {
  if (aba === 'favoritos') aba = 'perfil';
  S.aba = aba;
  document.querySelectorAll('.aba').forEach((s) => s.classList.toggle('ativa', s.id === 'aba-' + aba));
  document.querySelectorAll('.nav button').forEach((b) => { const on = b.dataset.aba === aba; b.classList.toggle('on', on); if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  if (aba === 'mapa') { renderMapa(); reouvir(); reouvirVivo(); reouvirChat(); garantirMapa().then(() => { if (S.mapa) { S.mapa.resize(); desenharRota(); desenharVivo(); } }); }
  if (aba === 'lembretes') renderLembretes();
  if (aba === 'perfil') renderPerfil();
  window.scrollTo(0, 0);
}
function renderTudo() {
  renderForm(); renderLugar(); renderResultado();
  if (S.aba === 'mapa') renderMapa();
  if (S.aba === 'lembretes') renderLembretes();
  if (S.aba === 'perfil') renderPerfil();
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
  const b = ev.target.closest('[data-acao],[data-sentido],[data-dia],[data-origem],[data-aba],[data-folga],.bus,.op');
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
    if (S.origemAberta) fecharAjustes();
    if (S.origem === 'gps' && S.gpsEstado !== 'ok') pegarGPS(); else renderTudo();
    if (S.aba === 'mapa') renderMapa();
    return;
  }
  const a = b.dataset.acao;
  const it = b.dataset.i !== undefined && S.resultado ? S.resultado.itens[Number(b.dataset.i)] : null;
  if (!a && (b.classList.contains('bus') || b.classList.contains('op'))) { const k = S.resultado && S.resultado.itens[Number(b.dataset.i)]; if (k) { selecionar(k); fixar(); irPara('mapa'); } return; }
  ev.stopPropagation();
  switch (a) {
    case 'gps': pegarGPS(true); break;
    case 'ajustes': irPara('perfil'); break;
    case 'origem': abrirOrigem(); break;
    case 'perfil-turno': abrirAjustes('turno'); break;
    case 'perfil-avisos': abrirAjustes('avisos'); break;
    case 'perfil-busca': abrirAjustes('busca'); break;
    case 'perfil-acess': abrirAjustes('acess'); break;
    case 'perfil-nome': abrirAjustes('nome'); break;
    case 'perfil-sobre': abrirAjustes('sobre'); break;
    case 'salvar-nome': S.nome = (($('aj-nome') && $('aj-nome').value) || '').trim().slice(0, 40); await pref.set('nome', S.nome); fecharAjustes(); renderForm(); toast(S.nome ? `Seus sinais vão aparecer como ${S.nome}.` : 'Seus sinais vão aparecer como "um colega".'); break;
    case 'copiar-id': copiarTexto(S.meuUid || '', 'ID copiado.'); break;
    case 'falar-adm': { const u = linkWhats(textoDoAdm('contato')); if (u) abrirLink(u); else toast('O número do administrador não está certo.'); break; }
    case 'ver-amanha': S.data = L.maisDias(L.soDia(new Date()), 1); S.sel = null; renderTudo(); toast('Mostrando o de amanhã.'); break;
    case 'fav-sel': { const s = itemSelecionado(); if (s) { await alternarFav(chaveOnibus(s.o), s.parada ? s.parada.nome : null); if (S.aba === 'mapa') renderMapa(); } break; }
    case 'zap-sel': { const s = itemSelecionado(); if (s) zap(mensagem(s.o, s.parada ? s.parada.nome : null)); break; }
    case 'com-fechar': S.comFechados = [...new Set([...S.comFechados, b.dataset.id])].slice(-80); await pref.set('comFechados', S.comFechados); renderResultado(); break;
    case 'painel': abrirPainel('geral'); break;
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
      else if (S.escolhaModo === 'destino') salvarDestinoAdmin();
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
    case 'cod-atualizar': S.codigos = null; renderAdmin(); break;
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
    case 'novidades-acess': await pref.set('novidadesVistas', NOVIDADES.id); abrirAjustes('acess'); setTimeout(() => { const e = $('su-ativo'); if (e) e.scrollIntoView({ block: 'center' }); }, 100); break;
    case 'tour-surdo': await mudarSurdo('ativo', true); fecharAjustes(); proximoPasso(); break;
    case 'instalar-fechar': S.instalarFechado = true; await pref.set('instalarFechado', true); renderResultado(); break;
    case 'adm-abrir': S.rasc = null; S.trajs = null; S.esperas = null; abrirAdmin('onibus'); break;
    case 'adm-voltar':
      if (S.admEdit) S.admEdit = null; else if (S.admCom) S.admCom = null; else if (S.admFer && S.admFer.editando) S.admFer = null; else { S.admSec = 'geral'; S.admResumo = null; }
      renderAdmin(); break;
    case 'adm-sec': { const [sec, aba] = b.dataset.s.split(':'); S.admSec = sec; if (aba) S.admAba = aba; S.admEdit = null; S.admCom = null; S.admBusca = '';
      if (sec === 'rotas' && !S.rasc) { S.trajs = null; S.esperas = null; }
      if (sec === 'pessoas') { S.admAcessos = null; S.admAdmins = null; S.admBloq = null; S.codigos = null; }
      if (sec === 'chat') S.admMsgs = null;
      if (sec === 'erros') S.erros = null;
      if (sec === 'app') S.admConf = null;
      renderAdmin(); $('adm-corpo').scrollTop = 0; break; }
    case 'adm-resumo': S.admResumo = null; renderAdmin(); break;
    case 'com-novo': S.admCom = { id: idNovo(), tipo: 'info', alvo: 'todos', titulo: '', texto: '', ate: prazoCom('amanha').toISOString() }; renderAdmin(); break;
    case 'com-tipo': lerFormCom(); S.admCom.tipo = b.dataset.t; renderAdmin(); break;
    case 'com-prazo': lerFormCom(); S.admCom.ate = prazoCom(b.dataset.d).toISOString(); renderAdmin(); break;
    case 'com-salvar': await salvarComunicado(); break;
    case 'com-cancelar': S.admCom = null; renderAdmin(); break;
    case 'com-editar': { const c = (S.comunicados || []).find((x) => x.id === b.dataset.id); if (c) { S.admCom = { ...c, editando: true }; renderAdmin(); $('adm-corpo').scrollTop = 0; } break; }
    case 'com-apagar': await apagarComunicado(b.dataset.id); break;
    case 'com-limpar': { const at = new Set(ativosCom().map((c) => c.id)); if (await gravarComunicados((S.comunicados || []).filter((c) => at.has(c.id)), 'Vencidos apagados.')) renderAdmin(); break; }
    case 'fer-tipo': lerFormFer().tipo = b.dataset.t; renderAdmin(); break;
    case 'fer-salvar': salvarFeriadoAdm(); break;
    case 'fer-cancelar': S.admFer = null; renderAdmin(); break;
    case 'fer-editar': { const x = (dadosRasc().feriados || []).find((y) => y.data === b.dataset.d); if (x) { S.admFer = { ...x, editando: x.data }; renderAdmin(); $('adm-corpo').scrollTop = 0; } break; }
    case 'fer-tirar': { const r = rascunho(); r.feriados = r.feriados || {}; r.feriados[b.dataset.d] = null; renderAdmin(); toast('Tirado no rascunho. Toque em Publicar para valer para todos.'); break; }
    case 'dest-nome': { const nm = ($('dest-nome').value || '').trim().replace(/\s+/g, ' ').slice(0, 30); if (nm.length < 2) { toast('Escreva o nome do destino.'); break; } const r = rascunho(); r.brf = { ...(r.brf || {}), nome: nm }; renderAdmin(); toast('Nome guardado no rascunho. Toque em Publicar para valer para todos.'); break; }
    case 'dest-mapa': abrirEscolha(null, 'destino', dadosRasc().brf); break;
    case 'acesso-tirar': await acaoAdm(() => Sinal.tirarAcesso(b.dataset.u), 'Acesso retirado. O app da pessoa trava na próxima vez que abrir com internet.', ['admAcessos', 'codigos']); break;
    case 'adm-add-admin': { const u = ($('adm-novo-uid').value || '').trim(); if (u.length < 10 || /\s/.test(u)) { toast('Cole o ID completo do aparelho (a pessoa vê em Perfil → Sobre).'); break; } await acaoAdm(() => Sinal.criarAdmin(u), 'Pronto: esse aparelho agora é administrador.', ['admAdmins']); break; }
    case 'adm-tirar-admin': await acaoAdm(() => Sinal.tirarAdmin(b.dataset.u), 'Esse aparelho não é mais administrador.', ['admAdmins']); break;
    case 'adm-desbloquear': await acaoAdm(() => Sinal.desbloquear(b.dataset.u), 'Desbloqueado no chat.', ['admBloq']); break;
    case 'adm-msgs': S.admMsgs = null; renderAdmin(); break;
    case 'admmsg-apagar': await acaoAdm(() => Sinal.apagarMensagem(b.dataset.id), 'Mensagem apagada.', ['admMsgs']); break;
    case 'admmsg-bloquear': await acaoAdm(() => Sinal.bloquearNoChat(b.dataset.u), 'Bloqueado: essa pessoa não escreve mais no chat.', ['admMsgs', 'admBloq']); break;
    case 'conf-salvar': await salvarConfigAdm(); break;
    case 'adm-fechar': if (mudancas()) toast('O rascunho fica guardado até você publicar ou descartar.'); fecharAdmin(); break;
    case 'adm-aba': S.admAba = b.dataset.a; S.admBusca = ''; S.admEdit = null; S.admFer = null; renderAdmin(); $('adm-corpo').scrollTop = 0; break;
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
    case 'adm-publicar': await publicarRotas(); S.admResumo = null; break;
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
    case 'er-voltar': fecharAjustes(); break;
    case 'erro-ok': await mudarErro(b.dataset.id, 'resolvido'); break;
    case 'erro-apagar': await mudarErro(b.dataset.id, null); break;
    case 'erros-atualizar': S.erros = null; renderAdmin(); break;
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
      await agendar([{ nid: 99999, chave: '', parada: '', quando: new Date(Date.now() + 5000).toISOString(), title: `🚌 ${NOME_APP}`, body: 'Teste: os avisos estão funcionando.' }]);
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
      const v = (id, atual) => ($(id) ? Number($(id).value) : atual);
      S.cfg = { ...S.cfg, aviso: v('aj-aviso', S.cfg.aviso), maxKm: v('aj-km', S.cfg.maxKm), janela: v('aj-janela', S.cfg.janela) };
      await pref.set('cfg', S.cfg); await reagendarFavoritos(); fecharAjustes(); renderTudo(); toast('Ajustes salvos.'); break;
    }
    case 'atualizar': await atualizarDados(true); if (ajustesAbertos()) abrirAjustes(); break;
    case 'zap-app': zap(`🚌 ${NOME_APP}: horários e pontos do ônibus de trabalho até ${DEST()}, com aviso antes de o ônibus passar.\n${LINKS_TEXTO}`); break;
    default: break;
  }
}

function ligarEventos() {
  document.addEventListener('click', aoClicar);
  document.addEventListener('input', (ev) => {
    if (ev.target.id === 'adm-busca') { S.admBusca = ev.target.value; const pos = ev.target.selectionStart; renderAdmin(); const i = $('adm-busca'); if (i) { i.focus(); i.setSelectionRange(pos, pos); } }
  });
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && ev.target.id === 'chat-texto') { ev.preventDefault(); enviarChat(); }
    if ((ev.key === 'Enter' || ev.key === ' ') && ev.target.classList && ev.target.classList.contains('op')) { ev.preventDefault(); ev.target.click(); }
  });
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
  window.addEventListener('focusout', (ev) => { if (ev.target && ['hora', 'data'].includes(ev.target.id)) setTimeout(renderFiltro, 0); });
  if (NATIVO) {
    App.addListener('backButton', () => {
      if (!$('alerta').hidden) fecharAlerta(false);
      else if (!$('portao').hidden) App.exitApp();
      else if (!$('chat').hidden) fecharChat();
      else if (!$('admin').hidden) { if (S.admEdit) { S.admEdit = null; renderAdmin(); } else if (S.admCom) { S.admCom = null; renderAdmin(); } else if (S.admSec && S.admSec !== 'geral') { S.admSec = 'geral'; S.admResumo = null; renderAdmin(); } else fecharAdmin(); }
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
    if (S.aba === 'inicio') renderResultado(); // contagem do letreiro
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
  if (S.acesso) { buscarPatch(); enviarPendentes(); ouvirExtras(); }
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
  S.conf = await pref.get('conf', null);
  S.comunicados = await pref.get('comunicados', []);
  S.comVistos = await pref.get('comVistos', []);
  S.comFechados = await pref.get('comFechados', []);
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
    Sinal.iniciar().then((uid) => {
      S.meuUid = uid;
      if (!S.acesso) return;
      conferirAcesso(); reouvir(); reouvirVivo(); reouvirChat(); enviarPendentes(); ouvirExtras();
      Sinal.limparChatsVencidos().catch(() => {});
      prepararPush();
      buscarPatch(); enviarTrajetosPendentes();
      if (S.compSalvo && S.fixo && S.fixo.embarcado && S.compSalvo.chave === S.fixo.chave && Date.now() - S.compSalvo.desde < 2 * 3600000) iniciarCompartilhar(true); if (S.vou.length) Sinal.salvarVou(S.vou).catch(() => {});
    }).catch(() => { S.sinalErro = true; });
  }
}

// Só no build de teste das fotos das telas (DEMO=1): expõe o estado. No app de verdade este trecho nem existe.
if (typeof __DEMO__ !== 'undefined' && __DEMO__) window.__app = { S, renderTudo, renderAdmin, abrirPainel, irPara, abrirAjustes, renderResultado };
iniciar();
