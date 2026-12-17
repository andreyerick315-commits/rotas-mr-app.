// "Sinalizar chegada": troca de sinais entre colaboradores pelo Firebase (Firestore + login anônimo).
// Só funciona com FIREBASE_CONFIG preenchido. Nada aqui roda se ATIVO for false.
import { FIREBASE_CONFIG } from './firebase-config.js';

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
  fb = { a, db, auth, fs };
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
