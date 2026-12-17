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
