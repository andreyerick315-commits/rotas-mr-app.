// "Sinalizar chegada": troca de sinais entre colaboradores pelo Firebase (Firestore + login anônimo).
// Só funciona com FIREBASE_CONFIG preenchido. Nada aqui roda se ATIVO for false.
import { FIREBASE_CONFIG } from './firebase-config.js';

export const ATIVO = !!(FIREBASE_CONFIG && FIREBASE_CONFIG.projectId);

let fb = null;          // módulos e instâncias, carregados só se ATIVO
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
  await setDoc(doc(fb.db, 'colaboradores', uid), { onibus: onibus.slice(0, 20), atualizado: serverTimestamp() });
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
  await addDoc(collection(fb.db, 'sinais'), {
    uid, chave, dia, ponto: String(ponto).slice(0, 60), nome: String(nome || '').slice(0, 40),
    lat: Math.round(lat * 1e5) / 1e5, lng: Math.round(lng * 1e5) / 1e5,
    quando: serverTimestamp(), expira: Timestamp.fromMillis(Date.now() + 2 * 86400000),
  });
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
