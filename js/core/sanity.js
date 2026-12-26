// Limites de plausibilidade: servem para apanhar enganos de escrita, não para interpretar valores.
import { fmtNum } from './util.js';
export const MEASURES = {
  temp: { label: 'Temperatura', unit: '°C', lo: 34, hi: 42, dec: 1, ex: '37,2' },
  peso: { label: 'Peso', unit: 'kg', lo: 35, hi: 200, dec: null, ex: '72,5' },
  tensao: { label: 'Tensão arterial', unit: 'mmHg', lo: 70, hi: 220, lo2: 35, hi2: 130, dec: 0 },
  oxigenio: { label: 'Oxigénio', unit: '%', lo: 80, hi: 100, dec: 0, ex: '97' },
  glicemia: { label: 'Glicemia', unit: 'mg/dL', lo: 40, hi: 450, dec: 0, ex: '105' },
  pulso: { label: 'Pulso', unit: 'bpm', lo: 35, hi: 200, dec: 0, ex: '78' }
};
export const fmtMeasure = m => {
  const d = MEASURES[m.type];
  const v = d.dec == null ? fmtNum(m.value) : fmtNum(m.value, Number.isInteger(m.value) && d.dec === 0 ? 0 : Math.max(d.dec, (String(m.value).split('.')[1] || '').length));
  return m.type === 'tensao' ? `${v}/${fmtNum(m.value2)}` : `${v} ${d.unit}`;
};
/** -> texto da dúvida, ou null se plausível. lastWeight: último peso conhecido. */
export function doubt(type, v, v2, lastWeight) {
  const d = MEASURES[type];
  if (v < d.lo || v > d.hi) return `${d.label} de ${fmtNum(v)}${type === 'tensao' ? '/' + fmtNum(v2) : ''} ${d.unit} está fora do que é habitual.`;
  if (type === 'tensao' && (v2 < d.lo2 || v2 > d.hi2)) return `O segundo valor, ${fmtNum(v2)}, está fora do que é habitual.`;
  if (type === 'tensao' && v2 >= v) return 'O segundo valor costuma ser mais baixo do que o primeiro.';
  if (type === 'peso' && lastWeight != null && Math.abs(v - lastWeight) > 5) return `São mais de 5 kg de diferença do último peso (${fmtNum(lastWeight)} kg).`;
  return null;
}
