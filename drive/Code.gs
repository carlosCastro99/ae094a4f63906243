/**
 * MyHealthAdventure: recebe backups já cifrados no telemóvel e guarda-os numa pasta do teu Google Drive.
 *
 * - Só acrescenta ficheiros. Não lista, não devolve conteúdos, não substitui e não apaga.
 * - Permissão pedida (drive.file): só alcança os ficheiros que este próprio script criou.
 * - Lembretes: à hora marcada, pede à Apple que mostre uma notificação vazia no telemóvel. O texto é escolhido lá.
 *   Para isso pede mais duas permissões: ligar a serviços externos (só usa *.push.apple.com) e correr a horas certas.
 * - Visitas: serve uma página onde quem tiver o link marca visitas. Só mostra as horas livres, nunca quem marcou nem os backups.
 * - Não há segredos neste ficheiro. O segredo é criado por setup() e fica nas propriedades do script.
 *
 * Correr setup() uma vez no editor e copiar o segredo que aparece no registo de execução.
 */
var PASTA = 'MyHealthAdventure backups';
var MAX_BYTES = 16 * 1024 * 1024;
var NOME = /^diario-\d{4}-\d{2}-\d{2}-\d{6}-(auto|teste)-[0-9a-f]{8}\.diario$/;
var MAX_REGISTOS = 400;
// Para trocar o segredo: pôr true, correr setup, colar o segredo novo na app e voltar a pôr false.
// Não é uma função porque as funções sem _ no fim do nome podem ser chamadas a partir da página das visitas.
var MUDAR_SEGREDO = false;

function setup() {
  // Se faltar alguma autorização (o Google deixa recusar uma a uma), para aqui e volta a pedi-la.
  ScriptApp.requireAllScopes(ScriptApp.AuthMode.FULL);
  var p = PropertiesService.getScriptProperties();
  if (!p.getProperty('pasta')) {
    var f = Drive.Files.create({ name: PASTA, mimeType: 'application/vnd.google-apps.folder' }, null, { fields: 'id' });
    p.setProperty('pasta', f.id);
  }
  if (MUDAR_SEGREDO || !p.getProperty('segredo')) p.setProperty('segredo', novoTexto_());
  // Refazer o agendamento, exceto se estiver comprovadamente vivo: um que tenha sido criado antes de todas as
  // autorizações pode falhar em silêncio.
  if (!temGatilho_() || !(Date.now() - Number(p.getProperty('verificou')) < 11 * 60000)) {
    ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'enviarLembretes') ScriptApp.deleteTrigger(t); });
    p.deleteProperty('verificou');
    ScriptApp.newTrigger('enviarLembretes').timeBased().everyMinutes(5).create();
  }
  console.log('Segredo para colar na app: ' + p.getProperty('segredo'));
}

function novoTexto_() {
  return (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
}

function doPost(e) {
  try {
    return responder_(receber_(e));
  } catch (err) {
    console.error(err && err.message);
    return responder_({ ok: false, error: 'interno' });
  }
}

function responder_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function receber_(e) {
  var texto = e && e.postData && e.postData.contents;
  if (!texto || texto.length > MAX_BYTES * 1.4) return { ok: false, error: 'tamanho' };
  var m;
  try { m = JSON.parse(texto); } catch (x) { return { ok: false, error: 'formato' }; }
  var p = PropertiesService.getScriptProperties();
  if (!m || typeof m !== 'object' || !igual_(m.secret, p.getProperty('segredo'))) return { ok: false, error: 'segredo' };
  if (typeof m.acao === 'string') { // o segredo já foi confirmado: pode dizer-se à app o que falhou
    try { return m.acao.indexOf('visitas') === 0 ? visitas_(m, p) : lembretes_(m, p); }
    catch (err) { console.error(err && err.message); return { ok: false, error: /permission|authoriz|autoriza|permiss/i.test(String(err && err.message)) ? 'permissao' : 'interno', detalhe: String(err && err.message).slice(0, 200) }; }
  }
  if (typeof m.name !== 'string' || !NOME.test(m.name)) return { ok: false, error: 'nome' };
  if (typeof m.data !== 'string' || typeof m.sha256 !== 'string') return { ok: false, error: 'formato' };

  var bytes = Utilities.base64Decode(m.data);
  if (!bytes.length || bytes.length > MAX_BYTES) return { ok: false, error: 'tamanho' };
  var marca = 'DIARIOBK'; // só entram ficheiros cifrados pela app
  for (var i = 0; i < marca.length; i++) if (bytes[i] !== marca.charCodeAt(i)) return { ok: false, error: 'formato' };
  var hash = hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes));
  if (hash !== m.sha256.toLowerCase()) return { ok: false, error: 'transferencia' };

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, error: 'ocupado' };
  try {
    var chave = 'f:' + m.name, visto = p.getProperty(chave), id = null;
    if (visto) {
      visto = JSON.parse(visto);
      if (visto.h !== hash) return { ok: false, error: 'conflito' };
      id = visto.id; // já recebido: confirmar outra vez, sem duplicar
    }
    var f = id ? ver_(id) : null;
    if (!f) {
      id = Drive.Files.create({ name: m.name, parents: [p.getProperty('pasta')], mimeType: 'application/octet-stream' },
        Utilities.newBlob(bytes, 'application/octet-stream', m.name), { fields: 'id' }).id;
      p.setProperty(chave, JSON.stringify({ id: id, h: hash, t: Date.now() }));
      limpar_(p);
      f = ver_(id);
    }
    // SHA-256 calculado pelo Drive sobre o conteúdo que ficou gravado, não sobre o que foi recebido.
    for (var n = 0; n < 6 && f && !f.sha256Checksum; n++) { Utilities.sleep(500); f = ver_(id); }
    if (!f || !f.sha256Checksum) return { ok: false, error: 'verificacao' };
    return { ok: true, name: f.name, size: Number(f.size), sha256: f.sha256Checksum };
  } finally {
    lock.releaseLock();
  }
}

/** Estado de um ficheiro criado por este script, ou null se já não existir (ou estiver no lixo). */
function ver_(id) {
  try {
    var f = Drive.Files.get(id, { fields: 'id,name,size,sha256Checksum,trashed' });
    return f && !f.trashed ? f : null;
  } catch (x) {
    if (/not found|404/i.test(String(x && x.message))) return null;
    throw x;
  }
}

/** Esquece os registos de envio mais antigos (só a memória para repetições; os ficheiros ficam). */
function limpar_(p) {
  var todos = p.getProperties(), ks = Object.keys(todos).filter(function (k) { return k.indexOf('f:') === 0; });
  if (ks.length <= MAX_REGISTOS) return;
  ks.sort(function (a, b) { return JSON.parse(todos[a]).t - JSON.parse(todos[b]).t; });
  ks.slice(0, ks.length - MAX_REGISTOS).forEach(function (k) { p.deleteProperty(k); });
}

/** Comparação que não revela, pelo tempo, em que carácter falhou. */
function igual_(a, b) {
  if (typeof a !== 'string' || !a || !b) return false;
  var x = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, a), y = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, b), d = 0;
  for (var i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d === 0;
}

function hex_(bytes) {
  return bytes.map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join('');
}

// ---- lembretes
var PUSH = /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)*\.push\.apple\.com\/[\w.\/-]{10,1000}$/;
var HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
var TROCO = 90, SLOT = 43200, ATRASO = 30; // assinaturas por propriedade; segundos por assinatura; minutos em que ainda vale avisar

function temGatilho_() {
  return ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'enviarLembretes'; });
}

function lembretes_(m, p) {
  if (m.acao === 'lembretes-parar') { esquecer_(p); return { ok: true }; }
  if (m.acao === 'lembretes-teste') {
    var c = JSON.parse(p.getProperty('lembretes') || 'null');
    if (!c) return { ok: false, error: 'expirou' };
    var r = enviar_(p, c, Date.now());
    return r.ok ? { ok: true } : { ok: false, error: r.erro, detalhe: r.detalhe };
  }
  if (m.acao === 'lembretes-estado') {
    return { ok: true, gatilho: temGatilho_(), ligado: !!p.getProperty('lembretes'), verificou: Number(p.getProperty('verificou')) || null, ultimo: JSON.parse(p.getProperty('ultimo') || 'null') };
  }
  if (m.acao !== 'lembretes') return { ok: false, error: 'formato' };
  var certo = PUSH.test(m.endpoint) && /^[\w-]{87}$/.test(m.chave) && /^[\w+\/-]{1,64}$/.test(m.fuso) && m.slot > 0 && m.slot % 1 === 0 &&
    Array.isArray(m.horas) && m.horas.length <= 12 && m.horas.every(function (h) { return HORA.test(h); }) &&
    Array.isArray(m.sigs) && m.sigs.length > 0 && m.sigs.length <= 400 && m.sigs.every(function (s) { return /^[\w-]{86}$/.test(s); });
  if (!certo) return { ok: false, error: 'formato' };
  if (p.getProperty('caiu') === m.endpoint) return { ok: false, error: 'expirou' };
  if (!temGatilho_()) return { ok: false, error: 'gatilho' };
  var antes = JSON.parse(p.getProperty('lembretes') || 'null'), novo = {
    endpoint: m.endpoint, chave: m.chave, fuso: m.fuso, horas: m.horas, slot: m.slot, n: m.sigs.length,
    desde: antes && antes.horas.join() === m.horas.join() ? antes.desde : Date.now() }; // horas novas não avisam para trás
  var props = { lembretes: JSON.stringify(novo) };
  for (var i = 0; i * TROCO < m.sigs.length; i++) props['s:' + i] = m.sigs.slice(i * TROCO, (i + 1) * TROCO).join('');
  p.setProperties(props);
  return { ok: true };
}

function esquecer_(p) {
  p.getKeys().forEach(function (k) { if (k === 'lembretes' || k === 'avisados' || k.indexOf('s:') === 0) p.deleteProperty(k); });
}

/** Corre de 5 em 5 minutos (gatilho criado por setup). */
function enviarLembretes() {
  var p = PropertiesService.getScriptProperties();
  p.setProperty('verificou', String(Date.now())); // a app mostra-o, para se ver se o agendamento está vivo
  try { verHoras_(p); }
  catch (err) {
    p.setProperty('ultimo', JSON.stringify({ t: Date.now(), ok: false, erro: 'interno', detalhe: String(err && err.message).slice(0, 200) }));
    throw err;
  }
}

function verHoras_(p) {
  var c = JSON.parse(p.getProperty('lembretes') || 'null');
  if (!c || !c.horas.length) return;
  var agora = Date.now(), hm = Utilities.formatDate(new Date(agora), c.fuso, 'HH:mm').split(':'), min = hm[0] * 60 + Number(hm[1]);
  var feitos = JSON.parse(p.getProperty('avisados') || '{}'), devidos = {};
  c.horas.forEach(function (h) {
    var a = h.split(':'), atraso = (min - a[0] * 60 - a[1] + 1440) % 1440, quando = agora - atraso * 60000;
    if (atraso > ATRASO || quando < c.desde - 60000) return;
    var dia = Utilities.formatDate(new Date(quando), c.fuso, 'yyyy-MM-dd');
    if (feitos[h] !== dia) devidos[h] = dia;
  });
  if (!Object.keys(devidos).length) return;
  var r = enviar_(p, c, agora);
  p.setProperty('ultimo', JSON.stringify({ t: agora, ok: r.ok, erro: r.erro, detalhe: r.detalhe, horas: Object.keys(devidos) }));
  if (!r.ok) return; // tenta outra vez daqui a 5 minutos, até ATRASO
  var fica = {};
  c.horas.forEach(function (h) { var d = devidos[h] || feitos[h]; if (d) fica[h] = d; });
  p.setProperty('avisados', JSON.stringify(fica));
}

function b64u_(t) { return Utilities.base64EncodeWebSafe(t).replace(/=+$/, ''); }

function enviar_(p, c, agora) {
  var slot = Math.floor(agora / 1000 / SLOT), i = slot - c.slot;
  if (i < 0 || i >= c.n) return { ok: false, erro: 'expirou' }; // app sem abrir há meses
  var sig = (p.getProperty('s:' + Math.floor(i / TROCO)) || '').substr((i % TROCO) * 86, 86);
  var aud = c.endpoint.match(/^https:\/\/[^\/]+/)[0];
  var jwt = b64u_('{"typ":"JWT","alg":"ES256"}') + '.' + b64u_('{"aud":"' + aud + '","exp":' + ((slot + 2) * SLOT - 60) + ',"sub":"mailto:app@example.com"}') + '.' + sig;
  var r = UrlFetchApp.fetch(c.endpoint, { method: 'post', muteHttpExceptions: true, followRedirects: false,
    headers: { TTL: '3600', Urgency: 'high', Authorization: 'vapid t=' + jwt + ', k=' + c.chave } });
  var n = r.getResponseCode();
  if (n >= 200 && n < 300) return { ok: true };
  console.error('Aviso recusado: ' + n + ' ' + r.getContentText().slice(0, 200));
  if (n === 404 || n === 410) { esquecer_(p); p.setProperty('caiu', c.endpoint); return { ok: false, erro: 'expirou' }; }
  return { ok: false, erro: 'envio', detalhe: String(n) };
}

// ---- visitas
// Cada horário (janela) é um só bloco: quem marca ocupa um lugar nele, e as pessoas combinam entre si quem entra e quando.
// Só se podem marcar os horários que o dono abriu ('v-abertos'). Reservar um lugar pela app não precisa de o horário estar aberto.
// Cada marcação fica numa propriedade 'v:<id>'. Os dados de quem visita apagam-se VISITAS_DIAS dias depois da visita.
// Funções sem _ no fim (visitas...) são as únicas que a página usa. Nenhuma devolve nomes de outras pessoas.
var VISITAS_DIAS = 7, VISITAS_MAX = 200;
var DIA = /^\d{4}-\d{2}-\d{2}$/, CHAVE = /^[0-9a-f]{32}$/;
var VISITAS = { janelas: [{ de: '11:00', ate: '14:30' }, { de: '16:00', ate: '19:30' }], lugares: 2, umaDeCada: true, aprovar: true,
  pessoas: [], nota: '', url: '', fuso: 'Europe/Lisbon' };

function doGet(e) {
  var q = (e && e.parameter) || {}, dados;
  try {
    dados = q.m ? { minha: String(q.m), r: JSON.parse(visitasMinha(String(q.m))) } : { codigo: String(q.v || ''), r: JSON.parse(visitasVer(String(q.v || ''))) };
  } catch (err) { console.error(err && err.message); dados = { r: { ok: false, error: 'interno' } }; }
  var json = JSON.stringify(dados).replace(/</g, '\\u003c').replace(/\u2028|\u2029/g, ' ');
  return HtmlService.createHtmlOutput(PAGINA_VISITAS.split('/*DADOS*/null').join(json))
    .setTitle('Marcar visita').addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function minutos_(h) { return h.slice(0, 2) * 60 + Number(h.slice(3, 5)); }
function maisDias_(dia, n) { return new Date(Date.parse(dia + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10); }
function config_(p) {
  var c = JSON.parse(p.getProperty('visitas') || '{}');
  Object.keys(VISITAS).forEach(function (k) { if (c[k] === undefined) c[k] = VISITAS[k]; });
  return c;
}
function agora_(c) {
  var d = new Date();
  return { dia: Utilities.formatDate(d, c.fuso, 'yyyy-MM-dd'), min: minutos_(Utilities.formatDate(d, c.fuso, 'HH:mm')) };
}
function marcacoes_(p) {
  var t = p.getProperties();
  return Object.keys(t).filter(function (k) { return k.indexOf('v:') === 0; }).map(function (k) { return JSON.parse(t[k]); });
}
function ativa_(m) { return m.estado === 'ok' || m.estado === 'pedido'; }

function abertos_(p) { return JSON.parse(p.getProperty('v-abertos') || '[]'); }
/** Horários abertos, com os lugares que sobram: [{dia, horas: [[de, ate, livres], ...]}]. O de hoje conta até acabar. */
function horarios_(c, marc, abertos, agora) {
  var out = [];
  abertos.filter(function (x) { return x.dia > agora.dia || (x.dia === agora.dia && minutos_(x.ate) > agora.min); })
    .sort(function (a, b) { return a.dia + a.de < b.dia + b.de ? -1 : 1; }).forEach(function (x) {
      if (!out.length || out[out.length - 1].dia !== x.dia) out.push({ dia: x.dia, horas: [] });
      out[out.length - 1].horas.push([x.de, x.ate, livres_(c, marc, x)]);
    });
  return out;
}
function livres_(c, marc, x) {
  var n = c.lugares;
  marc.forEach(function (m) { if (ativa_(m) && m.dia === x.dia && m.hora < x.ate && m.ate > x.de) n -= m.n; });
  return Math.max(0, n);
}

function visitasVer(codigo) {
  var p = PropertiesService.getScriptProperties();
  if (!igual_(codigo, p.getProperty('v-codigo'))) return JSON.stringify({ ok: false, error: 'link' });
  var c = config_(p);
  return JSON.stringify({ ok: true, dias: horarios_(c, marcacoes_(p), abertos_(p), agora_(c)), lugares: c.lugares, umaDeCada: c.umaDeCada, aprovar: c.aprovar, nota: c.nota });
}

/** O que a pessoa pode ver da sua própria marcação. A chave só existe no link dela. */
function publica_(c, m) {
  return { ok: true, nome: m.nome, n: m.n, dia: m.dia, hora: m.hora, ate: m.ate, estado: m.estado, link: c.url ? c.url + '?m=' + m.chave : '' };
}
function achar_(p, chave) {
  if (!CHAVE.test(chave)) return null;
  return marcacoes_(p).filter(function (m) { return igual_(m.chave, chave); })[0] || null;
}
function visitasMinha(chave) {
  var p = PropertiesService.getScriptProperties(), m = achar_(p, chave);
  return JSON.stringify(m ? publica_(config_(p), m) : { ok: false, error: 'link' });
}

/** Nome limpo, ou '' se não servir. */
function nome_(t) {
  var n = String(t || '').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim();
  return n.length > 60 ? '' : n;
}

function comTranca_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, error: 'ocupado' };
  try { return fn(); } finally { lock.releaseLock(); }
}

/** pedido: {chave, nome, n, dia, hora}. A chave é criada na página: repetir o mesmo pedido não marca duas vezes. */
function visitasMarcar(codigo, pedido) {
  var p = PropertiesService.getScriptProperties(), nova = false;
  if (!igual_(codigo, p.getProperty('v-codigo'))) return JSON.stringify({ ok: false, error: 'link' });
  var q = pedido || {}, nome = nome_(q.nome);
  if (!nome || !CHAVE.test(q.chave) || !DIA.test(q.dia) || !HORA.test(q.hora) || !(q.n >= 1 && q.n % 1 === 0)) return JSON.stringify({ ok: false, error: 'formato' });
  var r = comTranca_(function () {
    var c = config_(p), antes = achar_(p, q.chave);
    if (antes) return publica_(c, antes);
    limparVisitas_(p, c);
    var marc = marcacoes_(p);
    if (marc.length >= VISITAS_MAX) return { ok: false, error: 'cheio' };
    var livre = 0, ate = '';
    horarios_(c, marc, abertos_(p), agora_(c)).forEach(function (d) { if (d.dia === q.dia) d.horas.forEach(function (h) { if (h[0] === q.hora) { ate = h[1]; livre = h[2]; } }); });
    if (livre < q.n) return { ok: false, error: 'cheio' };
    var m = { id: Utilities.getUuid().slice(0, 8), chave: q.chave, nome: nome, n: Number(q.n), dia: q.dia, hora: q.hora, ate: ate, estado: c.aprovar ? 'pedido' : 'ok', t: Date.now() };
    p.setProperty('v:' + m.id, JSON.stringify(m));
    guardarAviso_(p, m.estado === 'pedido' ? 'pedido' : 'nova', m);
    nova = true;
    return publica_(c, m);
  });
  if (nova) avisar_(p);
  return JSON.stringify(r);
}

function visitasDesmarcar(chave) {
  var p = PropertiesService.getScriptProperties(), mudou = false;
  var r = comTranca_(function () {
    var m = achar_(p, chave);
    if (!m) return { ok: false, error: 'link' };
    if (ativa_(m)) {
      m.estado = 'desmarcada';
      p.setProperty('v:' + m.id, JSON.stringify(m));
      guardarAviso_(p, 'desmarcada', m);
      mudou = true;
    }
    return publica_(config_(p), m);
  });
  if (mudou) avisar_(p);
  return JSON.stringify(r);
}

function limparVisitas_(p, c) {
  var limite = maisDias_(agora_(c).dia, -VISITAS_DIAS);
  marcacoes_(p).forEach(function (m) { if (m.dia < limite) p.deleteProperty('v:' + m.id); });
}

/** O push vai vazio: o texto fica aqui até a app o vir buscar com o segredo. */
function guardarAviso_(p, tipo, m) {
  var l = JSON.parse(p.getProperty('v-avisos') || '[]');
  l.push({ tipo: tipo, nome: m.nome, n: m.n, dia: m.dia, hora: m.hora, ate: m.ate });
  p.setProperty('v-avisos', JSON.stringify(l.slice(-10)));
}
function avisar_(p) {
  try { // um aviso que falhe nunca pode estragar a marcação
    var c = JSON.parse(p.getProperty('lembretes') || 'null');
    if (c) enviar_(p, c, Date.now());
  } catch (err) { console.error(err && err.message); }
}

/** Pedidos da app, já com o segredo confirmado. */
function visitas_(m, p) {
  if (m.acao === 'visitas-avisos') {
    return comTranca_(function () {
      var l = JSON.parse(p.getProperty('v-avisos') || '[]');
      if (l.length) p.deleteProperty('v-avisos');
      return { ok: true, avisos: l };
    });
  }
  return comTranca_(function () {
    var c = config_(p), erro = null;
    if (URL_APP.test(m.url) && FUSO.test(m.fuso) && (m.url !== c.url || m.fuso !== c.fuso)) { c.url = m.url; c.fuso = m.fuso; p.setProperty('visitas', JSON.stringify(c)); }
    if (m.acao !== 'visitas' && !p.getProperty('v-codigo')) p.setProperty('v-codigo', novoTexto_().slice(0, 24));
    if (m.acao === 'visitas-config') erro = guardarConfig_(p, c, m.config);
    else if (m.acao === 'visitas-semana') erro = guardarSemana_(p, c, m);
    else if (m.acao === 'visitas-reservar') erro = reservar_(p, c, m);
    else if (m.acao === 'visitas-link') p.setProperty('v-codigo', novoTexto_().slice(0, 24));
    else if (m.acao === 'visitas-mudar') {
      var v = JSON.parse((/^[0-9a-f]{8}$/.test(m.id) && p.getProperty('v:' + m.id)) || 'null');
      if (!v) erro = 'desapareceu';
      else if (m.estado !== 'ok' && m.estado !== 'cancelada') erro = 'formato';
      else if (!ativa_(v)) erro = 'mudou'; // a pessoa desmarcou entretanto
      else { v.estado = m.estado; p.setProperty('v:' + v.id, JSON.stringify(v)); }
    } else if (m.acao !== 'visitas') erro = 'formato';
    if (erro) return { ok: false, error: erro };
    limparVisitas_(p, c);
    return { ok: true, config: config_(p), codigo: p.getProperty('v-codigo'), abertos: abertos_(p), push: !!p.getProperty('lembretes'),
      marcacoes: marcacoes_(p).map(function (x) { return { id: x.id, nome: x.nome, n: x.n, dia: x.dia, hora: x.hora, ate: x.ate, estado: x.estado, reserva: !!x.reserva }; }) };
  });
}

var URL_APP = /^https:\/\/script\.google\.com\/macros\/s\/[\w-]{20,200}\/exec$/, FUSO = /^[\w+\/-]{1,64}$/;

/** Lista de horários válida: cada um com início antes do fim, e sem se sobreporem no mesmo dia. */
function semSobrepor_(l) {
  return l.every(function (x) { return x && HORA.test(x.de) && HORA.test(x.ate) && x.de < x.ate; }) &&
    l.every(function (x, i) { return l.every(function (y, k) { return k <= i || x.dia !== y.dia || x.de >= y.ate || x.ate <= y.de; }); });
}

/** Substitui os horários abertos entre dois dias (inclusive) pelos que vêm no pedido. As marcações não mudam. */
function guardarSemana_(p, c, m) {
  if (!DIA.test(m.inicio) || !DIA.test(m.fim) || !Array.isArray(m.abertos) || m.abertos.length > 60 || !semSobrepor_(m.abertos)) return 'formato';
  if (!m.abertos.every(function (x) { return DIA.test(x.dia) && x.dia >= m.inicio && x.dia <= m.fim; })) return 'formato';
  var hoje = agora_(c).dia, l = abertos_(p).filter(function (x) { return x.dia >= hoje && (x.dia < m.inicio || x.dia > m.fim); })
    .concat(m.abertos.map(function (x) { return { dia: x.dia, de: x.de, ate: x.ate }; }));
  if (l.length > 150) return 'cheio';
  p.setProperty('v-abertos', JSON.stringify(l));
  return null;
}

/** Lugar guardado pelo dono para alguém. Fica logo aprovado. */
function reservar_(p, c, m) {
  var nome = nome_(m.nome), marc = marcacoes_(p);
  if (!nome || !DIA.test(m.dia) || !semSobrepor_([m]) || !(m.n >= 1 && m.n % 1 === 0) || m.dia < agora_(c).dia) return 'formato';
  if (marc.length >= VISITAS_MAX || livres_(c, marc, m) < m.n) return 'semlugar';
  var id = Utilities.getUuid().slice(0, 8);
  p.setProperty('v:' + id, JSON.stringify({ id: id, chave: novoTexto_().slice(0, 32), nome: nome, n: m.n, dia: m.dia, hora: m.de, ate: m.ate, estado: 'ok', reserva: true, t: Date.now() }));
  return null;
}

function guardarConfig_(p, c, n) {
  if (!n || typeof n !== 'object') return 'formato';
  ['janelas', 'lugares', 'umaDeCada', 'aprovar', 'pessoas', 'nota'].forEach(function (k) { if (n[k] !== undefined) c[k] = n[k]; });
  var certo = Array.isArray(c.janelas) && c.janelas.length > 0 && c.janelas.length <= 6 && semSobrepor_(c.janelas) &&
    c.lugares >= 1 && c.lugares <= 10 && c.lugares % 1 === 0 && typeof c.umaDeCada === 'boolean' && typeof c.aprovar === 'boolean' &&
    Array.isArray(c.pessoas) && c.pessoas.length <= 12 && c.pessoas.every(function (x) { return typeof x === 'string' && nome_(x); }) &&
    typeof c.nota === 'string' && c.nota.length <= 300;
  if (!certo) return 'formato';
  c.pessoas = c.pessoas.map(nome_);
  c.janelas = c.janelas.map(function (j) { return { de: j.de, ate: j.ate }; }).sort(function (a, b) { return a.de < b.de ? -1 : 1; });
  p.setProperty('visitas', JSON.stringify(c));
  return null;
}

// Página das visitas. Vai aqui dentro para só haver um ficheiro a colar. Sem crases nem barras invertidas no conteúdo.
var PAGINA_VISITAS = `<!doctype html>
<html lang="pt-PT">
<head>
<meta charset="utf-8">
<style>
:root{color-scheme:light dark;--bg:#e8eeeb;--card:#fff;--text:#10231f;--muted:#4d615b;--line:#cbd7d2;--accent:#11594e;--on:#fff;--soft:#d5e8e1;--danger:#a8201f;--dsoft:#fbe3e1}
@media (prefers-color-scheme:dark){:root{--bg:#0a1614;--card:#13231f;--text:#e6efec;--muted:#a1b5af;--line:#2b403a;--accent:#8ad3c0;--on:#06251f;--soft:#1c3b34;--danger:#ff9c93;--dsoft:#41201e}}
*{box-sizing:border-box}
[hidden]{display:none!important}
body{margin:0;background:var(--bg);color:var(--text);font:17px/1.45 -apple-system,BlinkMacSystemFont,system-ui,"Segoe UI",Roboto,sans-serif;overflow-wrap:break-word}
header{background:#0f443d;color:#fff;padding:22px 16px}
header h1,main{max-width:600px;margin:0 auto}
h1{font-size:28px;line-height:1.15}
h2{font-size:20px;margin:0}
p{margin:0}
main{padding:16px 16px 40px;display:flex;flex-direction:column;gap:14px}
section{background:var(--card);border-radius:20px;padding:16px;display:flex;flex-direction:column;gap:12px}
.muted{color:var(--muted);font-size:15px}
.note{background:var(--soft);border-radius:14px;padding:12px 14px;white-space:pre-line}
.err{background:var(--dsoft);color:var(--danger);border-radius:14px;padding:12px 14px}
.days{display:flex;gap:8px;overflow-x:auto;margin:0 -16px;padding:4px 16px}
.hours{display:grid;grid-template-columns:repeat(auto-fill,minmax(132px,1fr));gap:8px}
button,.btn{font:inherit;color:inherit;cursor:pointer;touch-action:manipulation;border:1px solid var(--line);background:var(--card);border-radius:14px;min-height:50px;padding:8px 12px;font-weight:600}
.days button{flex:none;min-width:84px}
button span{display:block;font-size:14px;font-weight:400;color:var(--muted)}
button[aria-pressed=true]{background:var(--accent);border-color:var(--accent);color:var(--on)}
button[aria-pressed=true] span{color:inherit}
button:disabled{opacity:.5;cursor:default}
button.main{background:var(--accent);border-color:var(--accent);color:var(--on);width:100%}
button.danger{border-color:var(--danger);color:var(--danger);width:100%}
:focus-visible{outline:3px solid var(--accent);outline-offset:2px}
label{display:flex;flex-direction:column;gap:6px;font-weight:600}
input,select{font:inherit;color:inherit;width:100%;min-height:50px;padding:10px 14px;border:1px solid var(--muted);border-radius:12px;background:var(--bg)}
.big{font-size:22px;font-weight:700}
</style>
</head>
<body>
<header><h1 id="titulo">Marcar visita</h1></header>
<main id="m"></main>
<script>
var D = /*DADOS*/null;
var M = document.getElementById('m'), codigo = D.codigo, estado = null, dia = null, hora = null, ate = '', chave = null, nome = '', n = 1;
var WD = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
var MO = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
var ERR = {
  link: 'Este link já não está ativo. Pede um novo a quem to enviou.',
  cheio: 'Esse horário acabou de ficar sem lugar. Escolhe outro.',
  ocupado: 'Há outra pessoa a marcar neste momento. Tenta outra vez.',
  formato: 'Confirma o nome e o horário escolhido.',
  rede: 'Não foi possível contactar o servidor. Vê se tens internet e tenta outra vez.'
};
function erro(c) { return ERR[c] || 'Algo correu mal. Tenta outra vez daqui a pouco.'; }
function el(t, p) {
  var e = document.createElement(t), i, k;
  for (k in p || {}) if (k.slice(0, 2) === 'on') e[k] = p[k]; else if (p[k] === true) e.setAttribute(k, ''); else if (p[k] !== false && p[k] != null) e.setAttribute(k, p[k]);
  for (i = 2; i < arguments.length; i++) if (arguments[i] != null) e.append(arguments[i]);
  return e;
}
function partes(d) { var a = d.split('-').map(Number); return { d: a[2], m: MO[a[1] - 1], w: WD[new Date(Date.UTC(a[0], a[1] - 1, a[2])).getUTCDay()] }; }
function longa(d) { var x = partes(d); return x.w + ', ' + x.d + ' de ' + x.m; }
function pessoas(k) { return k + (k === 1 ? ' pessoa' : ' pessoas'); }
function chamar(f, a, cb) {
  var feito = false, fim = function (r) { if (!feito) { feito = true; cb(r); } };
  setTimeout(function () { fim({ ok: false, error: 'rede' }); }, 45000);
  var s = google.script.run.withSuccessHandler(function (t) { var r; try { r = JSON.parse(t); } catch (x) { r = { ok: false }; } fim(r); }).withFailureHandler(function () { fim({ ok: false, error: 'rede' }); });
  s[f].apply(s, a);
}
function mostrar() { M.replaceChildren.apply(M, arguments); }
function novaChave() { return Array.from(crypto.getRandomValues(new Uint8Array(16)), function (b) { return ('0' + b.toString(16)).slice(-2); }).join(''); }

function escolher(aviso) {
  var r = estado, temLugar = function (d) { return d.horas.some(function (h) { return h[2] > 0; }); };
  document.getElementById('titulo').textContent = 'Marcar visita';
  if (!r.dias.some(temLugar)) return mostrar(el('section', null, el('p', null, 'Não há horários livres de momento. Volta a abrir este link mais tarde.')));
  var d = r.dias.filter(function (x) { return x.dia === dia; })[0];
  if (!d) { d = r.dias.filter(temLugar)[0]; dia = d.dia; hora = null; }
  var livres = 0;
  d.horas.forEach(function (h) { if (h[0] === hora) { livres = h[2]; ate = h[1]; } });
  if (!livres) hora = null;
  if (n > livres) n = 1;
  var dias = el('div', { 'class': 'days', role: 'group', 'aria-label': 'Dia' });
  r.dias.forEach(function (x) {
    var q = partes(x.dia);
    dias.append(el('button', { type: 'button', 'aria-label': longa(x.dia), 'aria-pressed': String(x.dia === dia), disabled: !temLugar(x), onclick: function () { dia = x.dia; hora = null; escolher(); } }, q.d + ' ' + q.m.slice(0, 3), el('span', null, temLugar(x) ? q.w.split('-')[0] : 'cheio')));
  });
  var horas = el('div', { 'class': 'hours', role: 'group', 'aria-label': 'Horário' });
  d.horas.forEach(function (h) {
    horas.append(el('button', { type: 'button', 'aria-pressed': String(h[0] === hora), disabled: !h[2], onclick: function () { hora = h[0]; escolher(); document.getElementById('dados').scrollIntoView({ block: 'nearest' }); } }, h[0] + ' às ' + h[1], el('span', null, !h[2] ? 'cheio' : h[2] === 1 ? '1 lugar' : h[2] + ' lugares')));
  });
  var posX = document.querySelector('.days') ? document.querySelector('.days').scrollLeft : 0;
  mostrar(
    aviso ? el('p', { 'class': 'err', role: 'alert' }, aviso) : '',
    r.nota ? el('p', { 'class': 'note' }, r.nota) : '',
    el('section', null, el('h2', null, 'Escolhe o dia'), dias, el('h2', null, longa(dia)), horas,
      el('p', { 'class': 'muted' }, 'Cada horário recebe ' + pessoas(r.lugares) + ' no máximo.' + (r.umaDeCada && r.lugares > 1 ? ' Só entra uma de cada vez, mas podem trocar a meio.' : ''))),
    hora ? formulario(r, livres) : '');
  document.querySelector('.days').scrollLeft = posX;
}
function formulario(r, livres) {
  var i = el('input', { type: 'text', maxlength: 60, autocomplete: 'name', id: 'nome', required: true });
  i.value = nome; i.oninput = function () { nome = i.value; };
  var s = el('select', { id: 'n' });
  for (var k = 1; k <= livres; k++) s.append(el('option', { value: k }, pessoas(k)));
  s.value = n; s.onchange = function () { n = Number(s.value); };
  var e = el('p', { 'class': 'err', role: 'alert', hidden: true });
  var b = el('button', { type: 'button', 'class': 'main', id: 'marcar', onclick: function () {
    if (!nome.trim()) { e.hidden = false; e.textContent = 'Escreve o teu nome.'; i.focus(); return; }
    b.disabled = true; b.textContent = 'A marcar'; e.hidden = true;
    M.querySelectorAll('button,input,select').forEach(function (x) { x.disabled = true; });
    chave = chave || novaChave();
    chamar('visitasMarcar', [codigo, { chave: chave, nome: nome, n: n, dia: dia, hora: hora }], function (x) {
      if (x.ok) return minha(x, true);
      // Sem resposta, a marcação pode ter ficado feita: a mesma chave serve para repetir sem marcar duas vezes.
      if (x.error === 'rede') return escolher(erro('rede'));
      chave = null;
      chamar('visitasVer', [codigo], function (y) { if (y.ok) { estado = y; escolher(erro(x.error)); } else falha(y.error); });
    });
  } }, r.aprovar ? 'Pedir visita' : 'Marcar visita');
  return el('section', { id: 'dados' }, el('h2', null, longa(dia) + ', das ' + hora + ' às ' + ate),
    el('label', null, 'O teu nome', i), livres > 1 ? el('label', null, 'Quantas pessoas', s) : '', e, b,
    el('p', { 'class': 'muted' }, 'O nome só é visto por quem vais visitar e é apagado uma semana depois da visita.'));
}
function minha(x, agora) {
  var T = { ok: 'Visita marcada', pedido: 'À espera de confirmação', cancelada: 'Visita cancelada', desmarcada: 'Visita desmarcada' };
  document.getElementById('titulo').textContent = T[x.estado];
  var activa = x.estado === 'ok' || x.estado === 'pedido', k = x.link ? x.link.split('?m=')[1] : D.minha || chave, armado = false;
  var e = el('p', { 'class': 'err', role: 'alert', hidden: true });
  var link = el('input', { type: 'text', readonly: true, 'aria-label': 'Link da tua marcação' });
  link.value = x.link; link.onfocus = function () { link.select(); };
  var copiar = el('button', { type: 'button', id: 'copiar', onclick: function () {
    link.focus(); link.select(); link.setSelectionRange(0, 9999);
    var ok = false; try { ok = document.execCommand('copy'); } catch (z) { ok = false; }
    copiar.textContent = ok ? 'Copiado' : 'Mantém o dedo no link para o copiar';
  } }, 'Copiar link');
  var b = el('button', { type: 'button', 'class': 'danger', id: 'desmarcar', onclick: function () {
    if (!armado) { armado = true; b.textContent = 'Tocar outra vez para desmarcar'; return; }
    b.disabled = true; b.textContent = 'A desmarcar';
    chamar('visitasDesmarcar', [k], function (y) {
      if (y.ok) return minha(y);
      e.hidden = false; e.textContent = erro(y.error); b.disabled = false; armado = false; b.textContent = 'Desmarcar';
    });
  } }, 'Desmarcar');
  mostrar(
    el('section', null, el('p', { 'class': 'big' }, longa(x.dia) + ', das ' + x.hora + ' às ' + x.ate), el('p', null, x.nome + ', ' + pessoas(x.n)),
      x.estado === 'pedido' ? el('p', { 'class': 'note' }, 'O pedido foi enviado, mas ainda não está confirmado. Abre o link desta marcação para veres a resposta.') : '',
      x.estado === 'cancelada' ? el('p', null, 'Esta visita foi cancelada por quem ias visitar.') : ''),
    activa && x.link ? el('section', null, el('h2', null, 'Guarda este link'), el('p', null, 'Serve para veres se a visita se mantém ou para a desmarcares. Confirma-o antes de saíres de casa: esta página não envia avisos.'), link, copiar) : '',
    activa ? el('section', null, e, b) : '');
  if (agora) scrollTo(0, 0);
}
function falha(c) { mostrar(el('section', null, el('p', null, erro(c)))); }
if (!D.r.ok) falha(D.r.error);
else if (D.minha) minha(D.r);
else { estado = D.r; escolher(); }
</script>
</body>
</html>`;
