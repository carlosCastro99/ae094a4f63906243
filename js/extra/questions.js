import { all, put, del, update, uuid } from '../core/db.js';
import { confirmSheet } from '../core/util.js';
import { h, sheet, toast, fmtDate, today, btn, field, autosaver, onChange } from './common.js';

const DRAFT = 'diario.pergunta';
const draftGet = () => { try { return localStorage.getItem(DRAFT) || ''; } catch { return ''; } };
const draftSet = (v) => { try { v ? localStorage.setItem(DRAFT, v) : localStorage.removeItem(DRAFT); } catch { /* sem localStorage */ } };

export function render(root) {
  let alive = true, seq = 0;
  const text = h('textarea', { rows: 3, value: draftGet(), autocapitalize: 'sentences', onInput: (e) => draftSet(e.target.value) });
  const list = h('div', { class: 'stack' });
  root.append(h('div', { class: 'stack' },
    h('section', { class: 'card stack-s' }, field('Nova pergunta', text),
      btn('Guardar pergunta', async () => {
        const t = text.value.trim();
        if (!t) { text.focus(); return; }
        await put('questions', { id: uuid(), date: today(), createdAt: Date.now(), text: t, answer: '', answeredAt: null, done: false });
        text.value = ''; draftSet(''); await draw();
      }, 'primary btn-block')),
    list));

  const draw = async () => {
    const my = ++seq;
    const qs = await all('questions');
    if (!alive || my !== seq) return;
    const when = (q) => q.date + String(q.createdAt || q.updatedAt || 0).padStart(15, '0');
    const open = qs.filter((q) => !q.done).sort((a, b) => when(a).localeCompare(when(b)));
    const done = qs.filter((q) => q.done).sort((a, b) => (b.answeredAt || 0) - (a.answeredAt || 0));
    list.replaceChildren(
      h('h2', { class: 'x-h' }, `Por responder (${open.length})`),
      ...(open.length ? open.map((q) => h('section', { class: 'card stack-s' },
        h('p', { class: 'x-q' }, q.text), h('p', { class: 'muted small' }, fmtDate(q.date, 'medium')),
        q.answer && h('p', null, q.answer),
        h('div', { class: 'x-actions' }, btn('Respondida', () => edit(q, true)), btn('Alterar', () => edit(q, false))))) : [h('p', { class: 'card empty' }, 'Nenhuma pergunta por responder.')]),
      ...(done.length ? [h('details', { class: 'card x-details' }, h('summary', null, `Respondidas (${done.length})`),
        done.map((q) => h('div', { class: 'x-done' },
          h('p', { class: 'x-q' }, q.text), h('p', null, q.answer || 'Sem resposta escrita.'),
          h('div', { class: 'row' }, h('span', { class: 'muted small grow' }, q.answeredAt ? `Respondida a ${fmtDate(q.answeredDate || q.date, 'medium')}` : ''),
            h('button', { type: 'button', class: 'btn-text', onClick: () => edit(q, true) }, 'Alterar')))))] : []));
  };

  function edit(q, answering) {
    const cur = { text: q.text, answer: q.answer || '' };
    let gone = false;
    const auto = autosaver(async () => { if (!gone) await update('questions', q.id, (r) => (r ? { ...r, text: cur.text.trim() || r.text, answer: cur.answer } : undefined)); });
    const area = (key, rows) => h('textarea', { rows, value: cur[key], autocapitalize: 'sentences', onInput: (e) => { cur[key] = e.target.value; auto.touch(); } });
    sheet({
      title: answering ? 'Resposta' : 'Alterar pergunta', closeLabel: 'Fechar',
      content: answering ? [h('p', { class: 'x-q' }, q.text), field('O que responderam (opcional)', area('answer', 5))] : field('Pergunta', area('text', 4)),
      actions: [
        answering && !q.done && { label: 'Marcar como respondida', kind: 'primary', onClick: async () => {
          await auto.flush();
          await update('questions', q.id, (r) => r && { ...r, answer: cur.answer, done: true, answeredAt: Date.now(), answeredDate: today() });
        } },
        q.done && { label: 'Voltar a pôr por responder', onClick: async () => {
          await auto.flush(); await update('questions', q.id, (r) => r && { ...r, done: false, answeredAt: null, answeredDate: null });
        } },
        (!answering || q.done) && { label: 'Apagar', kind: 'danger', onClick: async () => {
          if (!await confirmSheet({ title: 'Apagar esta pergunta?', text: q.text, ok: 'Apagar', danger: true })) return false;
          await auto.flush(); gone = true; await del('questions', q.id); toast('Pergunta apagada');
        } }].filter(Boolean),
      onClose: async () => { await auto.stop(); draw(); },
    });
  }
  draw();
  const off = onChange(['questions'], draw);
  return () => { alive = false; off(); };
}
