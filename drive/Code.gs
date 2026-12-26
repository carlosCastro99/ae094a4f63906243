/**
 * MyHealthAdventure: recebe backups já cifrados no telemóvel e guarda-os numa pasta do teu Google Drive.
 *
 * - Só acrescenta ficheiros. Não lista, não devolve conteúdos, não substitui e não apaga.
 * - Permissão pedida (drive.file): só alcança os ficheiros que este próprio script criou.
 * - Não há segredos neste ficheiro. O segredo é criado por setup() e fica nas propriedades do script.
 *
 * Correr setup() uma vez no editor e copiar o segredo que aparece no registo de execução.
 */
var PASTA = 'MyHealthAdventure backups';
var MAX_BYTES = 16 * 1024 * 1024;
var NOME = /^diario-\d{4}-\d{2}-\d{2}-\d{6}-(auto|teste)-[0-9a-f]{8}\.diario$/;
var MAX_REGISTOS = 400;

function setup() {
  var p = PropertiesService.getScriptProperties();
  if (!p.getProperty('pasta')) {
    var f = Drive.Files.create({ name: PASTA, mimeType: 'application/vnd.google-apps.folder' }, null, { fields: 'id' });
    p.setProperty('pasta', f.id);
  }
  if (!p.getProperty('segredo')) p.setProperty('segredo', novoTexto_());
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
