import { getSettings, saveSettings } from '../core/settings.js';
import { h, isDate, parseNum, fmtNum, toast, confirmSheet, isStandalone, errorText, debounce } from '../core/util.js';
import { icons } from '../core/icons.js';
import { readiness, checkUpdate, applyUpdate, updateReady } from '../core/offline.js';
import { EVERY } from '../core/auto.js';
import { telHref } from './fever.js';

const ico = svg => h('span', { class: 'ic', html: svg });
const link = (href, icon, label) => h('a', { href }, ico(icon), h('b', { class: 'grow' }, label), h('span', { html: icons.right.replace('<svg', '<svg class="chev"'), style: { display: 'contents' } }));

export function mais(extra) {
  return root => {
    root.append(h('div', { class: 'page-head' }, h('h1', null, 'Mais')), h('div', { class: 'stack' },
      extra ? h('nav', { class: 'list', 'aria-label': 'Ferramentas' }, Object.entries(extra).map(([k, v]) => link('#' + k, v.icon, v.title))) : h('p', { class: 'note warn' }, 'Medicação, análises e timelapse não abriram. Fecha a app e volta a abri-la.'),
      h('nav', { class: 'list', 'aria-label': 'Dados e definições' }, link('#visitas', icons.people, 'Visitas'), link('#lembretes', icons.bell, 'Lembretes'), link('#backup', icons.backup, 'Backup'), link('#definicoes', icons.gear, 'Definições'), link('#erros', icons.warn, 'Registo de erros')),
      h('div', { class: 'brand' }, h('img', { src: './icons/logo.svg', alt: '', width: 40, height: 40 }), h('b', null, 'MyHealthAdventure'))));
  };
}

/** Estado "Pronta a funcionar sem o site", confirmado ficheiro a ficheiro. Atualiza-se sozinho. */
export function readinessBox() {
  const el = h('div', { class: 'note', id: 'ready', role: 'status' }, 'A confirmar os ficheiros da app');
  let t = null, alive = true;
  const draw = async () => {
    clearTimeout(t);
    const r = await readiness();
    if (!alive) return;
    el.dataset.state = r.state;
    el.className = 'note' + (r.state === 'broken' ? ' danger' : r.state === 'none' ? ' warn' : '');
    el.textContent = r.state === 'ready' ? `Pronta a funcionar sem o site e sem rede. Versão ${r.version}, ${r.total} ficheiros confirmados.`
      : r.state === 'installing' ? 'A guardar a app no telemóvel. Mantém-na aberta até ficar pronta.'
      : r.state === 'broken' ? `Faltam ${r.missing.length} ficheiros da app neste telemóvel. Faz já um backup. Depois, com o site disponível, toca em "Procurar atualização" para os repor.`
      : 'A app ainda não está guardada no telemóvel: sem o site, pode não abrir.';
    if (r.state === 'installing' || r.state === 'none') t = setTimeout(draw, 2000);
  };
  window.addEventListener('offline:state', draw);
  draw();
  return { el, draw, stop() { alive = false; clearTimeout(t); window.removeEventListener('offline:state', draw); } };
}

export async function definicoes(root) {
  const s = await getSettings();
  const adm = h('input', { type: 'date', value: s.admissionDate || '', id: 'set-adm' }), tr = h('input', { type: 'date', value: s.treatmentDate || '', id: 'set-tr' });
  const fever = h('input', { type: 'text', inputmode: 'decimal', value: fmtNum(s.feverLimit), id: 'set-fever', autocomplete: 'off' });
  const phone = h('input', { type: 'tel', value: s.hospitalPhone || '', id: 'set-phone', autocomplete: 'off', placeholder: 'Opcional' });
  const every = h('select', { id: 'set-every', value: String(s.autoMinutes) }, EVERY.map(n => h('option', { value: n }, `De ${n} em ${n} minutos`)));
  const save = async p => { try { await saveSettings(p); toast('Guardado', 'ok'); } catch (e) { toast(errorText(e), 'danger'); } };
  adm.addEventListener('change', async () => {
    if (!isDate(adm.value)) { adm.value = s.admissionDate || ''; toast('A data de internamento é precisa para contar os dias.', 'warn'); return; }
    s.admissionDate = adm.value; await save({ admissionDate: adm.value });
  });
  tr.addEventListener('change', () => save({ treatmentDate: isDate(tr.value) ? tr.value : null }));
  every.addEventListener('change', () => save({ autoMinutes: Number(every.value) }));
  fever.addEventListener('change', async () => {
    const v = parseNum(fever.value);
    if (v == null || v < 35 || v > 41) { fever.value = fmtNum(s.feverLimit); toast('Escreve um valor entre 35 e 41 °C.', 'warn'); return; }
    if (v > 38 && !await confirmSheet({ title: 'Subir o limite?', text: `O aviso só aparece a partir de ${fmtNum(v)} °C. Muda-o só se a equipa clínica te tiver dito para o fazer.`, ok: 'Mudar' })) { fever.value = fmtNum(s.feverLimit); return; }
    s.feverLimit = v; await save({ feverLimit: v });
  });
  const savePhone = debounce(() => save({ hospitalPhone: phone.value.trim() }), 700);
  phone.addEventListener('input', savePhone); phone.addEventListener('blur', () => savePhone.flush());
  phone.addEventListener('change', () => { if (phone.value.trim() && !telHref(phone.value)) toast('Esse número não parece válido.', 'warn'); });

  const store = h('div', { class: 'small', id: 'storage' }, 'A calcular');
  const drawStore = async () => {
    const [e, p] = await Promise.all([navigator.storage?.estimate?.().catch(() => null), navigator.storage?.persisted?.().catch(() => null)]);
    const mb = n => n > 1073741824 ? `${(n / 1073741824).toFixed(1).replace('.', ',')} GB` : `${(n / 1048576).toFixed(n < 10485760 ? 1 : 0).replace('.', ',')} MB`;
    store.replaceChildren(h('p', null, e && e.usage != null ? `Em uso: ${mb(e.usage)}${e.quota ? ` de ${mb(e.quota)} possíveis` : ''}.` : 'O iPhone não indica o espaço em uso.'),
      h('p', { class: 'muted' }, p ? 'Armazenamento protegido: o iPhone não o limpa sozinho.' : 'O iPhone não garantiu este armazenamento. Mantém os backups em dia.'));
  };
  const box = readinessBox(), res = h('p', { class: 'small', id: 'upd-result', role: 'status' });
  const look = h('button', { type: 'button', class: 'btn btn-block', id: 'upd-check', onClick: async () => {
    look.disabled = true; res.textContent = 'A procurar';
    const r = await checkUpdate().catch(() => 'offline');
    res.textContent = { new: 'Há uma versão nova pronta. Só é aplicada quando tocares em "Atualizar agora".', same: 'Já tens a versão mais recente.', offline: 'O site não está disponível agora. A app continua a funcionar com a versão que tens.', failed: 'A transferência não ficou completa. A versão que tens continua intacta. Tenta outra vez.', repaired: 'Os ficheiros em falta foram repostos.' }[r];
    look.disabled = false; box.draw(); drawApply();
  } }, 'Procurar atualização');
  const apply = h('button', { type: 'button', class: 'btn btn-primary btn-block', id: 'upd-apply', hidden: true, onClick: applyUpdate }, 'Atualizar agora');
  const drawApply = async () => { apply.hidden = !await updateReady(); };

  root.append(h('div', { class: 'page-head' }, h('a', { class: 'back', href: '#mais', 'aria-label': 'Voltar', html: icons.left }), h('h1', null, 'Definições')), h('div', { class: 'stack' },
    h('section', { class: 'card stack' }, h('h2', null, 'Datas'),
      h('label', { class: 'field' }, h('span', null, 'Primeiro dia de internamento'), adm), h('label', { class: 'field' }, h('span', null, 'Primeiro dia de tratamento'), tr, h('span', { class: 'hint' }, 'Opcional. Se a data mudar, muda-a aqui.'))),
    h('section', { class: 'card stack' }, h('h2', null, 'Aviso de febre'),
      h('label', { class: 'field' }, h('span', null, 'Avisar a partir de (°C)'), fever), h('label', { class: 'field' }, h('span', null, 'Telefone do hospital'), phone, h('span', { class: 'hint' }, 'Aparece como botão de chamada no aviso.'))),
    h('section', { class: 'card stack' }, h('h2', null, 'Backup automático'),
      h('label', { class: 'field' }, h('span', null, 'Com a app aberta, enviar'), every, h('span', { class: 'hint' }, 'Também envia ao abrir a app, ao voltar a ela e depois de cada foto.')),
      h('a', { class: 'btn btn-block', href: '#backup' }, 'Abrir o backup')),
    h('section', { class: 'card stack-s' }, h('h2', null, 'Lembretes'),
      h('p', { class: 'small' }, 'A app pode avisar-te todos os dias para registares a foto, o peso e as refeições.'),
      h('a', { class: 'btn btn-block', href: '#lembretes' }, 'Abrir os lembretes')),
    h('section', { class: 'card stack' }, h('h2', null, 'A app neste telemóvel'), box.el, look, res, apply),
    h('section', { class: 'card stack-s' }, h('h2', null, 'Armazenamento'), store),
    isStandalone() ? null : h('p', { class: 'note warn' }, 'Estás a usar a app no Safari. Os dados daqui não passam para a app instalada no ecrã principal, a não ser por backup.')));
  drawStore(); drawApply();
  return () => { box.stop(); savePhone.flush(); };
}
