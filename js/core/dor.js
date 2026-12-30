// Dor ao longo do dia, de 0 a 10. No registo do dia:
//  - dores: [{id, time, v, note}], cada mudança marcada; time '' se não se sabe a hora.
//  - symptoms.dor: a da última mudança, como nas versões anteriores. null é por preencher.
const byTime = (a, b) => (a.time || '').localeCompare(b.time || '');
/** Mudanças por ordem de hora. As versões anteriores guardavam um só valor, sem hora: conta como uma. */
export const painsOf = d => d?.dores ? [...d.dores].sort(byTime) : d?.symptoms?.dor != null ? [{ id: 'dor-' + d.id, time: '', v: d.symptoms.dor, note: '' }] : [];
/** Troca as mudanças do dia e acerta o último valor. */
export const setPains = (d, l) => { d.dores = [...l].sort(byTime); d.symptoms = { ...(d.symptoms || {}), dor: d.dores.length ? d.dores[d.dores.length - 1].v : null }; };
/** [mais baixa, mais alta] do dia, ou null. */
export const painRange = d => { const v = painsOf(d).map(m => m.v); return v.length ? [Math.min(...v), Math.max(...v)] : null; };
/** '3', ou '2 a 7' se mudou durante o dia. */
export const painText = (d, sep = ' a ') => { const r = painRange(d); return !r ? '' : r[0] === r[1] ? String(r[0]) : r.join(sep); };
