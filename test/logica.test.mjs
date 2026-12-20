// Testes da lógica (sem tela). Rodar: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as L from '../src/logica.js';

const dados = JSON.parse(fs.readFileSync(new URL('../data/rotas.json', import.meta.url)));
const d = (s) => { const [y, m, dd] = s.split('-').map(Number); return new Date(y, m - 1, dd); };

test('folgas: turno antigo Seg a Sex vira sábado e domingo', () => {
  assert.deepEqual(L.folgasDoTurno({ entrada: '07:00', saida: '16:48', dias: 'Seg a Sex' }), [6, 0]);
  assert.equal(L.folgasDoTurno({ entrada: '07:00', saida: '16:48', dias: 'Seg a Sáb' }), null);
});

test('folgas: terça e domingo não são dias de trabalho', () => {
  const t = { entrada: '07:00', saida: '16:48', folgas: [2, 0] };
  assert.equal(L.trabalhaNoDia(t, d('2026-12-15')), false); // terça
  assert.equal(L.trabalhaNoDia(t, d('2026-12-20')), false); // domingo
  assert.equal(L.trabalhaNoDia(t, d('2026-12-19')), true);  // sábado
  assert.equal(L.folgasTexto(t), 'folga terça e domingo');
});

test('folgas: volta de turno da noite conta para o dia da entrada', () => {
  const t = { entrada: '22:00', saida: '06:00', folgas: [0, 1] }; // folga dom e seg
  const volta = { sentido: 'Volta' };
  // sábado entra 22h, sai domingo 06h: viagem de trabalho
  assert.equal(L.ehViagemDeTrabalho(t, volta, new Date(2026, 11, 20, 6, 0)), true);
  // segunda 06h: veio do domingo (folga)
  assert.equal(L.ehViagemDeTrabalho(t, volta, new Date(2026, 11, 21, 6, 0)), false);
});

test('padraoDoTurno pula a folga', () => {
  const t = { entrada: '07:00', saida: '16:48', folgas: [3, 0] }; // quarta e domingo
  const agora = new Date(2026, 11, 15, 21, 0); // terça 21h, mais de 3h depois da saída
  const p = L.padraoDoTurno(t, agora, { feriados: [] });
  assert.equal(p.sentido, 'Ida');
  assert.equal(p.data.getDay(), 4); // quinta, pulou a quarta
});

test('escala vence em 6 meses', () => {
  assert.equal(L.escalaVencida({ salvoEm: '2026-01-01T00:00:00Z' }, new Date('2026-12-17')), true);
  assert.equal(L.escalaVencida({ salvoEm: '2026-11-01T00:00:00Z' }, new Date('2026-12-17')), false);
  assert.equal(L.escalaVencida({}, new Date()), false);
});

test('pertoDoTrecho: ponto no meio do trecho', () => {
  const a = { lat: -8.1, lng: -35.3 }, b = { lat: -8.1, lng: -35.28 };
  const r = L.pertoDoTrecho({ lat: -8.1, lng: -35.29 }, a, b);
  assert.ok(r.km < 0.001);
  assert.ok(Math.abs(r.t - 0.5) < 1e-6);
});

test('minha parada no meio de um trecho entra na rota com hora entre os dois pontos', () => {
  const o = dados.onibus.find((x) => x.sentido === 'Ida' && !x.porta && x.paradas.length >= 2);
  const ps = L.paradasComHora(o, dados);
  const a = ps[0], b = ps[1];
  const meio = { lat: (a.lat + b.lat) / 2, lng: (a.lng + b.lng) / 2 };
  const lista = L.onibusQuePassam(dados, meio);
  const achou = lista.find((x) => x.o === o);
  assert.ok(achou, 'o ônibus deveria passar na parada');
  assert.ok(achou.min > a.min && achou.min < b.min);

  const minha = { nome: '★ Teste', ...meio };
  const nd = L.comMinhaParada(dados, minha);
  const o2 = nd.onibus[dados.onibus.indexOf(o)];
  assert.equal(o2.paradas[1], '★ Teste');
  assert.equal(o2.ponto0, o.paradas[0]);
  const p2 = L.paradasComHora(o2, nd).find((p) => p.nome === '★ Teste');
  assert.ok(Math.abs(p2.min - achou.min) < 1.5, `hora ${p2.min} vs ${achou.min}`);
  assert.equal(dados.onibus[dados.onibus.indexOf(o)].paradas.includes('★ Teste'), false, 'não pode mexer no original');
});

test('volta: minha parada antes do 1º ponto mantém a chave (ponto0)', () => {
  const o = dados.onibus.find((x) => x.sentido === 'Volta' && !x.porta && x.paradas.length >= 2);
  const ps = L.paradasComHora(o, dados); // [MBRF, p0, ...]
  const m = { nome: '★ V', lat: ps[0].lat * 0.5 + ps[1].lat * 0.5, lng: ps[0].lng * 0.5 + ps[1].lng * 0.5 };
  const nd = L.comMinhaParada(dados, m);
  const o2 = nd.onibus[dados.onibus.indexOf(o)];
  assert.equal(o2.paradas[0], '★ V');
  assert.equal(o2.ponto0, o.paradas[0]);
});

test('longe de tudo: nenhum ônibus', () => {
  assert.equal(L.onibusQuePassam(dados, { lat: -9.5, lng: -36.5 }).length, 0);
  assert.equal(L.comMinhaParada(dados, { nome: 'x', lat: -9.5, lng: -36.5 }).onibus.every((o, i) => o === dados.onibus[i]), true);
});

test('onibusDoTurno escolhe a ida que chega antes da entrada e a volta depois da saída', () => {
  const lista = [
    { o: { sentido: 'Ida', saida: '05:55', chegada: '06:40' } },
    { o: { sentido: 'Ida', saida: '06:30', chegada: '07:15' } },
    { o: { sentido: 'Volta', saida: '17:00', chegada: '18:00' } },
    { o: { sentido: 'Volta', saida: '16:30', chegada: '17:30' } },
  ];
  const r = L.onibusDoTurno(lista, { entrada: '07:00', saida: '16:48' });
  assert.equal(r.ida.o.saida, '05:55');
  assert.equal(r.volta.o.saida, '17:00');
});

test('proximasVezes com turno pula a folga', () => {
  const o = dados.onibus.find((x) => x.sentido === 'Ida' && x.dias === 'Seg a Sex' && !x.porta);
  const desde = new Date(2026, 11, 13, 0, 0); // domingo
  const t = { entrada: '07:00', saida: '16:48', folgas: [2, 0] };
  const sem = L.proximasVezes(o, o.paradas[0], { ...dados, feriados: [] }, desde, 6);
  const com = L.proximasVezes(o, o.paradas[0], { ...dados, feriados: [] }, desde, 6, t);
  assert.equal(sem.length, 5);
  assert.equal(com.length, 4);
  assert.ok(com.every((x) => x.getDay() !== 2));
});

test('ida: prefere o último ponto da rota se for até 400 m mais longe', () => {
  const ps = [
    { nome: 'A', lat: -8.1000, lng: -35.3000 },
    { nome: 'B', lat: -8.1000, lng: -35.2970 }, // mais perto do lugar
    { nome: 'C', lat: -8.1000, lng: -35.2940 }, // ~250 m mais longe que B
    { nome: 'D', lat: -8.1000, lng: -35.2800 }, // muito longe
    { nome: 'MBRF', lat: -8.09, lng: -35.25, brf: true },
  ];
  const lugar = { lat: -8.1010, lng: -35.2972 };
  const r = L.escolherPonto(ps, lugar, 'Ida');
  assert.equal(r.p.nome, 'C');
  assert.equal(r.maisPerto.p.nome, 'B');
  const v = L.escolherPonto([ps[4], ...ps.slice(0, 4)], lugar, 'Volta');
  assert.equal(v.p.nome, 'A'); // volta: o primeiro ponto dentro da folga (A: 0,43 km; B, o mais perto: 0,15 km)
});

test('buscar respeita o ponto escolhido para o ônibus', () => {
  const o = dados.onibus.find((x) => x.id === 'I15');
  const lugar = dados.pontos['Alto José Leal'];
  const sem = L.buscar({ dados, sentido: 'Ida', lugar, data: new Date(2026, 11, 16), horaMin: 440, janela: 120, maxKm: 1.5 });
  const it = sem.itens.find((x) => x.o === o);
  assert.ok(it);
  const com = L.buscar({ dados, sentido: 'Ida', lugar, data: new Date(2026, 11, 16), horaMin: 440, janela: 120, maxKm: 1.5, preferida: (x) => (x === o ? 'Bela Vista' : null) });
  assert.equal(com.itens.find((x) => x.o === o).parada.nome, 'Bela Vista');
});

test('parada própria com chave só entra naquele ônibus', () => {
  const o = dados.onibus.find((x) => x.id === 'I15');
  const ps = L.paradasComHora(o, dados);
  const m = { nome: '★ Só 06:20', lat: (ps[2].lat + ps[3].lat) / 2, lng: (ps[2].lng + ps[3].lng) / 2, chave: 'I15' };
  const nd = L.comMinhasParadas(dados, [m], 0.3, (x) => x.id);
  const com = nd.onibus.filter((x) => x.paradas.includes('★ Só 06:20')).map((x) => x.id);
  assert.deepEqual(com, ['I15']);
});

test('horário real: mediana sem o registro fora do padrão', () => {
  assert.equal(L.horarioReal([400, 401]).mediana, null);
  const r = L.horarioReal([409, 410, 408, 411, 470]);
  assert.equal(r.mediana, 410); // mediana de 408,409,410,411 = 409,5 → 410
  assert.equal(r.n, 4);
  assert.equal(r.fora, 1);
});

test('códigos de acesso', () => {
  assert.equal(L.normalizarCodigo('k7p4-qx9m'), 'K7P4QX9M');
  assert.equal(L.codigoValido('K7P4-QX9M'), true);
  assert.equal(L.codigoValido('K7P4-QX0M'), false); // 0 não existe no alfabeto
  assert.equal(L.mostrarCodigo('K7P4QX9M'), 'K7P4-QX9M');
});

test('patch do administrador: move ponto, edita e cria ônibus, apaga', () => {
  const patch = { pontos: { 'Bela Vista': { lat: -8.12, lng: -35.30 }, 'Ponto Novo': { lat: -8.11, lng: -35.29, cidade: 'Vitória de Santo Antão' } },
    onibus: { I01: null, X1: { sentido: 'Ida', saida: '06:00', chegada: '06:50', dias: 'Seg a Sex', paradas: ['Ponto Novo'], porta: false, regiao: 'Vitória de Santo Antão' } } };
  const nd = L.aplicarPatch(dados, patch);
  assert.equal(nd.pontos['Bela Vista'].lat, -8.12);
  assert.equal(nd.pontos['Bela Vista'].cidade, dados.pontos['Bela Vista'].cidade);
  assert.ok(!nd.onibus.some((o) => o.id === 'I01'));
  assert.equal(nd.onibus.find((o) => o.id === 'X1').editado, true);
  assert.equal(dados.pontos['Bela Vista'].lat !== -8.12, true, 'não mexe no original');
});

test('tempos reais substituem a estimativa e o meio é interpolado', () => {
  const o = { ...dados.onibus.find((x) => x.id === 'I15') };
  const ps0 = L.paradasComHora(o, dados);
  o.tempos = { [ps0[0].nome]: 0, [ps0[2].nome]: 20 };
  const ps = L.paradasComHora(o, dados);
  assert.equal(ps[2].min, L.paraMin(o.saida) + 20);
  assert.ok(ps[1].min > ps[0].min && ps[1].min < ps[2].min);
  assert.equal(ps[2].real, true);
});

test('trilha: simplifica, codifica, acha parada e tempos', () => {
  const t0 = Date.UTC(2026, 11, 17, 9, 20);
  const pts = [];
  for (let i = 0; i <= 100; i++) pts.push({ lat: -8.10, lng: -35.30 + i * 0.0003, t: t0 + i * 5000 });
  for (let k = 1; k <= 8; k++) pts.push({ lat: -8.10, lng: -35.30 + 100 * 0.0003, t: t0 + 500000 + k * 5000 }); // parado 40 s
  const s = L.simplificar(pts);
  assert.ok(s.length < 10, `simplificou para ${s.length}`);
  const back = L.decodificarTrilha(L.codificarTrilha(s), t0);
  assert.equal(back.length, s.length);
  assert.ok(Math.abs(back[1].lat - s[1].lat) < 1e-5);
  const par = L.paradasNaTrilha(pts);
  assert.equal(par.length, 1);
  assert.ok(par[0].seg >= 35);
});

test('trilha representativa ignora a viagem que desviou', () => {
  const linha = (dy) => Array.from({ length: 30 }, (_, i) => ({ lat: -8.1 + dy, lng: -35.3 + i * 0.001, t: i }));
  const r = L.trilhaRepresentativa([linha(0), linha(0.0002), linha(0.01)]);
  assert.equal(r.concordam, 2);
  assert.notEqual(r.i, 2);
});

test('trilha representativa prefere a viagem completa à de quem embarcou no meio', () => {
  const linha = (de, ate, d = 0) => Array.from({ length: ate - de + 1 }, (_, i) => ({ lat: -8.1 + d, lng: -35.3 + (de + i) * 0.001, t: i * 1000 }));
  const r = L.trilhaRepresentativa([linha(20, 50), linha(0, 50), linha(0, 50, 0.0002)]);
  assert.equal(r.melhor.length, 51);
  assert.equal(r.concordam, 3);
});

test('juntar caminhos: começo do aprovado + viagem de quem embarcou no meio', () => {
  const linha = (de, ate, d = 0) => Array.from({ length: ate - de + 1 }, (_, i) => ({ lat: -8.1 + d, lng: -35.3 + (de + i) * 0.001, t: i * 1000 }));
  const antigo = linha(0, 50);
  const novo = linha(20, 50, 0.0003); // embarcou no ponto 20, desvio pequeno
  const j = L.juntarCaminhos(antigo, novo);
  assert.equal(j.length, 20 + 31);
  assert.ok(Math.abs(j[0].lng - antigo[0].lng) < 1e-9);
  assert.ok(Math.abs(j[25].lat - novo[5].lat) < 1e-9);
  assert.deepEqual(L.juntarCaminhos(null, novo).length, novo.length);
  const longe = linha(0, 10, 0.05); // não encosta no antigo: fica só o novo
  assert.equal(L.juntarCaminhos(antigo, longe).length, longe.length);
  const curto = linha(10, 30, 0.0001); // parou antes do fim: mantém o fim do antigo
  assert.equal(L.juntarCaminhos(antigo, curto).length, 10 + 21 + 20);
});

test('estou aguardando: ponto mais perto até 100 m e posição sugerida pela mediana', () => {
  const pontos = { A: { lat: -8.1, lng: -35.3 }, B: { lat: -8.1, lng: -35.2995 }, C: null };
  const lugar = { lat: -8.1, lng: -35.29965 }; // ~38 m do B, ~70 m do A
  assert.equal(L.pontoParaEspera(pontos, lugar).nome, 'B');
  assert.equal(L.pontoParaEspera(pontos, { lat: -8.11, lng: -35.3 }), null); // ~1,1 km: longe
  const p = L.posicaoSugerida([{ lat: 1, lng: 10 }, { lat: 2, lng: 20 }, { lat: 9, lng: 90 }]);
  assert.deepEqual(p, { lat: 2, lng: 20 });
  assert.equal(L.posicaoSugerida([]), null);
});

test('patch do administrador: calendário (acrescenta, troca e tira dias) e destino', () => {
  const patch = {
    feriados: {
      '2027-04-02': { nome: 'Dia da fábrica', tipo: 'facultativo' },
      '2027-01-01': null,
      '2027-11-20': { nome: 'Consciência Negra', tipo: 'facultativo' },
      'lixo': { nome: 'x' },
    },
    brf: { nome: 'Fábrica', lat: -8.1, lng: -35.26 },
  };
  const nd = L.aplicarPatch(dados, patch);
  assert.equal(L.feriadoDe(nd, d('2027-04-02')).tipo, 'facultativo');
  assert.equal(L.feriadoDe(nd, d('2027-01-01')), null);
  assert.equal(L.feriadoDe(nd, d('2027-11-20')).tipo, 'facultativo');
  assert.ok(nd.feriados.every((f, i, a) => !i || a[i - 1].data <= f.data), 'continua em ordem de data');
  assert.equal(nd.feriados.length, dados.feriados.length); // +1 novo, -1 tirado, 1 trocado
  assert.equal(nd.brf.nome, 'Fábrica');
  assert.equal(L.paradasComHora(nd.onibus[0], nd).at(-1).nome, 'Fábrica');
  // os dados originais não mudam
  assert.equal(dados.brf.nome, 'MBRF');
  assert.ok(L.feriadoDe(dados, d('2027-01-01')));
  // destino com nome vazio fica com o nome da planilha
  assert.equal(L.aplicarPatch(dados, { brf: { nome: '  ' } }).brf.nome, 'MBRF');
});

test('feriado e ponto facultativo: aviso sem nome de empresa', () => {
  const dom = dados.onibus.find((o) => o.dias === 'Domingo');
  const sem = dados.onibus.find((o) => o.dias === 'Seg a Sex');
  const natal = L.rodaNoDia(dom, d('2026-12-25'), dados);
  assert.equal(natal.roda, true);
  assert.doesNotMatch(natal.aviso, /\bMR\b/);
  assert.equal(L.rodaNoDia(sem, d('2026-12-25'), dados).roda, false);
  const carnaval = L.rodaNoDia(sem, d('2027-02-08'), dados);
  assert.equal(carnaval.roda, true);
  assert.doesNotMatch(carnaval.aviso, /\bMR\b/);
});

test('comunicados: vencidos saem, urgentes primeiro, e cada um vale para quem deve', () => {
  const agora = new Date(2026, 11, 20, 8, 0);
  const lista = [
    { id: 'a', titulo: 'Velho', texto: 'x', tipo: 'urgente', ate: new Date(2026, 11, 19).toISOString(), criado: '2026-12-18T10:00:00Z' },
    { id: 'b', titulo: 'Info', texto: 'x', tipo: 'info', criado: '2026-12-20T10:00:00Z' },
    { id: 'c', titulo: 'Atraso', texto: 'x', tipo: 'urgente', alvo: 'Ida|05:45|Bela Vista|Seg a Sex', ate: new Date(2026, 11, 21).toISOString(), criado: '2026-12-19T10:00:00Z' },
    { id: 'd', titulo: 'Volta', texto: 'x', tipo: 'atencao', alvo: 'Volta', criado: '2026-12-20T09:00:00Z' },
    { id: '', titulo: 'sem id' },
  ];
  const at = L.comunicadosAtivos(lista, agora);
  assert.deepEqual(at.map((c) => c.id), ['c', 'd', 'b']);
  assert.equal(L.comunicadoServe(at[0], { chaves: [] }), false);
  assert.equal(L.comunicadoServe(at[0], { chaves: ['Ida|05:45|Bela Vista|Seg a Sex'] }), true);
  assert.equal(L.comunicadoServe(at[1], { sentido: 'Ida' }), false);
  assert.equal(L.comunicadoServe(at[1], {}), true);
  assert.equal(L.comunicadoServe(at[2], { sentido: 'Volta' }), true);
  assert.deepEqual(L.comunicadosAtivos(null), []);
});
