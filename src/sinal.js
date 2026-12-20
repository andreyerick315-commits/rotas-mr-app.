// Recursos em grupo pelo Firebase (Firestore + login anônimo): sinais, ao vivo, chat, códigos, rotas editadas, comunicados e painel do administrador.
// Só funciona com FIREBASE_CONFIG preenchido. Nada aqui roda se ATIVO for false.
import { FIREBASE_CONFIG } from './firebase-config.js';
import { CapacitorHttp } from '@capacitor/core';

export const ATIVO = !!(FIREBASE_CONFIG && FIREBASE_CONFIG.projectId);

let fb = null;          // módulos e instâncias, carregados só se ATIVO

// Sem internet o Firestore segura a gravação e a promessa não termina: aqui ela desiste em "ms".
function comTempo(p, ms = 10000) {
  return Promise.race([p, new Promise((_, nao) => setTimeout(() => nao(Object.assign(new Error('sem resposta'), { code: 'timeout' })), ms))]);
}
let pronto = null;      // Promise do login

async function carregar() {
  const [{ initializeApp }, auth, fs] = await Promise.all([
    import('firebase/app'), import('firebase/auth'), import('firebase/firestore'),
  ]);
  const app = initializeApp(FIREBASE_CONFIG);
  // initializeAuth (e não getAuth): dentro do app Android o getAuth fica esperando um popup que não existe.
  const a = auth.initializeAuth(app, { persistence: [auth.indexedDBLocalPersistence, auth.browserLocalPersistence] });
  const db = fs.initializeFirestore(app, { experimentalAutoDetectLongPolling: true });
  fb = { app, a, db, auth, fs };
  if (!a.currentUser) await auth.signInAnonymously(a);
  return a.currentUser.uid;
}

export function iniciar() {
  if (!ATIVO) return Promise.resolve(null);
  if (!pronto) pronto = carregar().catch((e) => { pronto = null; throw e; });
  return pronto;
}

export async function meuId() { return iniciar(); }

// Lista de ônibus que eu vou pegar (só as chaves; sem nome, para ninguém montar lista de quem pega o quê).
export async function salvarVou(onibus) {
  const uid = await iniciar(); if (!uid) return;
  const { doc, setDoc, serverTimestamp } = fb.fs;
  await comTempo(setDoc(doc(fb.db, 'colaboradores', uid), { onibus: onibus.slice(0, 20), atualizado: serverTimestamp() }));
}

export async function contar(chave) {
  if (!(await iniciar())) return null;
  const { collection, query, where, getCountFromServer } = fb.fs;
  const r = await getCountFromServer(query(collection(fb.db, 'colaboradores'), where('onibus', 'array-contains', chave)));
  return r.data().count;
}

export async function enviar({ chave, dia, ponto, lat, lng, nome }) {
  const uid = await iniciar(); if (!uid) return;
  const { collection, addDoc, serverTimestamp, Timestamp } = fb.fs;
  await comTempo(addDoc(collection(fb.db, 'sinais'), {
    uid, chave, dia, ponto: String(ponto).slice(0, 60), nome: String(nome || '').slice(0, 40),
    lat: Math.round(lat * 1e5) / 1e5, lng: Math.round(lng * 1e5) / 1e5,
    quando: serverTimestamp(), expira: Timestamp.fromMillis(Date.now() + 2 * 86400000),
  }));
}

// Ouve os sinais de hoje dos ônibus dados. cb(lista, novos) — novos = os que chegaram agora.
export async function ouvir(chaves, dia, cb) {
  if (!chaves.length || !(await iniciar())) return () => {};
  const { collection, query, where, onSnapshot } = fb.fs;
  const q = query(collection(fb.db, 'sinais'), where('dia', '==', dia), where('chave', 'in', chaves.slice(0, 30)));
  let primeira = true;
  return onSnapshot(q, (snap) => {
    const lista = snap.docs.map((d) => {
      const x = d.data({ serverTimestamps: 'estimate' });
      return { id: d.id, ...x, quando: x.quando ? x.quando.toDate() : new Date() };
    });
    const novos = primeira ? [] : snap.docChanges().filter((c) => c.type === 'added').map((c) => lista.find((l) => l.id === c.doc.id)).filter(Boolean);
    primeira = false;
    cb(lista, novos, fb.a.currentUser ? fb.a.currentUser.uid : null);
  }, () => cb(null, [], null));
}

// ---------------------------------------------------------------- acesso por código
export async function souAdmin() {
  const uid = await iniciar(); if (!uid) return false;
  const { doc, getDoc } = fb.fs;
  return (await comTempo(getDoc(doc(fb.db, 'admins', uid)))).exists();
}
// 'ok' | 'sem' (não tem acesso no servidor). Erro de rede: lança.
export async function situacaoAcesso() {
  const uid = await iniciar(); if (!uid) return 'ok';
  const { doc, getDoc } = fb.fs;
  if ((await comTempo(getDoc(doc(fb.db, 'acessos', uid)))).exists()) return 'ok';
  return (await souAdmin()) ? 'ok' : 'sem';
}
// Usa o código: 'ok' | 'nao-existe' | 'usado'. Erro de rede: lança.
export async function usarCodigo(codigo) {
  const uid = await iniciar();
  const { doc, getDoc, writeBatch, serverTimestamp } = fb.fs;
  const ref = doc(fb.db, 'convites', codigo);
  const c = await comTempo(getDoc(ref));
  if (!c.exists()) return 'nao-existe';
  if (c.data().usado) return c.data().usadoPor === uid ? 'ok' : 'usado';
  const b = writeBatch(fb.db);
  b.update(ref, { usado: true, usadoPor: uid, usadoEm: serverTimestamp() });
  b.set(doc(fb.db, 'acessos', uid), { codigo, em: serverTimestamp() });
  await comTempo(b.commit());
  return 'ok';
}
export async function criarCodigo(gerar) {
  const uid = await iniciar();
  const { doc, setDoc, serverTimestamp } = fb.fs;
  for (let i = 0; i < 5; i++) {
    const codigo = gerar();
    try {
      await comTempo(setDoc(doc(fb.db, 'convites', codigo), { criadoPor: uid, criadoEm: serverTimestamp(), usado: false }));
      return codigo;
    } catch (e) { if (i === 4 || e.code !== 'permission-denied') throw e; } // já existia (raríssimo): tenta outro
  }
  return null;
}
export async function listarCodigos() {
  if (!(await iniciar())) return [];
  const { collection, query, orderBy, limit, getDocs } = fb.fs;
  const r = await getDocs(query(collection(fb.db, 'convites'), orderBy('criadoEm', 'desc'), limit(40)));
  return r.docs.map((d) => {
    const x = d.data({ serverTimestamps: 'estimate' });
    return { codigo: d.id, usado: !!x.usado, usadoPor: x.usadoPor || null, usadoEm: x.usadoEm ? x.usadoEm.toDate() : null, criadoEm: x.criadoEm ? x.criadoEm.toDate() : null };
  });
}
export async function apagarCodigo(codigo) {
  await iniciar(); const { doc, deleteDoc } = fb.fs;
  await deleteDoc(doc(fb.db, 'convites', codigo));
}
export async function tirarAcesso(uid) {
  await iniciar(); const { doc, deleteDoc } = fb.fs;
  await deleteDoc(doc(fb.db, 'acessos', uid));
}

// ---------------------------------------------------------------- "Chegou"
const idRegistro = (uid, chave, ponto, dia) => {
  let h = 7; for (const ch of `${chave}|${ponto}|${dia}`) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return `${uid}_${dia}_${Math.abs(h).toString(36)}`;
};
export async function registrarChegada({ chave, ponto, dia, minuto }) {
  const uid = await iniciar();
  const { doc, setDoc, serverTimestamp } = fb.fs;
  await comTempo(setDoc(doc(fb.db, 'registros', idRegistro(uid, chave, ponto, dia)), { uid, chave, ponto, dia, minuto, quando: serverTimestamp() }));
}
// Registros dos últimos "dias" dias desse ônibus: [{ponto, minuto, dia}]
export async function registros(chave, desdeDia) {
  if (!(await iniciar())) return [];
  const { collection, query, where, limit, getDocs } = fb.fs;
  const r = await getDocs(query(collection(fb.db, 'registros'), where('chave', '==', chave), limit(500)));
  return r.docs.map((d) => d.data()).filter((x) => x.dia >= desdeDia).map((x) => ({ ponto: x.ponto, minuto: x.minuto, dia: x.dia }));
}

// ---------------------------------------------------------------- reportar erros
// r.id fixo: reenviar o mesmo relato não duplica (a 2ª gravação vira "update" e a regra recusa = já chegou).
export async function reportarErro(r) {
  const uid = await iniciar(); if (!uid) throw new Error('sem firebase');
  const { doc, setDoc, serverTimestamp } = fb.fs;
  const t = (v, n) => String(v || '').slice(0, n);
  try {
    await comTempo(setDoc(doc(fb.db, 'erros', r.id), {
    uid, tipo: t(r.tipo, 40), texto: t(r.texto, 1000), onibus: t(r.onibus, 80), ponto: t(r.ponto, 60),
    versao: t(r.versao, 30), aparelho: t(r.aparelho, 300), logs: t(r.logs, 2000), nome: t(r.nome, 40),
    quando: serverTimestamp(), status: 'novo',
    }));
  } catch (e) {
    if (e.code === 'permission-denied' && r.tentativas > 0) return; // já tinha sido gravado antes
    throw e;
  }
}
export async function listarErros() {
  if (!(await iniciar())) return [];
  const { collection, query, orderBy, limit, getDocs } = fb.fs;
  const r = await getDocs(query(collection(fb.db, 'erros'), orderBy('quando', 'desc'), limit(30)));
  return r.docs.map((d) => { const x = d.data({ serverTimestamps: 'estimate' }); return { id: d.id, ...x, quando: x.quando ? x.quando.toDate() : null }; });
}
export async function marcarErro(id, status) {
  await iniciar(); const { doc, updateDoc } = fb.fs;
  await updateDoc(doc(fb.db, 'erros', id), { status });
}
export async function apagarErro(id) {
  await iniciar(); const { doc, deleteDoc } = fb.fs;
  await deleteDoc(doc(fb.db, 'erros', id));
}

// ---------------------------------------------------------------- localização ao vivo ("Estou no ônibus")
// Com o app em segundo plano o Android freia a internet do WebView depois de ~5 min, então quem compartilha
// grava pela API REST do Firestore usando o HTTP nativo do Capacitor (CapacitorHttp).
const BASE = () => `https://firestore.googleapis.com/v1/projects/${FIREBASE_CONFIG.projectId}/databases/(default)/documents`;
let token = { valor: null, expira: 0, refresh: null };
async function tokenAtual() {
  await iniciar();
  const u = fb.a.currentUser;
  if (!token.valor) {
    const r = await u.getIdTokenResult();
    token = { valor: r.token, expira: new Date(r.expirationTime).getTime(), refresh: u.refreshToken };
  }
  if (Date.now() > token.expira - 5 * 60000) {
    const r = await CapacitorHttp.post({
      url: `https://securetoken.googleapis.com/v1/token?key=${FIREBASE_CONFIG.apiKey}`,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      data: { grant_type: 'refresh_token', refresh_token: token.refresh || u.refreshToken },
    });
    const j = typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
    if (r.status !== 200 || !j.id_token) throw Object.assign(new Error('token'), { code: 'token' });
    token = { valor: j.id_token, expira: Date.now() + Number(j.expires_in || 3600) * 1000, refresh: j.refresh_token || token.refresh };
  }
  return token.valor;
}
export async function enviarAoVivo({ chave, dia, ponto, lat, lng, prec }) {
  const uid = await iniciar(); if (!uid) return;
  const t = await tokenAtual();
  const nome = `projects/${FIREBASE_CONFIG.projectId}/databases/(default)/documents/aoVivo/${uid}`;
  const r = await CapacitorHttp.post({
    url: `${BASE()}:commit`,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` },
    data: { writes: [{
      update: { name: nome, fields: {
        chave: { stringValue: String(chave).slice(0, 80) }, dia: { stringValue: dia }, ponto: { stringValue: String(ponto).slice(0, 60) },
        lat: { doubleValue: Math.round(lat * 1e5) / 1e5 }, lng: { doubleValue: Math.round(lng * 1e5) / 1e5 },
        prec: { integerValue: String(Math.min(9999, Math.round(prec || 0))) },
        expira: { timestampValue: new Date(Date.now() + 3 * 3600000).toISOString() },
      } },
      updateTransforms: [{ fieldPath: 'quando', setToServerValue: 'REQUEST_TIME' }],
    }] },
  });
  if (r.status >= 300) throw Object.assign(new Error('aoVivo ' + r.status), { code: 'http-' + r.status });
}
export async function pararAoVivo() {
  const uid = await iniciar(); if (!uid) return;
  const t = await tokenAtual();
  await CapacitorHttp.request({ method: 'DELETE', url: `${BASE()}/aoVivo/${uid}`, headers: { Authorization: `Bearer ${t}` } });
}
// Quem espera: posições ao vivo de hoje desses ônibus. cb(lista)
export async function ouvirAoVivo(chaves, dia, cb) {
  if (!chaves.length || !(await iniciar())) return () => {};
  const { collection, query, where, onSnapshot } = fb.fs;
  const q = query(collection(fb.db, 'aoVivo'), where('dia', '==', dia), where('chave', 'in', chaves.slice(0, 30)));
  return onSnapshot(q, (snap) => {
    cb(snap.docs.map((d) => { const x = d.data({ serverTimestamps: 'estimate' }); return { uid: d.id, ...x, quando: x.quando ? x.quando.toDate() : new Date() }; }));
  }, () => cb(null));
}

// ---------------------------------------------------------------- chat do ônibus
// Uma coleção só (mensagens), filtrada por ônibus e dia. "fim" = quando o ônibus chega: depois disso qualquer
// aparelho com acesso pode apagar (o primeiro app aberto faz a limpeza).
export async function enviarMensagem({ chave, dia, texto, nome, fim }) {
  const uid = await iniciar();
  const { collection, addDoc, serverTimestamp, Timestamp } = fb.fs;
  await comTempo(addDoc(collection(fb.db, 'mensagens'), {
    uid, chave, dia, texto: String(texto).slice(0, 300), nome: String(nome || '').slice(0, 40),
    quando: serverTimestamp(), fim: Timestamp.fromDate(fim),
  }));
}
export async function ouvirChat(chaves, dia, cb) {
  if (!chaves.length || !(await iniciar())) return () => {};
  const { collection, query, where, onSnapshot } = fb.fs;
  const q = query(collection(fb.db, 'mensagens'), where('dia', '==', dia), where('chave', 'in', chaves.slice(0, 30)));
  let primeira = true;
  return onSnapshot(q, (snap) => {
    const lista = snap.docs.map((d) => { const x = d.data({ serverTimestamps: 'estimate' }); return { id: d.id, ...x, quando: x.quando ? x.quando.toDate() : new Date(), fim: x.fim ? x.fim.toDate() : null }; });
    const novas = primeira ? [] : snap.docChanges().filter((c) => c.type === 'added').map((c) => lista.find((l) => l.id === c.doc.id)).filter(Boolean);
    primeira = false;
    cb(lista, novas);
  }, () => cb(null, []));
}
export async function apagarMensagem(id) {
  await iniciar(); const { doc, deleteDoc } = fb.fs;
  await comTempo(deleteDoc(doc(fb.db, 'mensagens', id)));
}
// Limpa as mensagens de ônibus que já chegaram (regra só deixa apagar depois do "fim").
export async function limparChatsVencidos() {
  if (!(await iniciar())) return 0;
  const { collection, query, where, getDocs, deleteDoc, Timestamp, limit } = fb.fs;
  const r = await comTempo(getDocs(query(collection(fb.db, 'mensagens'), where('fim', '<', Timestamp.now()), limit(200))));
  await Promise.all(r.docs.map((d) => deleteDoc(d.ref).catch(() => {})));
  return r.size;
}
export async function bloquearNoChat(uid) {
  await iniciar(); const { doc, setDoc, serverTimestamp } = fb.fs;
  await comTempo(setDoc(doc(fb.db, 'bloqueados', uid), { em: serverTimestamp() }));
}

// ---------------------------------------------------------------- rotas editadas pelo administrador
// rotas/patch = { versao, json, em }  ·  rotas/anterior = a versão antes da última publicação (para desfazer)
export async function lerPatch() {
  if (!(await iniciar())) return null;
  const { doc, getDoc } = fb.fs;
  const r = await comTempo(getDoc(doc(fb.db, 'rotas', 'patch')));
  if (!r.exists()) return null;
  const x = r.data();
  try { return { ...JSON.parse(x.json || '{}'), versao: x.versao || 0 }; } catch { return null; }
}
export async function publicarPatch(patch) {
  await iniciar();
  const { doc, getDoc, writeBatch, serverTimestamp } = fb.fs;
  const atual = await comTempo(getDoc(doc(fb.db, 'rotas', 'patch')));
  const versao = (atual.exists() ? atual.data().versao || 0 : 0) + 1;
  const { versao: _v, ...corpo } = patch;
  const b = writeBatch(fb.db);
  if (atual.exists()) b.set(doc(fb.db, 'rotas', 'anterior'), atual.data());
  b.set(doc(fb.db, 'rotas', 'patch'), { versao, json: JSON.stringify(corpo), em: serverTimestamp() });
  await comTempo(b.commit());
  return versao;
}
export async function desfazerPatch() {
  await iniciar();
  const { doc, getDoc, setDoc, deleteDoc, serverTimestamp } = fb.fs;
  const ant = await comTempo(getDoc(doc(fb.db, 'rotas', 'anterior')));
  const atual = await comTempo(getDoc(doc(fb.db, 'rotas', 'patch')));
  const versao = (atual.exists() ? atual.data().versao || 0 : 0) + 1;
  if (ant.exists()) await comTempo(setDoc(doc(fb.db, 'rotas', 'patch'), { versao, json: ant.data().json, em: serverTimestamp() }));
  else await comTempo(setDoc(doc(fb.db, 'rotas', 'patch'), { versao, json: '{}', em: serverTimestamp() }));
  await deleteDoc(doc(fb.db, 'rotas', 'anterior')).catch(() => {});
}

// ---------------------------------------------------------------- trajetos (quem compartilhou, sem nome)
// Enviado pelo HTTP nativo: a viagem costuma terminar com o app em segundo plano.
export async function enviarTrajeto({ chave, dia, trilha, paradas, inicio }) {
  const uid = await iniciar(); if (!uid) return;
  const t = await tokenAtual();
  const id = Array.from(crypto.getRandomValues(new Uint8Array(10)), (x) => x.toString(16).padStart(2, '0')).join('');
  const r = await CapacitorHttp.post({
    url: `${BASE()}:commit`,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` },
    data: { writes: [{
      update: { name: `projects/${FIREBASE_CONFIG.projectId}/databases/(default)/documents/trajetos/${id}`, fields: {
        uid: { stringValue: uid }, chave: { stringValue: String(chave).slice(0, 80) }, dia: { stringValue: dia },
        trilha: { stringValue: String(trilha).slice(0, 30000) }, paradas: { stringValue: String(paradas).slice(0, 3000) },
        inicio: { integerValue: String(Math.round(inicio)) },
      } },
      currentDocument: { exists: false },
      updateTransforms: [{ fieldPath: 'quando', setToServerValue: 'REQUEST_TIME' }],
    }] },
  });
  if (r.status >= 300) throw Object.assign(new Error('trajeto ' + r.status), { code: 'http-' + r.status });
}
export async function listarTrajetos() {
  if (!(await iniciar())) return [];
  const { collection, query, orderBy, limit, getDocs } = fb.fs;
  const r = await getDocs(query(collection(fb.db, 'trajetos'), orderBy('quando', 'desc'), limit(200)));
  return r.docs.map((d) => { const x = d.data(); return { id: d.id, chave: x.chave, dia: x.dia, trilha: x.trilha, paradas: x.paradas, inicio: x.inicio, quando: x.quando ? x.quando.toDate() : null }; });
}
export async function apagarTrajeto(id) {
  await iniciar(); const { doc, deleteDoc } = fb.fs;
  await comTempo(deleteDoc(doc(fb.db, 'trajetos', id)));
}

// ---------------------------------------------------------------- "Estou aguardando no ponto"
// Quem está esperando manda onde está; vira sugestão de posição para o ponto mais perto (até 100 m).
// Um documento por aparelho e ponto (mandar de novo troca a posição). Só o administrador lê e apaga.
const idEspera = (uid, ponto) => { let h = 7; for (const ch of String(ponto)) h = (h * 31 + ch.charCodeAt(0)) | 0; return `${uid}_${Math.abs(h).toString(36)}`; };
export async function enviarEspera({ ponto, lat, lng, prec, dist }) {
  const uid = await iniciar(); if (!uid) throw new Error('sem firebase');
  const { doc, setDoc, serverTimestamp } = fb.fs;
  await comTempo(setDoc(doc(fb.db, 'esperas', idEspera(uid, ponto)), {
    uid, ponto: String(ponto).slice(0, 60), lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6,
    prec: Math.round(prec), dist: Math.round(dist), quando: serverTimestamp(),
  }));
}
export async function listarEsperas() {
  if (!(await iniciar())) return [];
  const { collection, query, orderBy, limit, getDocs } = fb.fs;
  const r = await getDocs(query(collection(fb.db, 'esperas'), orderBy('quando', 'desc'), limit(300)));
  return r.docs.map((d) => { const x = d.data(); return { id: d.id, ponto: x.ponto, lat: x.lat, lng: x.lng, prec: x.prec, dist: x.dist, quando: x.quando ? x.quando.toDate() : null }; });
}
export async function apagarEspera(id) {
  await iniciar(); const { doc, deleteDoc } = fb.fs;
  await comTempo(deleteDoc(doc(fb.db, 'esperas', id)));
}

// ---------------------------------------------------------------- notificação com o app fechado (push)
// Um documento por aparelho com o "endereço" de notificação dele. Só o GitHub (conta de serviço) lê, para mandar o aviso.
export async function salvarPush(token, plataforma) {
  const uid = await iniciar(); if (!uid || !token) return;
  const { doc, setDoc, serverTimestamp } = fb.fs;
  await comTempo(setDoc(doc(fb.db, 'push', uid), { token: String(token).slice(0, 4000), plataforma, atualizado: serverTimestamp() }));
}
// Versão web: pede ao Firebase o endereço de notificação deste navegador (usa o service worker do app).
export async function tokenWeb(vapidKey, serviceWorkerRegistration) {
  if (!(await iniciar())) return null;
  const m = await import('firebase/messaging');
  if (!(await m.isSupported())) return null;
  return m.getToken(m.getMessaging(fb.app), { vapidKey, serviceWorkerRegistration });
}

// ---------------------------------------------------------------- comunicados e ajustes do app (administrador)
// rotas/avisos = { json: lista de comunicados }  ·  rotas/config = { json: funções e textos do app }
// Lê quem tem acesso; só o administrador grava (regra já existente de /rotas/{doc}).
function lerJson(x) { try { return x && x.json ? JSON.parse(x.json) : null; } catch { return null; } }
export async function ouvirRotas(nome, cb) {
  if (!(await iniciar())) return () => {};
  const { doc, onSnapshot } = fb.fs;
  return onSnapshot(doc(fb.db, 'rotas', nome), (s) => cb(s.exists() ? lerJson(s.data()) : null), () => cb(undefined));
}
export async function lerRotas(nome) {
  if (!(await iniciar())) return null;
  const { doc, getDoc } = fb.fs;
  const r = await comTempo(getDoc(doc(fb.db, 'rotas', nome)));
  return r.exists() ? lerJson(r.data()) : null;
}
export async function gravarRotas(nome, valor) {
  await iniciar();
  const { doc, setDoc, serverTimestamp } = fb.fs;
  await comTempo(setDoc(doc(fb.db, 'rotas', nome), { json: JSON.stringify(valor), em: serverTimestamp() }));
}

// ---------------------------------------------------------------- painel do administrador
// Números da visão geral. Cada contagem que falhar volta null (a tela mostra "—").
export async function resumoAdmin(dia) {
  await iniciar();
  const { collection, query, where, getCountFromServer } = fb.fs;
  const n = async (q) => { try { return (await comTempo(getCountFromServer(q))).data().count; } catch { return null; } };
  const c = (x) => collection(fb.db, x);
  const [acessos, livres, errosNovos, trajetos, esperas, mensagens, vou] = await Promise.all([
    n(c('acessos')), n(query(c('convites'), where('usado', '==', false))), n(query(c('erros'), where('status', '==', 'novo'))),
    n(c('trajetos')), n(c('esperas')), n(query(c('mensagens'), where('dia', '==', dia))), n(c('colaboradores')),
  ]);
  return { acessos, livres, errosNovos, trajetos, esperas, mensagens, vou };
}
// Quem está compartilhando a localização hoje (o app filtra os últimos minutos).
export async function aoVivoHoje(dia) {
  if (!(await iniciar())) return [];
  const { collection, query, where, getDocs } = fb.fs;
  const r = await comTempo(getDocs(query(collection(fb.db, 'aoVivo'), where('dia', '==', dia))));
  return r.docs.map((d) => { const x = d.data({ serverTimestamps: 'estimate' }); return { uid: d.id, chave: x.chave, ponto: x.ponto, quando: x.quando ? x.quando.toDate() : null }; });
}
// Aparelhos liberados (ID do aparelho, código usado e quando entrou).
export async function listarAcessos() {
  if (!(await iniciar())) return [];
  const { collection, query, orderBy, limit, getDocs } = fb.fs;
  const r = await comTempo(getDocs(query(collection(fb.db, 'acessos'), orderBy('em', 'desc'), limit(300))));
  return r.docs.map((d) => { const x = d.data({ serverTimestamps: 'estimate' }); return { uid: d.id, codigo: x.codigo || '', em: x.em ? x.em.toDate() : null }; });
}
// Administradores. Listar, criar e tirar precisa das regras novas do Firebase (firestore.rules desta versão).
export async function listarAdmins() {
  if (!(await iniciar())) return [];
  const { collection, getDocs } = fb.fs;
  const r = await comTempo(getDocs(collection(fb.db, 'admins')));
  return r.docs.map((d) => { const x = d.data({ serverTimestamps: 'estimate' }); return { uid: d.id, em: x.em && x.em.toDate ? x.em.toDate() : null }; });
}
export async function criarAdmin(uidNovo) {
  const uid = await iniciar();
  const { doc, setDoc, serverTimestamp } = fb.fs;
  await comTempo(setDoc(doc(fb.db, 'admins', uidNovo), { em: serverTimestamp(), por: uid }));
}
export async function tirarAdmin(uidOutro) {
  await iniciar(); const { doc, deleteDoc } = fb.fs;
  await comTempo(deleteDoc(doc(fb.db, 'admins', uidOutro)));
}
export async function listarBloqueados() {
  if (!(await iniciar())) return [];
  const { collection, getDocs } = fb.fs;
  const r = await comTempo(getDocs(collection(fb.db, 'bloqueados')));
  return r.docs.map((d) => { const x = d.data({ serverTimestamps: 'estimate' }); return { uid: d.id, em: x.em ? x.em.toDate() : null }; });
}
export async function desbloquear(uid) {
  await iniciar(); const { doc, deleteDoc } = fb.fs;
  await comTempo(deleteDoc(doc(fb.db, 'bloqueados', uid)));
}
// Todas as mensagens de hoje, de todos os ônibus (moderação).
export async function mensagensDoDia(dia) {
  if (!(await iniciar())) return [];
  const { collection, query, where, limit, getDocs } = fb.fs;
  const r = await comTempo(getDocs(query(collection(fb.db, 'mensagens'), where('dia', '==', dia), limit(500))));
  return r.docs.map((d) => { const x = d.data({ serverTimestamps: 'estimate' }); return { id: d.id, uid: x.uid, chave: x.chave, texto: x.texto, nome: x.nome, quando: x.quando ? x.quando.toDate() : new Date() }; })
    .sort((a, b) => b.quando - a.quando);
}
