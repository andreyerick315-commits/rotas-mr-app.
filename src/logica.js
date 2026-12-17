// Cálculos do Rotas Mr (sem tela): distâncias, horários estimados, busca e turno.

export const VSA_CENTRO = { lat: -8.1183679, lng: -35.2951744 };
export const FATOR_RUA = 1.3;        // a pé pelas ruas ≈ linha reta × 1,3
export const METROS_POR_MIN = 80;    // ritmo de caminhada

export function km(a, b) {
  const R = 6371, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

export const paraMin = (t) => {
  if (!t) return null;
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
};
export const hhmm = (m) => {
  m = ((Math.round(m) % 1440) + 1440) % 1440;
  return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
};
export const duracao = (m) => {
  m = Math.round(m);
  if (m < 60) return m + ' min';
  const h = Math.floor(m / 60), r = m % 60;
  return h + 'h' + (r ? String(r).padStart(2, '0') : '');
};
export const chaveDia = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const soDia = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
export const maisDias = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
export const naHora = (dia, minutos) => new Date(dia.getFullYear(), dia.getMonth(), dia.getDate(), 0, Math.round(minutos));

export function distTexto(kmv) {
  if (kmv < 0.05) return 'é aí mesmo';
  const m = kmv * 1000;
  const txt = m < 1000 ? Math.round(m / 10) * 10 + ' m' : (Math.round(kmv * 10) / 10).toString().replace('.', ',') + ' km';
  return `${txt} · ≈${Math.max(1, Math.round(m / METROS_POR_MIN))} min a pé`;
}

export function feriadoDe(dados, data) {
  const k = chaveDia(data);
  return (dados.feriados || []).find((f) => f.data === k) || null;
}

// O ônibus roda nesse dia? Feriado: as rotas de semana não rodam.
export function rodaNoDia(o, data, dados) {
  const wd = data.getDay();
  const f = feriadoDe(dados, data);
  if (f && f.tipo === 'feriado') {
    if (o.dias === 'Domingo') return { roda: true, aviso: `Feriado (${f.nome}): confirme com a MR se roda o horário de domingo.` };
    return { roda: false };
  }
  const ok = o.dias === 'Domingo' ? wd === 0 : o.dias === 'Seg a Sáb' ? wd >= 1 && wd <= 6 : wd >= 1 && wd <= 5;
  return { roda: ok, aviso: ok && f ? `${f.nome}: ponto facultativo, a MR pode mudar os horários.` : null };
}

export function diasTexto(o) {
  return o.dias === 'Seg a Sáb' ? 'seg a sáb' : o.dias === 'Domingo' ? 'só domingo' : 'seg a sex';
}

export function ponto(dados, nome) {
  const p = dados.pontos[nome];
  return p ? { nome, lat: p.lat, lng: p.lng, cidade: p.cidade } : null;
}

// Paradas em ordem com a hora estimada (o tempo da viagem é repartido pela distância entre os pontos).
export function paradasComHora(o, dados) {
  const brf = { nome: 'MBRF', lat: dados.brf.lat, lng: dados.brf.lng, brf: true };
  const pts = o.paradas.map((n) => ponto(dados, n)).filter(Boolean);
  const seq = o.sentido === 'Ida' ? [...pts, brf] : [brf, ...pts];
  const s = paraMin(o.saida), c = paraMin(o.chegada);
  const total = c == null ? null : (((c - s) % 1440) + 1440) % 1440;
  const cum = [0];
  let acc = 0;
  for (let i = 1; i < seq.length; i++) { acc += km(seq[i - 1], seq[i]); cum.push(acc); }
  return seq.map((p, i) => ({
    ...p,
    ordem: p.brf ? null : o.sentido === 'Ida' ? i + 1 : i,
    min: total == null ? (i === 0 ? s : null)
      : acc > 0 ? s + (total * cum[i]) / acc
      : s + (seq.length > 1 ? (total * i) / (seq.length - 1) : 0),
  }));
}

export function lugarMaisPerto(dados, lugar) {
  let melhor = null;
  for (const [nome, p] of Object.entries(dados.pontos)) {
    const d = km(lugar, p);
    if (!melhor || d < melhor.d) melhor = { nome, d };
  }
  return melhor;
}

// Busca os ônibus para o lugar, sentido, dia e hora.
// Ida: hora = quando quer chegar na MBRF. Volta: hora = quando sai da MBRF.
export function buscar({ dados, sentido, lugar, data, horaMin, janela = 90, maxKm = 1.5 }) {
  const itens = [];
  let maisPerto = null;
  const emVitoria = km(lugar, VSA_CENTRO) < 6;
  for (const o of dados.onibus) {
    if (o.sentido !== sentido) continue;
    const r = rodaNoDia(o, data, dados);
    if (!r.roda) continue;
    const ps = paradasComHora(o, dados);
    let cand = null;
    if (o.porta && emVitoria) cand = { p: null, dist: 0 };
    for (const p of ps) {
      if (p.brf) continue;
      const d = km(lugar, p) * FATOR_RUA;
      if (!cand || d < cand.dist) cand = { p, dist: d };
    }
    if (!cand) continue;
    if (!maisPerto || cand.dist < maisPerto.dist) maisPerto = { ...cand, o };
    if (cand.dist > maxKm) continue;
    const ref = sentido === 'Ida' ? paraMin(o.chegada) : paraMin(o.saida);
    const dif = sentido === 'Ida' ? (((horaMin - ref) % 1440) + 1440) % 1440 : (((ref - horaMin) % 1440) + 1440) % 1440;
    itens.push({ o, parada: cand.p, dist: cand.dist, dif, abs: Math.min(dif, 1440 - dif), aviso: r.aviso, paradas: ps });
  }
  const dentro = itens.filter((i) => i.dif <= janela).sort((a, b) => a.dif - b.dif || a.dist - b.dist);
  if (dentro.length) return { modo: 'ok', itens: dentro.slice(0, 8), total: dentro.length, maisPerto };
  const perto = [...itens].sort((a, b) => a.abs - b.abs || a.dist - b.dist).slice(0, 3);
  return { modo: perto.length ? 'perto' : 'nenhum', itens: perto, total: 0, maisPerto };
}

export function relacaoTexto(item, sentido) {
  const d = item.dif;
  if (sentido === 'Ida') {
    if (d === 0) return 'chega na hora certa';
    return d <= 720 ? `chega ${duracao(d)} antes do seu horário` : `chega ${duracao(1440 - d)} depois do seu horário`;
  }
  if (d === 0) return 'sai na sua hora';
  return d <= 720 ? `sai ${duracao(d)} depois do seu horário` : `sai ${duracao(1440 - d)} antes do seu horário`;
}

// Momento base do aviso: Ida = quando passa no ponto; Volta = quando sai da MBRF.
export function minutoDoAviso(o, nomeParada, dados) {
  if (o.sentido === 'Volta') return paraMin(o.saida);
  const p = paradasComHora(o, dados).find((x) => x.nome === nomeParada);
  return p && p.min != null ? p.min : paraMin(o.saida);
}

// Próximas vezes (Date) em que o ônibus passa, a partir de "desde", nos próximos "dias".
export function proximasVezes(o, nomeParada, dados, desde = new Date(), dias = 30) {
  const m = minutoDoAviso(o, nomeParada, dados);
  const out = [];
  for (let i = 0; i <= dias; i++) {
    const dia = maisDias(soDia(desde), i);
    if (!rodaNoDia(o, dia, dados).roda) continue;
    const quando = naHora(dia, m);
    if (quando > desde) out.push(quando);
  }
  return out;
}

const DIAS_TURNO = {
  'Seg a Sex': (wd) => wd >= 1 && wd <= 5,
  'Seg a Sáb': (wd) => wd >= 1 && wd <= 6,
  'Todos os dias': () => true,
};

// Com o turno salvo, decide se o app abre na ida ou na volta, com o dia e a hora certos.
export function padraoDoTurno(turno, agora, dados) {
  if (!turno || !turno.entrada || !turno.saida) {
    const t = agora.getHours() * 60 + agora.getMinutes();
    return { sentido: 'Ida', horaMin: (Math.ceil((t + 60) / 30) * 30) % 1440, data: soDia(agora) };
  }
  const e = paraMin(turno.entrada), s = paraMin(turno.saida);
  const trabalha = DIAS_TURNO[turno.dias] || DIAS_TURNO['Seg a Sex'];
  const eventos = [];
  for (let i = -1; i <= 8; i++) {
    const dia = maisDias(soDia(agora), i);
    const f = feriadoDe(dados, dia);
    if (!trabalha(dia.getDay()) || (f && f.tipo === 'feriado')) continue;
    eventos.push({ tipo: 'Ida', quando: naHora(dia, e), dia, horaMin: e });
    const diaSaida = s > e ? dia : maisDias(dia, 1);
    eventos.push({ tipo: 'Volta', quando: naHora(diaSaida, s), dia: diaSaida, horaMin: s });
  }
  eventos.sort((a, b) => a.quando - b.quando);
  const tres = 3 * 60 * 60000;
  const recente = eventos.filter((x) => x.tipo === 'Volta' && x.quando <= agora && agora - x.quando < tres).pop();
  if (recente) return { sentido: 'Volta', horaMin: recente.horaMin, data: recente.dia };
  const prox = eventos.find((x) => x.quando > agora);
  if (!prox) return { sentido: 'Ida', horaMin: e, data: soDia(agora) };
  return { sentido: prox.tipo, horaMin: prox.horaMin, data: prox.dia };
}

export function linkRotaGoogle(ps) {
  const c = (p) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`;
  if (ps.length < 2) return null;
  const meio = ps.slice(1, -1);
  const pick = meio.length <= 9 ? meio : Array.from({ length: 9 }, (_, j) => meio[Math.round((j * (meio.length - 1)) / 8)]);
  let u = `https://www.google.com/maps/dir/?api=1&travelmode=driving&origin=${c(ps[0])}&destination=${c(ps[ps.length - 1])}`;
  if (pick.length) u += '&waypoints=' + pick.map(c).join('%7C');
  return u;
}

export function linkAPe(p) {
  return `https://www.google.com/maps/dir/?api=1&travelmode=walking&destination=${p.lat.toFixed(6)},${p.lng.toFixed(6)}`;
}
