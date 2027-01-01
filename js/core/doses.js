// Contas da medicação: dosagem de cada toma, dias da semana, intervalo entre tomas SOS e lista de casa.
//  meds: strength é a dose de cada unidade, units a quantidade por toma, dose o texto da receita (como tomar).
//  days: dias da semana em que se toma, de 0 (domingo) a 6; vazio é todos. gap: horas entre tomas SOS. home: lista de casa.
//  doses guardam strength, units e dose tal como estavam nessa toma: mudar o medicamento não muda o que já foi tomado.
import { currentLeave } from './days.js';
import { fmtNum, localDate, nowTime, today, addDays } from './util.js';

const NUM = /^(\d{1,3}(?:[.\s]\d{3})+|\d+)(?:,(\d+))?$/, DEC = /^(0\.\d+|\d+\.(?:\d{1,2}|\d{4,}))$/;
function num(s) {
  if (DEC.test(s)) return Number(s);
  const m = s.match(NUM);
  return m && Number(m[1].replace(/[.\s]/g, '') + (m[2] ? `.${m[2]}` : ''));
}
/** "20 mg" vezes 2 -> "40 mg". Nas associações multiplica cada parte. null se não for uma dose simples, como "5 mg/ml". */
export function times(strength, units) {
  const bits = (strength || '').trim().split(/\s*([+/])\s*/);
  if (!(units > 0)) return null;
  const out = [];
  for (let i = 0; i < bits.length; i += 2) {
    const m = bits[i].match(/^(\d[\d.,\s]*?)\s*(mg|mcg|µg|μg|g|ml|ui)?$/i), n = m && num(m[1]);
    if (!n || (i === bits.length - 1 && !m[2]) || (bits[i - 1] === '/' && /ml/i.test(m[2] || ''))) return null;
    out.push(fmtNum(Number((n * units).toPrecision(12))) + (m[2] ? ` ${m[2]}` : ''));
  }
  return out.reduce((a, x, i) => a + (i ? ` ${bits[i * 2 - 1]} ` : '') + x, '');
}
/** Dosagem de uma toma: "40 mg (2 × 20 mg)". Vazio enquanto não se disser a quantidade. */
export function doseText({ strength, units }) {
  if (!(units > 0)) return '';
  const s = (strength || '').trim(), n = fmtNum(units);
  if (!s) return `${n} ${units > 1 ? 'unidades' : 'unidade'}`;
  const t = times(s, units);
  return t ? `${t} (${n} × ${s})` : `${n} × ${s}`;
}

export const WEEK = [[1, 'seg', 'segunda-feira'], [2, 'ter', 'terça-feira'], [3, 'qua', 'quarta-feira'], [4, 'qui', 'quinta-feira'], [5, 'sex', 'sexta-feira'], [6, 'sáb', 'sábado'], [0, 'dom', 'domingo']];
export const daysText = m => (!m.sos && m.days?.length ? WEEK.filter(([d]) => m.days.includes(d)).map(w => w[1]).join(', ') : '');
export const takenOn = (m, date) => !m.days?.length || m.days.includes(new Date(`${date}T12:00:00`).getDay());

/** Fim do intervalo mínimo depois da última toma, ou null se já passou ou não há intervalo. -> { last, next } */
export function waitFor(m, doses, now = Date.now()) {
  if (!(m.gap > 0)) return null;
  const at = d => new Date(`${d.date}T${d.time}:00`).getTime();
  const last = doses.filter(d => d.medId === m.id && at(d) <= now).sort((a, b) => at(a) - at(b)).pop();
  const next = last && at(last) + m.gap * 36e5;
  return last && next > now ? { last, next: new Date(next) } : null;
}
export function clock(d) {
  const day = localDate(d), t = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return day === today() ? `às ${t}` : day === addDays(today(), 1) ? `amanhã às ${t}` : `dia ${d.getDate()} às ${t}`;
}

/** A alta em que se estava neste dia, ou null. Hoje conta a hora; num dia passado, como ele acabou. */
export const leaveOn = (date, events) => currentLeave(events, date + (date === today() ? nowTime() : '24'));
/** Junta a cada medicamento se é da lista de casa. Os que vieram de uma receita, antes de haver duas listas, são de casa. */
export function withHome(meds, events) {
  const rx = new Set(events.filter(e => e.type === 'receita' && e.medId).map(e => e.medId));
  return meds.map(m => ({ ...m, home: m.home ?? rx.has(m.id) }));
}
