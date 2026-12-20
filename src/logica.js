// Cálculos do app (sem tela): distâncias, horários estimados, busca, turno e comunicados.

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
    if (o.dias === 'Domingo') return { roda: true, aviso: `Feriado (${f.nome}): confirme com a empresa de ônibus se roda o horário de domingo.` };
    return { roda: false };
  }
  const ok = o.dias === 'Domingo' ? wd === 0 : o.dias === 'Seg a Sáb' ? wd >= 1 && wd <= 6 : wd >= 1 && wd <= 5;
  return { roda: ok, aviso: ok && f ? `${f.nome}: ponto facultativo, os horários podem mudar.` : null };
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
  const brf = { nome: dados.brf.nome || 'MBRF', lat: dados.brf.lat, lng: dados.brf.lng, brf: true };
  const pts = o.paradas.map((n) => ponto(dados, n)).filter(Boolean);
  const seq = o.sentido === 'Ida' ? [...pts, brf] : [brf, ...pts];
  const s = paraMin(o.saida), c = paraMin(o.chegada);
  const total = c == null ? null : (((c - s) % 1440) + 1440) % 1440;
  const cum = [0];
  let acc = 0;
  for (let i = 1; i < seq.length; i++) { acc += km(seq[i - 1], seq[i]); cum.push(acc); }
  const out = seq.map((p, i) => ({
    ...p,
    ordem: p.brf ? null : o.sentido === 'Ida' ? i + 1 : i,
    min: total == null ? (i === 0 ? s : null)
      : acc > 0 ? s + (total * cum[i]) / acc
      : s + (seq.length > 1 ? (total * i) / (seq.length - 1) : 0),
  }));
  // Horários reais (do trajeto dos colegas, aprovado pelo administrador): o.tempos = { ponto: minutos depois da saída }.
  // Os pontos sem tempo ficam no meio dos vizinhos que têm, pela distância.
  if (o.tempos) {
    const fixo = out.map((p) => (o.tempos[p.brf ? 'MBRF' : p.nome] != null ? s + o.tempos[p.brf ? 'MBRF' : p.nome] : null));
    for (let i = 0; i < out.length; i++) {
      if (fixo[i] != null) { out[i].min = fixo[i]; out[i].real = true; continue; }
      let a = i - 1; while (a >= 0 && fixo[a] == null) a--;
      let b = i + 1; while (b < out.length && fixo[b] == null) b++;
      if (a >= 0 && b < out.length && cum[b] > cum[a]) out[i].min = fixo[a] + (fixo[b] - fixo[a]) * (cum[i] - cum[a]) / (cum[b] - cum[a]);
    }
  }
  return out;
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
// Ponto a usar no ônibus: na ida, o ÚLTIMO ponto da rota que fica até FOLGA_PONTO_KM mais longe que o mais perto
// (o ônibus passa nele mais tarde, sem dar a volta com você dentro); na volta, o PRIMEIRO (você desce antes).
export const FOLGA_PONTO_KM = 0.4;
export function escolherPonto(ps, lugar, sentido, maxKm = Infinity) {
  const c = ps.filter((p) => !p.brf).map((p) => ({ p, dist: km(lugar, p) * FATOR_RUA }));
  if (!c.length) return null;
  const perto = c.reduce((a, b) => (b.dist < a.dist ? b : a));
  const ok = c.filter((x) => x.dist <= perto.dist + FOLGA_PONTO_KM && x.dist <= Math.max(maxKm, perto.dist));
  const escolhido = sentido === 'Ida' ? ok[ok.length - 1] : ok[0];
  return { ...escolhido, maisPerto: perto };
}

// preferida(o) (opcional): nome do ponto que a pessoa escolheu para esse ônibus.
export function buscar({ dados, sentido, lugar, data, horaMin, janela = 90, maxKm = 1.5, preferida = null }) {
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
    else {
      const e = escolherPonto(ps, lugar, sentido, maxKm);
      const pref = preferida && preferida(o);
      const pp = pref ? ps.find((p) => p.nome === pref) : null;
      if (pp) cand = { p: pp, dist: km(lugar, pp) * FATOR_RUA, maisPerto: e && e.maisPerto, escolhida: true };
      else if (e) cand = e;
    }
    if (!cand) continue;
    const base = cand.maisPerto || cand;
    if (!maisPerto || base.dist < maisPerto.dist) maisPerto = { ...base, o };
    if ((cand.escolhida ? base.dist : cand.dist) > maxKm) continue;
    const ref = sentido === 'Ida' ? paraMin(o.chegada) : paraMin(o.saida);
    const dif = sentido === 'Ida' ? (((horaMin - ref) % 1440) + 1440) % 1440 : (((ref - horaMin) % 1440) + 1440) % 1440;
    itens.push({ o, parada: cand.p, dist: cand.dist, dif, abs: Math.min(dif, 1440 - dif), aviso: r.aviso, paradas: ps,
      pertoP: cand.maisPerto && cand.maisPerto.p !== cand.p ? cand.maisPerto : null, escolhida: !!cand.escolhida });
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
// "turno" (opcional): pula as viagens que caem nas folgas.
export function proximasVezes(o, nomeParada, dados, desde = new Date(), dias = 30, turno = null) {
  const m = minutoDoAviso(o, nomeParada, dados);
  const out = [];
  for (let i = 0; i <= dias; i++) {
    const dia = maisDias(soDia(desde), i);
    if (!rodaNoDia(o, dia, dados).roda) continue;
    const quando = naHora(dia, m);
    if (turno && !ehViagemDeTrabalho(turno, o, quando)) continue;
    if (quando > desde) out.push(quando);
  }
  return out;
}

const DIAS_TURNO = {
  'Seg a Sex': (wd) => wd >= 1 && wd <= 5,
  'Seg a Sáb': (wd) => wd >= 1 && wd <= 6,
  'Todos os dias': () => true,
};

export const NOMES_DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
export const CURTO_DIAS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

// Turno antigo (campo "dias") vira as 2 folgas equivalentes, quando dá.
export function folgasDoTurno(turno) {
  if (!turno) return null;
  if (Array.isArray(turno.folgas)) return turno.folgas;
  if (turno.dias === 'Seg a Sex' || !turno.dias) return [6, 0];
  return null; // 'Seg a Sáb' e 'Todos os dias' não têm 2 folgas: o colaborador escolhe de novo
}

// Trabalha nesse dia (dia da ENTRADA do turno)?
export function trabalhaNoDia(turno, dia) {
  if (!turno) return true;
  const f = folgasDoTurno(turno);
  if (f) return !f.includes(dia.getDay());
  return (DIAS_TURNO[turno.dias] || DIAS_TURNO['Seg a Sex'])(dia.getDay());
}

export function folgasTexto(turno) {
  const f = folgasDoTurno(turno);
  if (!f || !f.length) return turno && turno.dias ? turno.dias.toLowerCase() : '';
  const ord = [...f].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
  return 'folga ' + ord.map((d) => NOMES_DIAS[d]).join(' e ');
}

// O ônibus (Ida ou Volta) nesse momento é de um dia de trabalho? Volta de turno que vira a noite conta para o dia anterior.
export function ehViagemDeTrabalho(turno, o, quando) {
  if (!turno) return true;
  let dia = soDia(quando);
  if (o.sentido === 'Volta') {
    const e = paraMin(turno.entrada), s = paraMin(turno.saida);
    const m = quando.getHours() * 60 + quando.getMinutes();
    if (s <= e && m < e) dia = maisDias(dia, -1);
  }
  return trabalhaNoDia(turno, dia);
}

// Escala muda a cada 6 meses: lembrar de conferir as folgas.
export const DIAS_REVISAR_ESCALA = 182;
export function escalaVencida(turno, agora = new Date()) {
  if (!turno || !turno.salvoEm) return false;
  return (agora - new Date(turno.salvoEm)) / 86400000 >= DIAS_REVISAR_ESCALA;
}

// Com o turno salvo, decide se o app abre na ida ou na volta, com o dia e a hora certos.
export function padraoDoTurno(turno, agora, dados) {
  if (!turno || !turno.entrada || !turno.saida) {
    const t = agora.getHours() * 60 + agora.getMinutes();
    return { sentido: 'Ida', horaMin: (Math.ceil((t + 60) / 30) * 30) % 1440, data: soDia(agora) };
  }
  const e = paraMin(turno.entrada), s = paraMin(turno.saida);
  const eventos = [];
  for (let i = -1; i <= 8; i++) {
    const dia = maisDias(soDia(agora), i);
    const f = feriadoDe(dados, dia);
    if (!trabalhaNoDia(turno, dia) || (f && f.tipo === 'feriado')) continue;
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

// ---------------------------------------------------------------- rota × ponto qualquer
// Distância (km) de um lugar até o trecho a–b, e a fração t (0..1) do trecho onde fica o pé da perpendicular.
export function pertoDoTrecho(lugar, a, b) {
  const kx = 111.32 * Math.cos(((a.lat + b.lat) / 2) * Math.PI / 180), ky = 110.57;
  const bx = (b.lng - a.lng) * kx, by = (b.lat - a.lat) * ky;
  const px = (lugar.lng - a.lng) * kx, py = (lugar.lat - a.lat) * ky;
  const L2 = bx * bx + by * by;
  const t = L2 === 0 ? 0 : Math.max(0, Math.min(1, (px * bx + py * by) / L2));
  return { km: Math.hypot(px - t * bx, py - t * by), t };
}

// Onde, na rota do ônibus (linha reta entre os pontos, como no mapa), fica o lugar: trecho mais perto, distância e hora estimada.
export function lugarNaRota(o, dados, lugar) {
  const ps = paradasComHora(o, dados);
  let melhor = null;
  for (let i = 0; i < ps.length - 1; i++) {
    const r = pertoDoTrecho(lugar, ps[i], ps[i + 1]);
    if (!melhor || r.km < melhor.km) melhor = { ...r, i };
  }
  if (!melhor) return null;
  const a = ps[melhor.i], b = ps[melhor.i + 1];
  const min = a.min != null && b.min != null ? a.min + (b.min - a.min) * melhor.t : null;
  return { km: melhor.km, i: melhor.i, t: melhor.t, a, b, min, paradas: ps };
}

export const MAX_KM_MINHA_PARADA = 0.3;

// Ônibus (fora os porta a porta) que passam a até maxKm do lugar, com a hora estimada ali.
export function onibusQuePassam(dados, lugar, maxKm = MAX_KM_MINHA_PARADA) {
  const out = [];
  for (const o of dados.onibus) {
    if (o.porta || !o.paradas.length) continue;
    const r = lugarNaRota(o, dados, lugar);
    if (r && r.km <= maxKm) out.push({ o, ...r });
  }
  return out.sort((x, y) => (x.o.sentido < y.o.sentido ? -1 : x.o.sentido > y.o.sentido ? 1 : (x.min ?? 0) - (y.min ?? 0)));
}

// Copia os dados colocando "Minha parada" como mais um ponto na rota de cada ônibus que passa perto dela.
// Assim busca, mapa, avisos e favoritos funcionam com ela sem mudar o resto do app.
export function comMinhaParada(dados, minha, maxKm = MAX_KM_MINHA_PARADA) {
  return comMinhasParadas(dados, minha ? [minha] : [], maxKm);
}
// Várias paradas próprias; uma com "chave" vale só para aquele ônibus (chaveDe(o) === chave).
export function comMinhasParadas(dados, lista, maxKm = MAX_KM_MINHA_PARADA, chaveDe = null) {
  let atual = dados;
  for (const m of lista || []) if (m) atual = umaParada(atual, dados, m, maxKm, chaveDe);
  return atual;
}
function umaParada(dados, original, minha, maxKm, chaveDe) {
  if (!minha || !dados) return dados;
  const nome = minha.nome;
  const novo = { ...dados, pontos: { ...dados.pontos, [nome]: { lat: minha.lat, lng: minha.lng, cidade: 'Minha parada', minha: true } } };
  novo.onibus = dados.onibus.map((o) => {
    if (o.porta || !o.paradas.length || o.paradas.includes(nome)) return o;
    if (minha.chave && chaveDe && chaveDe(o) !== minha.chave) return o;
    const r = lugarNaRota(o, dados, minha);
    if (!r || r.km > maxKm) return o;
    // seq: Ida = [p0..pn, MBRF]; Volta = [MBRF, p0..pn]. Inserir entre seq[i] e seq[i+1].
    const pos = o.sentido === 'Ida' ? r.i + 1 : r.i;
    const paradas = [...o.paradas.slice(0, pos), nome, ...o.paradas.slice(pos)];
    return { ...o, paradas, ponto0: o.ponto0 ?? (o.paradas[0] || 'porta') };
  });
  return novo;
}

// Escolhe, entre os que passam na parada, o ônibus de ida e o de volta que combinam com o turno.
export function onibusDoTurno(lista, turno) {
  if (!turno) return { ida: null, volta: null };
  const e = paraMin(turno.entrada), s = paraMin(turno.saida);
  const dif = (a, b) => (((a - b) % 1440) + 1440) % 1440;
  const idas = lista.filter((x) => x.o.sentido === 'Ida' && x.o.chegada)
    .map((x) => ({ x, d: dif(e, paraMin(x.o.chegada)) })).filter((y) => y.d <= 120).sort((a, b) => a.d - b.d);
  const voltas = lista.filter((x) => x.o.sentido === 'Volta')
    .map((x) => ({ x, d: dif(paraMin(x.o.saida), s) })).filter((y) => y.d <= 120).sort((a, b) => a.d - b.d);
  return { ida: idas[0] ? idas[0].x : null, volta: voltas[0] ? voltas[0].x : null };
}

// ---------------------------------------------------------------- "Chegou": horário real
// Mediana dos minutos (robusta a um registro errado), sem os que ficam a mais de 30 min dela. null com menos de 3.
export function horarioReal(minutos, minimo = 3) {
  const v = (minutos || []).filter((m) => Number.isFinite(m));
  if (v.length < minimo) return { n: v.length, mediana: null };
  const med = (a) => { const s = [...a].sort((x, y) => x - y); const k = s.length; return k % 2 ? s[(k - 1) / 2] : (s[k / 2 - 1] + s[k / 2]) / 2; };
  const m0 = med(v);
  const bons = v.filter((m) => Math.abs(m - m0) <= 30);
  if (bons.length < minimo) return { n: v.length, mediana: null };
  return { n: bons.length, mediana: Math.round(med(bons)), min: Math.min(...bons), max: Math.max(...bons), fora: v.length - bons.length };
}

// Código de acesso: 8 letras/números sem os que confundem (0/O, 1/I/L).
export const LETRAS_CODIGO = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const normalizarCodigo = (t) => String(t || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
export const codigoValido = (t) => { const c = normalizarCodigo(t); return c.length === 8 && [...c].every((x) => LETRAS_CODIGO.includes(x)); };
export const mostrarCodigo = (c) => c.slice(0, 4) + '-' + c.slice(4);

// ---------------------------------------------------------------- edições do administrador (sobre a planilha)
// patch = { pontos: { nome: {lat,lng,cidade} | null }, onibus: { id: objeto | null } }  (null = apagar)
export function aplicarPatch(dados, patch) {
  if (!dados || !patch) return dados;
  const pontos = { ...dados.pontos };
  for (const [n, v] of Object.entries(patch.pontos || {})) { if (v) pontos[n] = { ...(pontos[n] || {}), ...v }; else delete pontos[n]; }
  const porId = new Map(dados.onibus.map((o) => [o.id, o]));
  for (const [id, v] of Object.entries(patch.onibus || {})) { if (v) porId.set(id, { ...v, id, editado: true }); else porId.delete(id); }
  const onibus = [...porId.values()].filter((o) => o.porta || o.paradas.every((n) => pontos[n]));
  // calendário: { 'AAAA-MM-DD': { nome, tipo } } acrescenta ou troca o dia; null tira o dia da lista
  let feriados = dados.feriados || [];
  if (patch.feriados && typeof patch.feriados === 'object') {
    const m = new Map(feriados.map((f) => [f.data, f]));
    for (const [data, v] of Object.entries(patch.feriados)) {
      if (!/^\d{4}-\d\d-\d\d$/.test(data)) continue;
      if (v) m.set(data, { data, nome: String(v.nome || 'Feriado').slice(0, 60), tipo: v.tipo === 'facultativo' ? 'facultativo' : 'feriado' });
      else m.delete(data);
    }
    feriados = [...m.values()].sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : 0));
  }
  // destino (nome e lugar), editado pelo administrador
  const b = patch.brf;
  const brf = b && typeof b === 'object' ? {
    ...dados.brf,
    ...(typeof b.nome === 'string' && b.nome.trim() ? { nome: b.nome.trim().slice(0, 30) } : {}),
    ...(Number.isFinite(b.lat) && Number.isFinite(b.lng) ? { lat: b.lat, lng: b.lng } : {}),
  } : dados.brf;
  return { ...dados, pontos, onibus, feriados, brf, patchVersao: patch.versao || null };
}

// ---------------------------------------------------------------- comunicados do administrador
// Cada um: { id, titulo, texto, tipo: 'info' | 'atencao' | 'urgente', alvo: 'todos' | 'Ida' | 'Volta' | chave do ônibus, ate, criado }
const PESO_TIPO = { urgente: 0, atencao: 1, info: 2 };
export const TIPOS_COMUNICADO = ['info', 'atencao', 'urgente'];
export function comunicadosAtivos(lista, agora = new Date()) {
  const t = agora.getTime();
  return (Array.isArray(lista) ? lista : [])
    .filter((c) => c && c.id && (c.titulo || c.texto) && !(c.ate && new Date(c.ate).getTime() <= t))
    .sort((a, b) => (PESO_TIPO[a.tipo] ?? 2) - (PESO_TIPO[b.tipo] ?? 2) || String(b.criado || '').localeCompare(String(a.criado || '')));
}
// Vale para quem? 'todos', um sentido ou um ônibus (pela chave).
export function comunicadoServe(c, { sentido = null, chaves = [] } = {}) {
  if (!c.alvo || c.alvo === 'todos') return true;
  if (c.alvo === 'Ida' || c.alvo === 'Volta') return !sentido || c.alvo === sentido;
  return chaves.includes(c.alvo);
}

// ---------------------------------------------------------------- trajeto real (de quem compartilhou)
// Trilha: [{lat,lng,t}] (t = ms). Codificada como texto "lat,lng,seg;..." (o Firestore não guarda lista de listas).
export function simplificar(pts, tolKm = 0.015) {
  if (pts.length < 3) return pts.slice();
  const dist = (p, a, b) => pertoDoTrecho(p, a, b).km;
  const manter = new Array(pts.length).fill(false); manter[0] = manter[pts.length - 1] = true;
  const pilha = [[0, pts.length - 1]];
  while (pilha.length) {
    const [i, j] = pilha.pop(); let k = -1, dm = 0;
    for (let x = i + 1; x < j; x++) { const d = dist(pts[x], pts[i], pts[j]); if (d > dm) { dm = d; k = x; } }
    if (dm > tolKm) { manter[k] = true; pilha.push([i, k], [k, j]); }
  }
  return pts.filter((_, i) => manter[i]);
}
export function codificarTrilha(pts) {
  const t0 = pts.length ? pts[0].t : 0;
  return pts.map((p) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)},${Math.round((p.t - t0) / 1000)}`).join(';');
}
export function decodificarTrilha(txt, t0 = 0) {
  return String(txt || '').split(';').filter(Boolean).map((x) => { const [a, b, c] = x.split(',').map(Number); return { lat: a, lng: b, t: t0 + c * 1000 }; });
}
// Onde o ônibus ficou parado (raio 30 m por 20 s ou mais), na trilha completa (antes de simplificar).
export function paradasNaTrilha(pts, raioKm = 0.03, minSeg = 20) {
  const out = [];
  let i = 0;
  while (i < pts.length) {
    let j = i;
    while (j + 1 < pts.length && km(pts[i], pts[j + 1]) <= raioKm) j++;
    const seg = (pts[j].t - pts[i].t) / 1000;
    if (seg >= minSeg) {
      const grupo = pts.slice(i, j + 1);
      out.push({ lat: grupo.reduce((s2, p) => s2 + p.lat, 0) / grupo.length, lng: grupo.reduce((s2, p) => s2 + p.lng, 0) / grupo.length, seg: Math.round(seg), t: pts[i].t });
      i = j + 1;
    } else i++;
  }
  return out;
}
// Minutos depois da saída em que a trilha passou mais perto de cada ponto (até 150 m). saidaMs = hora da saída no dia.
export function temposNaTrilha(o, dados, trilha, saidaMs, maxKm = 0.15) {
  const tempos = {};
  for (const p of paradasComHora(o, dados)) {
    let m = null;
    for (const q of trilha) { const d = km(p, q); if (d <= maxKm && (!m || d < m.d)) m = { d, t: q.t }; }
    if (m) tempos[p.brf ? 'MBRF' : p.nome] = Math.round((m.t - saidaMs) / 60000);
  }
  return tempos;
}
// Distância média (km) da trilha A até a trilha B (amostra de até 60 pontos).
export function distanciaMedia(a, b) {
  if (!a.length || !b.length) return Infinity;
  const passo = Math.max(1, Math.floor(a.length / 60));
  let soma = 0, n = 0;
  for (let i = 0; i < a.length; i += passo) {
    let dm = Infinity;
    for (let j = 0; j < b.length - 1; j++) dm = Math.min(dm, pertoDoTrecho(a[i], b[j], b[j + 1]).km);
    if (b.length === 1) dm = km(a[i], b[0]);
    soma += dm; n++;
  }
  return soma / n;
}
// Escolhe a trilha que mais concorda com as outras (até 100 m em média). { melhor, concordam }
export function trilhaRepresentativa(trilhas, limKm = 0.1) {
  let melhor = null;
  trilhas.forEach((t, i) => {
    // concorda se, no trecho em comum, as duas passam pelo mesmo lugar (quem embarcou no meio só cobre parte da rota)
    const concordam = trilhas.filter((u, j) => j === i || Math.min(distanciaMedia(t, u), distanciaMedia(u, t)) <= limKm).length;
    if (!melhor || concordam > melhor.concordam || (concordam === melhor.concordam && t.length > trilhas[melhor.i].length)) melhor = { i, concordam };
  });
  return melhor ? { melhor: trilhas[melhor.i], i: melhor.i, concordam: melhor.concordam } : null;
}

// Junta um caminho novo (de onde a pessoa embarcou até o fim) com o caminho já aprovado:
// o começo vem do antigo (até o ponto mais perto de onde o novo começa) e o fim do antigo é mantido
// se o novo parar antes. Sem caminho antigo, ou se o novo não encosta nele (mais de limKm), fica só o novo.
export function juntarCaminhos(antigo, novo, limKm = 0.3) {
  if (!novo || novo.length < 2) return (antigo || []).slice();
  if (!antigo || antigo.length < 2) return novo.slice();
  const maisPerto = (p) => { let m = { i: -1, d: Infinity }; antigo.forEach((q, i) => { const d = km(p, q); if (d < m.d) m = { i, d }; }); return m; };
  const ini = maisPerto(novo[0]);
  const fim = maisPerto(novo[novo.length - 1]);
  let out = novo.slice();
  if (ini.d <= limKm && ini.i > 0) out = antigo.slice(0, ini.i).concat(out);
  if (fim.d <= limKm && fim.i < antigo.length - 1 && fim.i >= ini.i) out = out.concat(antigo.slice(fim.i + 1));
  return out.map((p, k) => ({ lat: p.lat, lng: p.lng, t: k * 1000 }));
}

// "Estou aguardando no ponto": o ponto mais perto de onde a pessoa está, se estiver a até limKm.
export function pontoParaEspera(pontos, lugar, limKm = 0.1) {
  let m = null;
  for (const [nome, p] of Object.entries(pontos || {})) {
    if (!p) continue;
    const d = km(lugar, p);
    if (d <= limKm && (!m || d < m.km)) m = { nome, km: d };
  }
  return m;
}
// Posição sugerida para o ponto: mediana das esperas (resiste a uma ou outra leitura ruim do GPS).
export function posicaoSugerida(esperas) {
  if (!esperas.length) return null;
  const med = (v) => { const a = v.slice().sort((x, y) => x - y); const k = Math.floor(a.length / 2); return a.length % 2 ? a[k] : (a[k - 1] + a[k]) / 2; };
  return { lat: med(esperas.map((e) => e.lat)), lng: med(esperas.map((e) => e.lng)) };
}
