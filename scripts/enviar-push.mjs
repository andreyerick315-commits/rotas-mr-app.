// Manda a notificação "versão nova" para todos os aparelhos (rodado pelo GitHub quando publica uma versão).
// Precisa do segredo FCM_CHAVE no GitHub: o JSON da conta de serviço do Firebase
// (Firebase > Configurações do projeto > Contas de serviço > Gerar nova chave privada). Sem ele, não faz nada.
// Uso: FCM_CHAVE='{...}' node scripts/enviar-push.mjs 1.0.15
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';

const SITE = 'https://andreyerick315-commits.github.io/rotas-mr-app./';
const versao = process.argv[2] || '';
if (!process.env.FCM_CHAVE) { console.log('FCM_CHAVE não configurada: notificação não enviada.'); process.exit(0); }

initializeApp({ credential: cert(JSON.parse(process.env.FCM_CHAVE)) });
const db = getFirestore();
const docs = (await db.collection('push').get()).docs.filter((d) => d.get('token'));
console.log(`${docs.length} aparelho(s) com notificação ligada.`);

const titulo = 'Vai e Volta: versão nova';
const texto = versao ? `A versão ${versao} está disponível. Toque para atualizar.` : 'Tem atualização do app. Toque para atualizar.';
let ok = 0, falhou = 0; const apagar = [];
for (let i = 0; i < docs.length; i += 500) {
  const lote = docs.slice(i, i + 500);
  const r = await getMessaging().sendEach(lote.map((d) => ({
    token: d.get('token'),
    notification: { title: titulo, body: texto },
    data: { tipo: 'versao', versao, titulo, texto },
    android: { priority: 'high', notification: { channelId: 'novidades', icon: 'ic_stat_onibus', color: '#1FA2AE' } },
    webpush: { fcmOptions: { link: SITE } },
  })));
  r.responses.forEach((x, k) => {
    if (x.success) { ok++; return; }
    falhou++;
    const c = x.error && x.error.code;
    // aparelho que desinstalou ou trocou de endereço: sai da lista
    if (c === 'messaging/registration-token-not-registered' || c === 'messaging/invalid-registration-token') apagar.push(lote[k].ref);
    else console.log('falha:', c, x.error && x.error.message);
  });
}
await Promise.all(apagar.map((ref) => ref.delete()));
console.log(`Enviadas: ${ok} · falharam: ${falhou} · endereços vencidos apagados: ${apagar.length}`);
