// Mood: cinco caras, de triste (1) a alegre (5). No registo do dia:
//  - moods: [{id, time, v, note}], cada momento marcado; time '' se não se sabe a hora.
//  - mood: o do último momento. É o que as visitas veem, se a opção estiver ligada. null é por marcar.
//  - moodDay: o mood do dia escolhido à mão; null quer dizer a média dos momentos.
export const MOODS = ['Triste', 'Em baixo', 'Assim-assim', 'Bem', 'Alegre'];
export const moodLabel = n => MOODS[n - 1] || '';
const byTime = (a, b) => (a.time || '').localeCompare(b.time || '');
/** Momentos por ordem de hora. Uma versão anterior guardava só o último mood, sem hora: conta como um momento. */
export const moodsOf = d => d.moods ? [...d.moods].sort(byTime) : d.mood ? [{ id: 'mood-' + d.id, time: '', v: d.mood, note: '' }] : [];
export const lastMood = l => l.length ? [...l].sort(byTime).pop().v : null;
/** O mood do dia inteiro: o escolhido, ou a média dos momentos. */
export const dayMood = d => { const l = moodsOf(d); return d.moodDay || (l.length ? Math.round(l.reduce((n, m) => n + m.v, 0) / l.length) : null); };
/** Troca os momentos do dia e acerta o último. */
export const setMoods = (d, l) => { d.moods = [...l].sort(byTime); d.mood = lastMood(d.moods); };
// As mesmas caras estão na página das visitas, em drive/Code.gs.
const PARTS = [
  '<path d="M8 17.200a4.600 4.600 0 0 1 8 0"/><path d="M7 8.300l2.400-.9M17 8.300l-2.400-.9"/><path d="M7.700 13.200c-.8 1-.8 1.900 0 1.900s.8-.9 0-1.900z" fill="currentColor" stroke-width=".6"/>',
  '<path d="M8.500 16.500a4.800 4.800 0 0 1 7 0"/>',
  '<path d="M8.500 15.500h7"/>',
  '<path d="M8 14.300a5 5 0 0 0 8 0"/>',
  '<path d="M7.200 13.500h9.600a4.800 4.800 0 0 1-9.600 0z" fill="currentColor"/>'
];
export const face = n => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9.800"/><path d="M8.800 10.200v.6M15.200 10.200v.6" stroke-width="2.200"/>${PARTS[n - 1]}</svg>`;
