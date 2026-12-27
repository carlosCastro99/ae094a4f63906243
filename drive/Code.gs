/**
 * MyHealthAdventure: recebe backups já cifrados no telemóvel e guarda-os numa pasta do teu Google Drive.
 *
 * - Só acrescenta ficheiros. Não lista, não devolve conteúdos, não substitui e não apaga.
 * - Permissão pedida (drive.file): só alcança os ficheiros que este próprio script criou.
 * - Lembretes: à hora marcada, pede à Apple que mostre uma notificação vazia no telemóvel. O texto é escolhido lá.
 *   Para isso pede mais duas permissões: ligar a serviços externos (só usa *.push.apple.com) e correr a horas certas.
 * - Não há segredos neste ficheiro. O segredo é criado por setup() e fica nas propriedades do script.
 *
 * Correr setup() uma vez no editor e copiar o segredo que aparece no registo de execução.
 */
var PASTA = 'MyHealthAdventure backups';
var MAX_BYTES = 16 * 1024 * 1024;
var NOME = /^diario-\d{4}-\d{2}-\d{2}-\d{6}-(auto|teste)-[0-9a-f]{8}\.diario$/;
var MAX_REGISTOS = 400;

function setup() {
  // Se faltar alguma autorização (o Google deixa recusar uma a uma), para aqui e volta a pedi-la.
  ScriptApp.requireAllScopes(ScriptApp.AuthMode.FULL);
  var p = PropertiesService.getScriptProperties();
  if (!p.getProperty('pasta')) {
    var f = Drive.Files.create({ name: PASTA, mimeType: 'application/vnd.google-apps.folder' }, null, { fields: 'id' });
    p.setProperty('pasta', f.id);
  }
  if (!p.getProperty('segredo')) p.setProperty('segredo', novoTexto_());
  // Refazer sempre o agendamento: um que tenha sido criado antes de todas as autorizações pode falhar em silêncio.
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'enviarLembretes') ScriptApp.deleteTrigger(t); });
  p.deleteProperty('verificou');
  ScriptApp.newTrigger('enviarLembretes').timeBased().everyMinutes(5).create();
  console.log('Segredo para colar na app: ' + p.getProperty('segredo'));
}

/** Se o segredo tiver sido visto por alguém: correr isto e colar o novo na app. */
function mudarSegredo() {
  PropertiesService.getScriptProperties().setProperty('segredo', novoTexto_());
  setup();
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
    try { return lembretes_(m, p); }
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
