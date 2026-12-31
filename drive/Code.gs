/**
 * MyHealthAdventure: recebe backups já cifrados no telemóvel e guarda-os numa pasta do teu Google Drive.
 *
 * - Só acrescenta ficheiros. Não lista, não devolve conteúdos, não substitui e não apaga.
 * - Permissão pedida (drive.file): só alcança os ficheiros que este próprio script criou.
 * - Lembretes: à hora marcada, pede à Apple que mostre uma notificação vazia no telemóvel. O texto é escolhido lá.
 *   Para exames e consultas marcados, recebe só o dia e a hora do aviso, nunca de que se trata.
 *   Para isso pede mais duas permissões: ligar a serviços externos (só usa *.push.apple.com) e correr a horas certas.
 * - Visitas: serve uma página onde cada pessoa convidada, com um link só dela, marca visitas. Só mostra os horários
 *   livres e as visitas dessa pessoa, nunca as dos outros nem os backups. O QR code de entrada
 *   só aparece a quem tem uma visita confirmada, e só até ao dia dela. O mood do dia só chega aqui e só aparece se o
 *   dono ligar essa opção na app.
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
  if (m.datas !== undefined && !(Array.isArray(m.datas) && m.datas.length <= 60 && m.datas.every(function (t) { return t > 0 && t % 1 === 0; }))) certo = false;
  if (!certo) return { ok: false, error: 'formato' };
  if (p.getProperty('caiu') === m.endpoint) return { ok: false, error: 'expirou' };
  if (!temGatilho_()) return { ok: false, error: 'gatilho' };
  var antes = JSON.parse(p.getProperty('lembretes') || 'null'), novo = {
    endpoint: m.endpoint, chave: m.chave, fuso: m.fuso, horas: m.horas, datas: m.datas || [], slot: m.slot, n: m.sigs.length,
    desde: antes && antes.horas.join() === m.horas.join() ? antes.desde : Date.now() }; // horas novas não avisam para trás
  var props = { lembretes: JSON.stringify(novo) };
  for (var i = 0; i * TROCO < m.sigs.length; i++) props['s:' + i] = m.sigs.slice(i * TROCO, (i + 1) * TROCO).join('');
  p.setProperties(props);
  return { ok: true, datas: true }; // a app fica a saber que este script já aceita avisos com data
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
  if (!c) return;
  var agora = Date.now(), hm = Utilities.formatDate(new Date(agora), c.fuso, 'HH:mm').split(':'), min = hm[0] * 60 + Number(hm[1]);
  var feitos = JSON.parse(p.getProperty('avisados') || '{}'), devidos = {};
  c.horas.forEach(function (h) {
    var a = h.split(':'), atraso = (min - a[0] * 60 - a[1] + 1440) % 1440, quando = agora - atraso * 60000;
    if (atraso > ATRASO || quando < c.desde - 60000) return;
    var dia = Utilities.formatDate(new Date(quando), c.fuso, 'yyyy-MM-dd');
    if (feitos[h] !== dia) devidos[h] = dia;
  });
  // Avisos com data, em instantes. 'datado' é o último já enviado.
  var datado = Number(p.getProperty('datado')) || 0;
  var datas = (c.datas || []).filter(function (t) { return t <= agora && agora - t <= ATRASO * 60000 && t > datado; });
  if (!Object.keys(devidos).length && !datas.length) return;
  var r = enviar_(p, c, agora);
  p.setProperty('ultimo', JSON.stringify({ t: agora, ok: r.ok, erro: r.erro, detalhe: r.detalhe, horas: Object.keys(devidos) }));
  if (!r.ok) return; // tenta outra vez daqui a 5 minutos, até ATRASO
  var fica = {};
  c.horas.forEach(function (h) { var d = devidos[h] || feitos[h]; if (d) fica[h] = d; });
  p.setProperty('avisados', JSON.stringify(fica));
  if (datas.length) p.setProperty('datado', String(Math.max.apply(null, datas)));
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
// Cada horário (janela) é um só bloco e aceita uma só marcação pelos links: quem marca traz logo as pessoas que vierem consigo.
// Só o dono pode juntar outra reserva ao mesmo horário, enquanto houver lugares.
// Um horário marcado como especial num dia ('v-especiais'), se ainda tiver lugar, continua a aparecer às outras pessoas, sempre dependente de o dono aprovar.
// Só se podem marcar os horários que o dono abriu ('v-abertos'). Reservar um lugar pela app não precisa de o horário estar aberto.
// Cada marcação fica numa propriedade 'v:<id>'. Os dados de quem visita apagam-se VISITAS_DIAS dias depois da visita.
// Cada pessoa convidada fica em 'p:<id>', com o código do link dela. Fica até o dono anular o link.
// Funções sem _ no fim (visitas...) são as únicas que a página usa. Nenhuma devolve nomes de outras pessoas.
var VISITAS_DIAS = 7, VISITAS_MAX = 200;
// O QR code de entrada é o mesmo para todas as visitas: uma imagem pequena, guardada aos bocados em 'q:<bocado>' (cada propriedade leva 9 KB).
var QR = /^data:image\/(png|jpeg);base64,[A-Za-z0-9+\/]+={0,2}$/, QR_MAX = 27000, BOCADO = 9000;
var DIA = /^\d{4}-\d{2}-\d{2}$/, CHAVE = /^[0-9a-f]{32}$/, ID = /^[0-9a-f]{8}$/, PESSOAS_MAX = 60, LINGUA = /^(pt|en)$/;
var VISITAS = { janelas: [{ de: '11:00', ate: '14:30' }, { de: '16:00', ate: '19:30' }], lugares: 2, umaDeCada: true, aprovar: true,
  nota: '', regras: '', notaEn: '', regrasEn: '', url: '', fuso: 'Europe/Lisbon', mood: false };

function doGet(e) {
  var q = (e && e.parameter) || {}, dados;
  try {
    dados = { codigo: String(q.v || ''), r: JSON.parse(visitasVer(String(q.v || ''))) };
  } catch (err) { console.error(err && err.message); dados = { r: { ok: false, error: 'interno' } }; }
  var json = JSON.stringify(dados).replace(/</g, '\\u003c').replace(/\u2028|\u2029/g, ' ');
  return HtmlService.createHtmlOutput(PAGINA_VISITAS.split('/*DADOS*/null').join(json))
    .setTitle('Marcar visita / Book a visit').addMetaTag('viewport', 'width=device-width, initial-scale=1');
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
function lista_(p, prefixo) {
  var t = p.getProperties();
  return Object.keys(t).filter(function (k) { return k.indexOf(prefixo) === 0; }).map(function (k) { return JSON.parse(t[k]); });
}
function marcacoes_(p) { return lista_(p, 'v:'); }
function convidados_(p) { return lista_(p, 'p:').sort(function (a, b) { return a.nome.localeCompare(b.nome); }); }
/** A pessoa a quem pertence o link, ou null. */
function quem_(p, codigo) {
  if (!/^[0-9a-f]{24}$/.test(codigo)) return null;
  return convidados_(p).filter(function (x) { return igual_(x.codigo, codigo); })[0] || null;
}
function mesmoNome_(a, b) { return a.toLowerCase() === b.toLowerCase(); }
function ativa_(m) { return m.estado === 'ok' || m.estado === 'pedido'; }

function abertos_(p) { return JSON.parse(p.getProperty('v-abertos') || '[]'); }
/** Horários abertos, com as pessoas que ainda se podem marcar (0 se já houver marcação) e se depende de validação, por já lá haver
 * outra visita num horário especial: [{dia, horas: [[de, ate, livres, depende], ...]}]. O de hoje conta até acabar. */
function horarios_(p, c, marc, eu, agora) {
  var out = [], especiais = especiais_(p);
  abertos_(p).filter(function (x) { return x.dia > agora.dia || (x.dia === agora.dia && minutos_(x.ate) > agora.min); })
    .sort(function (a, b) { return a.dia + a.de < b.dia + b.de ? -1 : 1; }).forEach(function (x) {
      if (!out.length || out[out.length - 1].dia !== x.dia) out.push({ dia: x.dia, horas: [] });
      out[out.length - 1].horas.push([x.de, x.ate].concat(vagas_(c, marc.filter(function (m) { return ocupa_(m, x); }), eu, especiais.some(function (y) { return mesmoHorario_(x, y); }))));
    });
  return out;
}
function mesmoHorario_(a, b) { return a.dia === b.dia && a.de === b.de && a.ate === b.ate; }
/** Horários especiais: [{dia, de, ate}]. */
function especiais_(p) { return JSON.parse(p.getProperty('v-especiais') || '[]'); }
/** [livres, depende] para esta pessoa, com as marcações que o horário já tem. */
function vagas_(c, la, eu, especial) {
  if (!la.length) return [c.lugares, false];
  if (!especial || la.some(function (m) { return m.convite === eu.id; })) return [0, false];
  return [Math.max(0, la.reduce(function (n, m) { return n - m.n; }, c.lugares)), true];
}
function ocupa_(m, x) { return ativa_(m) && m.dia === x.dia && m.hora < x.ate && m.ate > x.de; }
/** Lugares que sobram para o dono reservar. */
function livres_(c, marc, x) {
  var n = c.lugares;
  marc.forEach(function (m) { if (ocupa_(m, x)) n -= m.n; });
  return Math.max(0, n);
}

/** Horários sem marcação e as visitas de quem abriu o seu link. Os horários já marcados não saem daqui. */
function visitasVer(codigo) {
  var p = PropertiesService.getScriptProperties(), eu = quem_(p, codigo);
  if (!eu) return JSON.stringify({ ok: false, error: 'link' });
  var c = config_(p), marc = marcacoes_(p), agora = agora_(c);
  var dias = horarios_(p, c, marc, eu, agora).map(function (d) { return { dia: d.dia, horas: d.horas.filter(function (h) { return h[2] > 0; }) }; }).filter(function (d) { return d.horas.length; });
  var minhas = marc.filter(function (m) { return m.convite === eu.id && m.estado !== 'desmarcada' && (m.dia > agora.dia || (m.dia === agora.dia && minutos_(m.ate) > agora.min)); })
    .sort(function (a, b) { return a.dia + a.hora < b.dia + b.hora ? -1 : 1; }).map(function (m) { return publica_(m, p); });
  return JSON.stringify({ ok: true, eu: eu.nome, dias: dias, minhas: minhas, lugares: c.lugares, umaDeCada: c.umaDeCada, aprovar: c.aprovar, nota: c.nota, regras: c.regras, notaEn: c.notaEn, regrasEn: c.regrasEn, lingua: eu.lingua || '', mood: moodDeHoje_(p, c, agora.dia) });
}

/** Mood do dia: só existe com a opção ligada, e só o último que a app enviou: {dia, nivel}. */
function mood_(p) { return JSON.parse(p.getProperty('v-mood') || 'null'); }
function moodDeHoje_(p, c, hoje) { var x = c.mood === true ? mood_(p) : null; return x && x.dia === hoje ? x.nivel : 0; }
/** nivel: 1 a 5, ou null para retirar. Com a opção desligada não guarda nada. */
function guardarMood_(p, c, m) {
  if (!DIA.test(m.dia) || !(m.nivel === null || (m.nivel >= 1 && m.nivel <= 5 && m.nivel % 1 === 0))) return 'formato';
  if (c.mood !== true || m.nivel === null) p.deleteProperty('v-mood');
  else p.setProperty('v-mood', JSON.stringify({ dia: m.dia, nivel: m.nivel }));
  return null;
}

/** O que a pessoa pode ver da sua própria marcação. O QR code de entrada só sai daqui com a visita confirmada e ainda por acontecer. */
function publica_(m, p) {
  return { ok: true, id: m.id, nome: m.nome, pessoas: m.pessoas || [], n: m.n, dia: m.dia, hora: m.hora, ate: m.ate, estado: m.estado,
    sugestao: (m.estado === 'ok' && m.sugestao) || null, motivo: (m.estado === 'cancelada' && m.motivo) || '', qr: m.estado === 'ok' && m.dia >= agora_(config_(p)).dia ? lerQr_(p) : '' };
}

function lerQr_(p) {
  var t = '';
  for (var k = 0, b; (b = p.getProperty('q:' + k)); k++) t += b;
  return QR.test(t) ? t : '';
}
/** Troca o QR code de entrada. Vazio: retira-o. */
function guardarQr_(p, t) {
  if (t !== '' && (typeof t !== 'string' || t.length > QR_MAX || !QR.test(t))) return 'formato';
  p.getKeys().forEach(function (k) { if (k.indexOf('q:') === 0) p.deleteProperty(k); });
  var novas = {};
  for (var k = 0; k * BOCADO < t.length; k++) novas['q:' + k] = t.slice(k * BOCADO, (k + 1) * BOCADO);
  if (t) p.setProperties(novas);
  return null;
}

/** 'Ana', 'Ana e Rui', 'Ana, Rui e Eva'. */
function juntar_(l) {
  var t = l.map(function (x) { return x.nome; });
  return t.length < 2 ? t.join('') : t.slice(0, -1).join(', ') + ' e ' + t[t.length - 1];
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

/** pedido: {chave, pessoas: [{nome, chegada}], dia, hora, lingua}. Um nome por pessoa; a chegada prevista pode faltar. A chave é criada na página: repetir o mesmo pedido não marca duas vezes. */
function visitasMarcar(codigo, pedido) {
  var p = PropertiesService.getScriptProperties(), nova = false, eu = quem_(p, codigo);
  if (!eu) return JSON.stringify({ ok: false, error: 'link' });
  var q = pedido || {}, lista = Array.isArray(q.pessoas) && q.pessoas.length <= 10 ? q.pessoas.map(function (x) { return { nome: nome_(x && x.nome), chegada: (x && x.chegada) || '' }; }) : [];
  var certo = lista.length > 0 && lista.every(function (x) { return x.nome && (x.chegada === '' || HORA.test(x.chegada)); });
  if (!certo || !CHAVE.test(q.chave) || !DIA.test(q.dia) || !HORA.test(q.hora)) return JSON.stringify({ ok: false, error: 'formato' });
  var r = comTranca_(function () {
    var c = config_(p), antes = marcacoes_(p).filter(function (m) { return m.convite === eu.id && m.chave === q.chave; })[0];
    if (antes) return publica_(antes, p);
    limparVisitas_(p, c);
    var marc = marcacoes_(p);
    if (marc.length >= VISITAS_MAX) return { ok: false, error: 'cheio' };
    var livre = 0, ate = '', depende = false;
    horarios_(p, c, marc, eu, agora_(c)).forEach(function (d) { if (d.dia === q.dia) d.horas.forEach(function (h) { if (h[0] === q.hora) { ate = h[1]; livre = h[2]; depende = h[3]; } }); });
    if (livre < lista.length) return { ok: false, error: 'cheio' };
    if (lista.some(function (x) { return x.chegada && (x.chegada < q.hora || x.chegada >= ate); })) return { ok: false, error: 'formato' };
    var m = { id: Utilities.getUuid().slice(0, 8), chave: q.chave, convite: eu.id, nome: juntar_(lista), pessoas: lista, n: lista.length, dia: q.dia, hora: q.hora, ate: ate, estado: c.aprovar || depende ? 'pedido' : 'ok', t: Date.now() };
    p.setProperty('v:' + m.id, JSON.stringify(m));
    if (LINGUA.test(q.lingua) && q.lingua !== eu.lingua) { eu.lingua = q.lingua; p.setProperty('p:' + eu.id, JSON.stringify(eu)); } // para a app lhe escrever na língua que usou
    guardarAviso_(p, m.estado === 'pedido' ? 'pedido' : 'nova', m);
    nova = true;
    return publica_(m, p);
  });
  if (nova) avisar_(p);
  return JSON.stringify(r);
}

function visitasDesmarcar(codigo, id) {
  var p = PropertiesService.getScriptProperties(), mudou = false, eu = quem_(p, codigo);
  if (!eu) return JSON.stringify({ ok: false, error: 'link' });
  var r = comTranca_(function () {
    var m = JSON.parse((ID.test(id) && p.getProperty('v:' + id)) || 'null');
    if (!m || m.convite !== eu.id) return { ok: false, error: 'formato' };
    if (ativa_(m)) {
      m.estado = 'desmarcada';
      p.setProperty('v:' + m.id, JSON.stringify(m));
      guardarAviso_(p, 'desmarcada', m);
      mudou = true;
    }
    return publica_(m, p);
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
  if (m.acao === 'visitas-qr-ver') return { ok: true, imagem: lerQr_(p) };
  return comTranca_(function () {
    var c = config_(p), erro = null;
    if (URL_APP.test(m.url) && FUSO.test(m.fuso) && (m.url !== c.url || m.fuso !== c.fuso)) { c.url = m.url; c.fuso = m.fuso; p.setProperty('visitas', JSON.stringify(c)); }
    nomesAntigos_(p);
    if (m.acao === 'visitas-config') erro = guardarConfig_(p, c, m.config);
    else if (m.acao === 'visitas-semana') erro = guardarSemana_(p, c, m);
    else if (m.acao === 'visitas-especial') erro = guardarEspecial_(p, c, m);
    else if (m.acao === 'visitas-mood') erro = guardarMood_(p, c, m);
    else if (m.acao === 'visitas-horas') erro = mudarHoras_(p, c, m);
    else if (m.acao === 'visitas-reservar') erro = reservar_(p, c, m);
    else if (m.acao === 'visitas-pessoa') erro = pessoa_(p, m);
    else if (m.acao === 'visitas-qr') erro = guardarQr_(p, m.imagem);
    else if (m.acao === 'visitas-mudar') {
      var v = JSON.parse((ID.test(m.id) && p.getProperty('v:' + m.id)) || 'null');
      if (!v) erro = 'desapareceu';
      else if (m.estado !== 'ok' && m.estado !== 'cancelada') erro = 'formato';
      else if (!ativa_(v)) erro = 'mudou'; // a pessoa desmarcou entretanto
      else if (m.sugestao && !(m.estado === 'ok' && sugestaoCerta_(v, m.sugestao))) erro = 'formato';
      else {
        v.estado = m.estado;
        if (m.sugestao) v.sugestao = { de: m.sugestao.de, ate: m.sugestao.ate }; else if (m.sugestao === null) delete v.sugestao; // sem o campo, fica como estava
        p.setProperty('v:' + v.id, JSON.stringify(v));
      }
    } else if (m.acao === 'visitas-eliminar') { // sai da lista do dono; o link da pessoa continua a dizer que foi cancelada
      var x = JSON.parse((ID.test(m.id) && p.getProperty('v:' + m.id)) || 'null');
      if (!x) erro = 'desapareceu';
      else if (m.motivo !== undefined && !(typeof m.motivo === 'string' && m.motivo.length <= 300)) erro = 'formato';
      else { if (ativa_(x)) { x.estado = 'cancelada'; if (m.motivo) x.motivo = m.motivo; } x.oculta = true; p.setProperty('v:' + x.id, JSON.stringify(x)); }
    } else if (m.acao !== 'visitas') erro = 'formato';
    if (erro) return { ok: false, error: erro };
    limparVisitas_(p, c);
    return { ok: true, config: config_(p), convidados: convidados_(p).map(function (x) { return { id: x.id, nome: x.nome, codigo: x.codigo, lingua: x.lingua || '' }; }), abertos: abertos_(p), horas: horasDoDia_(p), especiais: especiais_(p), mood: mood_(p), push: !!p.getProperty('lembretes'), qr: !!p.getProperty('q:0'), motivos: true,
      marcacoes: marcacoes_(p).filter(function (x) { return !x.oculta; }).map(function (x) { return { id: x.id, nome: x.nome, pessoas: x.pessoas || [], n: x.n, dia: x.dia, hora: x.hora, ate: x.ate, estado: x.estado, reserva: !!x.reserva, convite: x.convite || '', sugestao: x.sugestao || null }; }) };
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

/** Horas a que o dono sugere que a pessoa venha, dentro do horário marcado: {de, ate}. O fim pode faltar (''). */
function sugestaoCerta_(v, s) {
  return !!s && HORA.test(s.de) && s.de >= v.hora && s.de < v.ate && (s.ate === '' || (HORA.test(s.ate) && s.ate > s.de && s.ate <= v.ate));
}
/** Marca ou desmarca um horário de um dia como especial. As marcações não mudam. */
function guardarEspecial_(p, c, m) {
  var hoje = agora_(c).dia;
  if (!DIA.test(m.dia) || m.dia < hoje || !semSobrepor_([m]) || typeof m.especial !== 'boolean') return 'formato';
  var l = especiais_(p).filter(function (x) { return x.dia >= hoje && !mesmoHorario_(x, m); });
  if (m.especial) l.push({ dia: m.dia, de: m.de, ate: m.ate });
  if (l.length > 100) return 'cheio';
  p.setProperty('v-especiais', JSON.stringify(l));
  return null;
}

/** Horários habituais com outras horas num só dia: [{dia, base: {de, ate}, de, ate}]. */
function horasDoDia_(p) { return JSON.parse(p.getProperty('v-horas') || '[]'); }
/** Muda o início e o fim de um horário só num dia. As marcações desse horário passam para as horas novas. */
function mudarHoras_(p, c, m) {
  var n = m.novo, hoje = agora_(c).dia;
  if (!DIA.test(m.dia) || m.dia < hoje || !semSobrepor_([m]) || !n || !semSobrepor_([n])) return 'formato';
  var este = function (x) { return mesmoHorario_(x, m); }, mudar = function (x) { return este(x) ? { dia: x.dia, de: n.de, ate: n.ate } : x; };
  var choca = function (de, ate) { return de < n.ate && ate > n.de; };
  var abertos = abertos_(p), marc = marcacoes_(p).filter(function (x) { return ativa_(x) && x.dia === m.dia; });
  var minhas = marc.filter(function (x) { return x.hora === m.de && x.ate === m.ate; });
  if (abertos.some(function (x) { return x.dia === m.dia && !este(x) && choca(x.de, x.ate); })) return 'sobreposto';
  // Uma marcação que já ocupava parte deste horário pode continuar a fazê-lo; as dos outros horários não podem passar a sobrepor-se.
  if (marc.some(function (x) { return minhas.indexOf(x) < 0 && choca(x.hora, x.ate) && !(x.hora < m.ate && x.ate > m.de); })) return 'sobreposto';
  var l = horasDoDia_(p).filter(function (x) { return x.dia >= hoje; }), antes = l.filter(este)[0], base = antes ? antes.base : { de: m.de, ate: m.ate };
  l = l.filter(function (x) { return !este(x); });
  var habitual = c.janelas.some(function (j) { return j.de === base.de && j.ate === base.ate; });
  if (habitual && (base.de !== n.de || base.ate !== n.ate)) l.push({ dia: m.dia, base: base, de: n.de, ate: n.ate });
  if (l.length > 60) return 'cheio';
  var novas = { 'v-horas': JSON.stringify(l), 'v-abertos': JSON.stringify(abertos.map(mudar)), 'v-especiais': JSON.stringify(especiais_(p).map(mudar)) };
  minhas.forEach(function (x) {
    x.hora = n.de; x.ate = n.ate;
    (x.pessoas || []).forEach(function (q) { if (q.chegada && (q.chegada < n.de || q.chegada >= n.ate)) q.chegada = ''; });
    if (x.sugestao && !sugestaoCerta_(x, x.sugestao)) delete x.sugestao;
    novas['v:' + x.id] = JSON.stringify(x);
  });
  p.setProperties(novas); // tudo de uma vez, para o horário e as marcações nunca ficarem com horas diferentes
  return null;
}

/** op: 'criar' {nome}, 'renovar' {id} (o link anterior deixa de servir), 'lingua' {id, lingua}, 'anular' {id}. As marcações da pessoa ficam. */
function pessoa_(p, m) {
  if (m.op === 'criar') {
    var nome = nome_(m.nome), l = convidados_(p);
    if (!nome) return 'formato';
    if (l.some(function (x) { return mesmoNome_(x.nome, nome); })) return 'repetido';
    if (l.length >= PESSOAS_MAX) return 'muitos';
    var id = Utilities.getUuid().slice(0, 8);
    p.setProperty('p:' + id, JSON.stringify({ id: id, nome: nome, codigo: novoTexto_().slice(0, 24) }));
    // Reservas feitas antes de a pessoa ter link passam a aparecer no link dela.
    marcacoes_(p).forEach(function (x) { if (x.reserva && !x.convite && mesmoNome_(x.nome, nome)) { x.convite = id; p.setProperty('v:' + x.id, JSON.stringify(x)); } });
    return null;
  }
  var eu = JSON.parse((ID.test(m.id) && p.getProperty('p:' + m.id)) || 'null');
  if (!eu) return 'sempessoa';
  if (m.op === 'anular') p.deleteProperty('p:' + eu.id);
  else if (m.op === 'renovar') { eu.codigo = novoTexto_().slice(0, 24); p.setProperty('p:' + eu.id, JSON.stringify(eu)); }
  else if (m.op === 'lingua' && LINGUA.test(m.lingua)) { eu.lingua = m.lingua; p.setProperty('p:' + eu.id, JSON.stringify(eu)); }
  else return 'formato';
  return null;
}
/** Uma versão anterior guardava só nomes para reservas e um link geral: os nomes passam a pessoas, o link geral deixa de existir. */
function nomesAntigos_(p) {
  var c = JSON.parse(p.getProperty('visitas') || '{}');
  if (p.getProperty('v-codigo')) p.deleteProperty('v-codigo');
  if (!c.pessoas) return;
  c.pessoas.forEach(function (n) { pessoa_(p, { op: 'criar', nome: n }); });
  delete c.pessoas;
  p.setProperty('visitas', JSON.stringify(c));
}

/** Lugar guardado pelo dono para alguém. Fica logo aprovado e aparece no link dessa pessoa, se tiver um. */
function reservar_(p, c, m) {
  var nome = nome_(m.nome), marc = marcacoes_(p);
  if (!nome || !DIA.test(m.dia) || !semSobrepor_([m]) || !(m.n >= 1 && m.n % 1 === 0) || m.dia < agora_(c).dia) return 'formato';
  if (marc.length >= VISITAS_MAX || livres_(c, marc, m) < m.n) return 'semlugar';
  var id = Utilities.getUuid().slice(0, 8), eu = convidados_(p).filter(function (x) { return mesmoNome_(x.nome, nome); })[0];
  p.setProperty('v:' + id, JSON.stringify({ id: id, convite: eu ? eu.id : '', nome: nome, n: m.n, dia: m.dia, hora: m.de, ate: m.ate, estado: 'ok', reserva: true, t: Date.now() }));
  return null;
}

function guardarConfig_(p, c, n) {
  if (!n || typeof n !== 'object') return 'formato';
  ['janelas', 'lugares', 'umaDeCada', 'aprovar', 'nota', 'regras', 'notaEn', 'regrasEn', 'mood'].forEach(function (k) { if (n[k] !== undefined) c[k] = n[k]; });
  var certo = Array.isArray(c.janelas) && c.janelas.length > 0 && c.janelas.length <= 6 && semSobrepor_(c.janelas) &&
    c.lugares >= 1 && c.lugares <= 10 && c.lugares % 1 === 0 && typeof c.umaDeCada === 'boolean' && typeof c.aprovar === 'boolean' && typeof c.mood === 'boolean' &&
    [c.nota, c.notaEn].every(function (x) { return typeof x === 'string' && x.length <= 300; }) && [c.regras, c.regrasEn].every(function (x) { return typeof x === 'string' && x.length <= 1500; });
  if (!certo) return 'formato';
  c.janelas = c.janelas.map(function (j) { return { de: j.de, ate: j.ate }; }).sort(function (a, b) { return a.de < b.de ? -1 : 1; });
  p.setProperty('visitas', JSON.stringify(c));
  if (!c.mood) p.deleteProperty('v-mood');
  return null;
}

// Página das visitas. Vai aqui dentro para só haver um ficheiro a colar. Sem crases nem barras invertidas no conteúdo.
var PAGINA_VISITAS = `<!doctype html>
<html lang="pt-PT">
<head>
<meta charset="utf-8">
<style>
:root{color-scheme:light dark;--bg:#e8eeeb;--card:#fff;--text:#10231f;--muted:#4d615b;--line:#cbd7d2;--accent:#11594e;--on:#fff;--soft:#d5e8e1;--danger:#a8201f;--dsoft:#fbe3e1;--pine:#0f443d;--pine2:#1b5a50;--onpine:#bfdcd3;--gorse:#f7c52d}
@media (prefers-color-scheme:dark){:root{--bg:#0a1614;--card:#13231f;--text:#e6efec;--muted:#a1b5af;--line:#2b403a;--accent:#8ad3c0;--on:#06251f;--soft:#1c3b34;--danger:#ff9c93;--dsoft:#41201e;--pine:#0f3a34;--pine2:#184b43}}
*{box-sizing:border-box}
[hidden]{display:none!important}
body{margin:0;background:var(--bg);color:var(--text);font:17px/1.45 ui-rounded,-apple-system,BlinkMacSystemFont,system-ui,"Segoe UI",Roboto,sans-serif;overflow-wrap:break-word;-webkit-text-size-adjust:100%;-webkit-tap-highlight-color:transparent}
h1,h2,h3,p{margin:0}
header{position:relative;overflow:hidden;background:var(--pine);color:#fff;padding:14px 20px 84px}
header>div{position:relative;max-width:560px;margin:0 auto}
header h1{font-size:34px;line-height:1.1;font-weight:750;letter-spacing:-.02em;text-wrap:balance}
#lingua{display:block;margin:0 0 6px auto;min-height:44px;padding:6px 16px;border:1px solid var(--onpine);border-radius:22px;background:none;color:#fff;font-size:16px}
#lingua:focus-visible{outline-color:#fff}
header p{margin-top:8px;color:var(--onpine);font-size:18px}
header svg{position:absolute;left:0;bottom:-1px;width:100%;height:96px;display:block}
h2{font-size:21px;line-height:1.25;font-weight:700}
main{position:relative;max-width:592px;margin:0 auto;padding:0 16px 44px;display:flex;flex-direction:column;gap:14px}
section{background:var(--card);border-radius:24px;padding:20px 18px;display:flex;flex-direction:column;gap:14px}
.muted{color:var(--muted);font-size:15px}
.note{background:var(--soft);border-radius:18px;padding:14px 16px;white-space:pre-line}
.err{background:var(--dsoft);color:var(--danger);border-radius:14px;padding:12px 14px}
button{font:inherit;color:inherit;cursor:pointer;touch-action:manipulation;border:2px solid var(--line);background:var(--card);border-radius:16px;min-height:54px;padding:10px 14px;font-weight:650}
button:active:not(:disabled){transform:scale(.98)}
.days{display:grid;grid-template-columns:repeat(4,1fr);gap:8px}
.days button{padding:9px 2px 10px;line-height:1.15;text-align:center}
.days span{display:block;font-size:14px;font-weight:500;color:var(--muted)}
.days b{display:block;font-size:25px;font-weight:750;font-variant-numeric:tabular-nums;margin:2px 0}
.slots{display:flex;flex-direction:column;gap:10px}
.slot{display:flex;align-items:center;gap:14px;width:100%;min-height:78px;text-align:left;border-radius:20px}
.slot .ic{flex:none;width:46px;height:46px;border-radius:14px;background:var(--soft);color:var(--accent);display:grid;place-items:center}
.slot .ic svg{width:27px;height:27px}
.slot .g{flex:1;min-width:0}
.slot .g b{display:block;font-size:19px;font-variant-numeric:tabular-nums}
.slot .g span{display:block;font-size:15px;font-weight:500;color:var(--muted)}
.slot .p{flex:none;text-align:right;font-size:14px;font-weight:600;color:var(--muted)}
.slot .p div{display:flex;justify-content:flex-end;gap:2px;color:var(--accent)}
.slot .p svg{width:21px;height:21px}
button[aria-pressed=true]{background:var(--accent);border-color:var(--accent);color:var(--on)}
button[aria-pressed=true] span,.slot[aria-pressed=true] .g span,button[aria-pressed=true] .p,button[aria-pressed=true] .p div{color:inherit}
.slot[aria-pressed=true] .ic{background:var(--gorse);color:#10231f}
button:disabled{cursor:default;opacity:.5}
.two{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px}
button.main{background:var(--accent);border-color:var(--accent);color:var(--on);width:100%;min-height:58px;font-size:18px}
button.danger{border-color:transparent;background:none;color:var(--danger);width:100%}
:focus-visible{outline:3px solid var(--accent);outline-offset:2px}
fieldset{border:0;margin:0;padding:0;min-width:0;display:flex;flex-direction:column;gap:12px}
fieldset+fieldset{border-top:1px solid var(--line);padding-top:16px}
legend{padding:0;margin-bottom:10px;font-weight:700;font-size:18px}
fieldset+fieldset legend{float:left;width:100%;margin-bottom:0}
label{display:flex;flex-direction:column;gap:6px;font-weight:650}
label small{font-size:15px;font-weight:500;color:var(--muted)}
input,select{font:inherit;font-weight:500;color:inherit;width:100%;min-height:54px;padding:10px 14px;border:1px solid var(--muted);border-radius:14px;background:var(--bg);-webkit-appearance:none;appearance:none}
input[aria-invalid=true]{border:2px solid var(--danger)}
select{padding-right:42px;background-repeat:no-repeat;background-position:right 14px center;background-size:20px;background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%237a8f88' stroke-width='2.500' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9.500 6 6 6-6'/%3E%3C/svg%3E")}
.badge{width:64px;height:64px;border-radius:50%;display:grid;place-items:center;background:var(--soft);color:var(--accent)}
.badge.ok{background:var(--gorse);color:#10231f}
.badge.no{background:var(--dsoft);color:var(--danger)}
.badge svg{width:34px;height:34px}
.big{font-size:25px;line-height:1.2;font-weight:750;text-wrap:balance}
.who{list-style:none;margin:0;padding:0}
.who li{display:flex;justify-content:space-between;gap:12px;padding:11px 0;border-top:1px solid var(--line)}
.who b{min-width:0}
.who span{flex:none;color:var(--muted)}
.slot .g .dep{font-weight:650;color:var(--accent)}
.slot[aria-pressed=true] .g .dep{color:inherit}
#sugestao b{font-size:20px}
#mood{flex-direction:row;align-items:center;padding:14px 18px}
#mood b,#mood .muted{display:block}
#mood b{font-size:21px;line-height:1.25}
.cara{flex:none;width:52px;height:52px;padding:4px;border-radius:50%;background:var(--gorse);color:#10231f}
.cara svg{display:block;width:44px;height:44px}
.regras{white-space:pre-line}
.qr{display:block;width:100%;max-width:340px;margin:0 auto;background:#fff;border-radius:16px;padding:14px}
@media (max-width:340px){.slot .p{display:none}}
</style>
</head>
<body>
<header><div><button type="button" id="lingua" hidden></button><h1 id="titulo">Marcar visita</h1><p id="sub"></p></div>
<svg viewBox="0 0 400 96" preserveAspectRatio="none" aria-hidden="true"><path d="M0 52C60 22 110 26 170 48S300 78 400 30V96H0z" fill="var(--pine2)"/><path d="M0 88C70 70 130 72 200 82S330 94 400 74V96H0z" fill="var(--bg)"/></svg>
</header>
<main id="m"></main>
<script>
var D = /*DADOS*/null;
var M = document.getElementById('m'), codigo = D.codigo, estado = null, dia = null, hora = null, ate = '', chave = null, quem = [{ nome: (D.r && D.r.eu) || '', chegada: '' }];
var LG = 'pt', tela = null;
/** Texto na língua escolhida. */
function L(pt, en) { return LG === 'en' ? en : pt; }
var NOMES = {
  pt: { w: ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'],
    m: ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'] },
  en: { w: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
    m: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'] }
};
var ERR = {
  link: ['Este link já não está ativo. Pede um novo a quem to enviou.', 'This link is no longer active. Ask the person who sent it to you for a new one.'],
  cheio: ['Esse horário acabou de ser marcado por outra pessoa. Escolhe outro.', 'Someone else has just booked that time. Please choose another one.'],
  ocupado: ['Há outra pessoa a marcar neste momento. Tenta outra vez.', 'Someone else is booking right now. Please try again.'],
  formato: ['Confirma os nomes, o horário e a hora de chegada.', 'Check the names, the time slot and the arrival time.'],
  rede: ['Não foi possível contactar o servidor. Vê se tens internet e tenta outra vez.', 'Could not reach the server. Check your internet connection and try again.']
};
function svg(d) { return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + '</svg>'; }
var IC = {
  manha: svg('<circle cx="12" cy="12" r="4.200"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.600 5.600 7 7M17 17l1.400 1.400M18.400 5.600 17 7M7 17l-1.400 1.400"/>'),
  tarde: svg('<path d="M7.500 16a4.500 4.500 0 0 1 9 0M3 16h18M6 20h12M12 5v3M4.800 9.300l1.700 1.500M19.200 9.300l-1.700 1.500"/>'),
  noite: svg('<path d="M19.500 14.500A8 8 0 0 1 9.500 4.500a8 8 0 1 0 10 10z"/>'),
  pessoa: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="12" cy="7.500" r="4"/><path d="M4 21a8 8 0 0 1 16 0z"/></svg>',
  certo: svg('<path d="m5.500 12.500 4.300 4.300 8.700-9.300"/>'),
  espera: svg('<circle cx="12" cy="12" r="8.500"/><path d="M12 7.500V12l3 2"/>'),
  nao: svg('<path d="M7 7l10 10M17 7 7 17"/>')
};
var CARAS = [
  '<path d="M8 17.200a4.600 4.600 0 0 1 8 0"/><path d="M7 8.300l2.400-.9M17 8.300l-2.400-.9"/><path d="M7.700 13.200c-.8 1-.8 1.900 0 1.900s.8-.9 0-1.900z" fill="currentColor" stroke-width=".6"/>',
  '<path d="M8.500 16.500a4.800 4.800 0 0 1 7 0"/>',
  '<path d="M8.500 15.500h7"/>',
  '<path d="M8 14.300a5 5 0 0 0 8 0"/>',
  '<path d="M7.200 13.500h9.600a4.800 4.800 0 0 1-9.600 0z" fill="currentColor"/>'
], MOODS = [['Triste', 'Sad'], ['Em baixo', 'Low'], ['Assim-assim', 'So-so'], ['Bem', 'Good'], ['Alegre', 'Happy']];
/** A cara que o dono marcou hoje, se quis mostrá-la. */
function moodHoje(n) {
  if (!CARAS[n - 1]) return '';
  var c = el('span', { 'class': 'cara' });
  c.innerHTML = svg('<circle cx="12" cy="12" r="9.800"/><path d="M8.800 10.200v.6M15.200 10.200v.6" stroke-width="2.200"/>' + CARAS[n - 1]);
  return el('section', { id: 'mood' }, c, el('div', null, el('span', { 'class': 'muted' }, L('Como estou hoje', 'How I am today')), el('b', null, L.apply(null, MOODS[n - 1]))));
}
function erro(c) { return L.apply(null, ERR[c] || ['Algo correu mal. Tenta outra vez daqui a pouco.', 'Something went wrong. Please try again in a little while.']); }
function el(t, p) {
  var e = document.createElement(t), i, k;
  for (k in p || {}) if (k.slice(0, 2) === 'on') e[k] = p[k]; else if (p[k] === true) e.setAttribute(k, ''); else if (p[k] !== false && p[k] != null) e.setAttribute(k, p[k]);
  for (i = 2; i < arguments.length; i++) if (arguments[i] != null) e.append(arguments[i]);
  return e;
}
/** Só para os desenhos fixos de IC, nunca para texto que venha de alguém. */
function ic(classe, nome) { var e = el('span', { 'class': classe }); e.innerHTML = IC[nome]; return e; }
function partes(d) { var a = d.split('-').map(Number); return { d: a[2], m: NOMES[LG].m[a[1] - 1], w: NOMES[LG].w[new Date(Date.UTC(a[0], a[1] - 1, a[2])).getUTCDay()] }; }
function longa(d) { var x = partes(d); return x.w + ', ' + x.d + L(' de ', ' ') + x.m; }
function das(a, b) { return L('Das ', 'From ') + a + L(' às ', ' to ') + b; }
function maiuscula(t) { return t.charAt(0).toUpperCase() + t.slice(1); }
function pessoas(k) { return k + (k === 1 ? L(' pessoa', ' person') : L(' pessoas', ' people')); }
function parte(h) { return h < '12' ? 'manha' : h < '19' ? 'tarde' : 'noite'; }
var PARTE = { manha: ['Manhã', 'Morning'], tarde: ['Tarde', 'Afternoon'], noite: ['Noite', 'Evening'] };
/** Texto escrito por quem recebe as visitas. Sem versão inglesa, fica em português, com a língua certa para os leitores de ecrã. */
function escrito(classe, chave) {
  var en = estado[chave + 'En'], pt = estado[chave], ingles = en && (LG === 'en' || !pt), texto = ingles ? en : pt;
  return texto ? el('div', { 'class': classe, lang: ingles ? 'en' : 'pt-PT' }, texto) : null;
}
var trocar = document.getElementById('lingua');
function lingua(l) {
  LG = l; document.documentElement.lang = L('pt-PT', 'en');
  trocar.textContent = L('English', 'Português'); trocar.lang = L('en', 'pt-PT'); trocar.hidden = false;
}
trocar.onclick = function () {
  lingua(L('en', 'pt'));
  try { localStorage.setItem('lingua', LG); } catch (x) { /* fica só nesta visita à página */ }
  tela();
};
function inicial() {
  var l = null;
  try { l = localStorage.getItem('lingua'); } catch (x) { /* sem memória */ }
  if (l !== 'pt' && l !== 'en') l = D.r.lingua || (/^pt/i.test(navigator.language || 'pt') ? 'pt' : 'en');
  return l;
}
function titulo(a, b) { document.getElementById('titulo').textContent = a; document.getElementById('sub').textContent = b || ''; }
function chamar(f, a, cb) {
  var feito = false, fim = function (r) { if (!feito) { feito = true; trocar.disabled = false; cb(r); } };
  trocar.disabled = true;
  setTimeout(function () { fim({ ok: false, error: 'rede' }); }, 45000);
  var s = google.script.run.withSuccessHandler(function (t) { var r; try { r = JSON.parse(t); } catch (x) { r = { ok: false }; } fim(r); }).withFailureHandler(function () { fim({ ok: false, error: 'rede' }); });
  s[f].apply(s, a);
}
function mostrar() { M.replaceChildren.apply(M, arguments); }
function novaChave() { return Array.from(crypto.getRandomValues(new Uint8Array(16)), function (b) { return ('0' + b.toString(16)).slice(-2); }).join(''); }

/** Horas sugeridas: 'das 16:00 às 17:00', ou só 'às 16:00'. */
function sugeridas(s) { return s.ate ? L('das ', 'from ') + s.de + L(' às ', ' to ') + s.ate : L('às ', 'at ') + s.de; }
function minhasVisitas(l) {
  if (!l || !l.length) return '';
  var E = { ok: L('Marcada', 'Confirmed'), pedido: L('À espera de confirmação', 'Waiting for confirmation'), cancelada: L('Cancelada', 'Cancelled') }, I = { ok: 'certo', pedido: 'espera', cancelada: 'nao' };
  return el.apply(null, ['section', { id: 'minhas' }, el('h2', null, l.length === 1 ? L('A tua visita', 'Your visit') : L('As tuas visitas', 'Your visits'))].concat(l.map(function (x) {
    return el('button', { type: 'button', 'class': 'slot', onclick: function () { minha(x, true); } }, ic('ic', I[x.estado]),
      el('div', { 'class': 'g' }, el('b', null, maiuscula(longa(x.dia))), el('span', null, das(x.hora, x.ate)), x.sugestao ? el('span', null, L('Vem ', 'Come ') + sugeridas(x.sugestao)) : null, el('span', null, E[x.estado])));
  })));
}
function regras() { var r = escrito('regras', 'regras'); return r ? el('section', { id: 'regras' }, el('h2', null, L('Regras de entrada', 'Entry rules')), r) : ''; }
function entrada(x) {
  return x.qr ? el('section', { id: 'entrada' }, el('h2', null, L('QR code para entrar', 'QR code to get in')), el('img', { 'class': 'qr', src: x.qr, alt: L('QR code para entrar', 'QR code to get in') }),
    el('p', { 'class': 'muted' }, L('Mostra-o à entrada. Faz já uma captura de ecrã, para o teres se ficares sem rede. Não o partilhes.', 'Show it at the entrance. Take a screenshot now, so you have it even without a connection. Please do not share it.'))) : '';
}
function voltar() {
  mostrar(el('section', { role: 'status' }, el('p', null, L('A abrir os horários', 'Loading the available times'))));
  chamar('visitasVer', [codigo], function (y) { if (y.ok) { estado = y; hora = null; chave = null; escolher(); scrollTo(0, 0); } else falha(y.error); });
}

/** aviso: código de ERR, se algo falhou. */
function escolher(aviso) {
  tela = function () { escolher(aviso); };
  var r = estado, tuas = minhasVisitas(r.minhas), ola = L('Olá, ', 'Hello, ') + r.eu;
  if (!r.dias.length) { titulo(ola); return mostrar(moodHoje(r.mood), tuas, el('section', null, el('h2', null, L('Não há horários livres', 'No times available')), el('p', null, L('Volta a abrir este link mais tarde.', 'Please open this link again later.')))); }
  titulo(ola, L('Escolhe quando queres vir.', 'Choose when you would like to come.'));
  var d = r.dias.filter(function (x) { return x.dia === dia; })[0];
  if (!d) { d = r.dias[0]; dia = d.dia; hora = null; }
  var livres = 0, depende = false;
  d.horas.forEach(function (h) { if (h[0] === hora) { livres = h[2]; ate = h[1]; depende = h[3]; } });
  if (!livres) hora = null; else if (quem.length > livres) quem = quem.slice(0, livres);
  var dias = el('div', { 'class': 'days', role: 'group', 'aria-label': L('Dia', 'Day') });
  r.dias.forEach(function (x) {
    var q = partes(x.dia);
    dias.append(el('button', { type: 'button', 'aria-label': longa(x.dia), 'aria-pressed': String(x.dia === dia), onclick: function () { dia = x.dia; hora = null; escolher(); } },
      el('span', null, q.w.slice(0, 3)), el('b', null, String(q.d)), el('span', null, q.m.slice(0, 3))));
  });
  var horas = el('div', { 'class': 'slots', role: 'group', 'aria-label': L('Horário', 'Time slot') });
  d.horas.forEach(function (h) {
    var figuras = el('div', null), k = parte(h[0]);
    if (h[2] <= 4) for (var i = 0; i < h[2]; i++) figuras.append(ic('', 'pessoa'));
    horas.append(el('button', { type: 'button', 'class': 'slot', 'aria-pressed': String(h[0] === hora), onclick: function () {
      hora = h[0]; quem.forEach(function (x) { x.chegada = ''; }); escolher();
      document.getElementById('dados').scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' });
    } }, ic('ic', k), el('div', { 'class': 'g' }, el('b', null, h[0] + L(' às ', ' to ') + h[1]), el('span', null, L.apply(null, PARTE[k])), h[3] ? el('span', { 'class': 'dep' }, L('Depende de validação', 'Subject to approval')) : null),
      el('div', { 'class': 'p' }, figuras, h[2] === 1 ? pessoas(1) : L('até ', 'up to ') + h[2])));
  });
  mostrar(
    aviso ? el('p', { 'class': 'err', role: 'alert' }, erro(aviso)) : '',
    moodHoje(r.mood),
    escrito('note', 'nota') || '',
    tuas,
    el('section', null, el('h2', null, L('Dia', 'Day')), dias),
    el('section', null, el('h2', null, maiuscula(longa(dia))), horas,
      el('p', { 'class': 'muted' }, (r.lugares > 1 ? L('Cada horário é para uma só marcação, até ' + pessoas(r.lugares) + '. Se vierem juntos, marquem numa só.', 'Each time slot is for one booking only, up to ' + pessoas(r.lugares) + '. If you are coming together, make a single booking.') : L('Cada horário é para uma só pessoa.', 'Each time slot is for one person only.')) + (d.horas.some(function (h) { return h[3]; }) ? L(' Os que dependem de validação já têm outra visita.', ' Those subject to approval already have another visit.') : '') + (r.umaDeCada && r.lugares > 1 ? L(' Só entra uma de cada vez, mas podem trocar a meio.', ' Only one can be in the room at a time, but you can swap halfway.') : ''))),
    hora ? formulario(r, livres, depende) : '');
}
/** De 15 em 15 minutos, dentro do horário escolhido. */
function chegadas() {
  var m = function (h) { return h.slice(0, 2) * 60 + Number(h.slice(3, 5)); }, l = [];
  for (var a = m(hora); a < m(ate); a += 15) l.push(('0' + Math.floor(a / 60)).slice(-2) + ':' + ('0' + a % 60).slice(-2));
  return l;
}
function pessoa(x, i, total) {
  var nome = el('input', { type: 'text', maxlength: 60, autocomplete: i ? 'off' : 'name', id: 'nome' + i });
  nome.value = x.nome; nome.oninput = function () { x.nome = nome.value; nome.removeAttribute('aria-invalid'); };
  var c = el('select', { id: 'chegada' + i }, el('option', { value: '' }, L('Ainda não sei', 'Not sure yet')));
  chegadas().forEach(function (h) { c.append(el('option', { value: h }, h)); });
  c.value = x.chegada; c.onchange = function () { x.chegada = c.value; };
  return el('fieldset', null, total > 1 ? el('legend', null, i ? L((i + 1) + '.ª pessoa', 'Person ' + (i + 1)) : L('Tu', 'You')) : null,
    el('label', null, i ? L('Nome', 'Name') : L('O teu nome', 'Your name'), nome),
    el('label', null, el('span', null, L('Hora de chegada ', 'Arrival time '), el('small', null, L('(opcional)', '(optional)'))), c));
}
function formulario(r, livres, depende) {
  var campos = el('div', { style: 'display:contents' }), escolha = el('div', { 'class': 'two', role: 'group', 'aria-label': L('Quantas pessoas', 'How many people') });
  var desenhar = function () {
    escolha.replaceChildren(); campos.replaceChildren();
    for (var k = 1; k <= livres; k++) (function (k) {
      escolha.append(el('button', { type: 'button', 'aria-pressed': String(quem.length === k), onclick: function () {
        while (quem.length < k) quem.push({ nome: '', chegada: '' });
        quem.length = k; desenhar(); escolha.children[k - 1].focus();
      } }, pessoas(k)));
    })(k);
    quem.forEach(function (x, i) { campos.append(pessoa(x, i, quem.length)); });
  };
  desenhar();
  var e = el('p', { 'class': 'err', role: 'alert', hidden: true });
  campos.addEventListener('input', function () { e.hidden = true; });
  var b = el('button', { type: 'button', 'class': 'main', id: 'marcar', onclick: function () {
    var falta = quem.findIndex(function (x) { return !x.nome.trim(); });
    if (falta >= 0) {
      var c = document.getElementById('nome' + falta);
      e.hidden = false; e.textContent = quem.length > 1 ? L('Escreve o nome de cada pessoa.', 'Enter the name of each person.') : L('Escreve o teu nome.', 'Enter your name.'); c.setAttribute('aria-invalid', 'true'); c.focus(); return;
    }
    b.textContent = L('A enviar', 'Sending'); e.hidden = true;
    M.querySelectorAll('button,input,select').forEach(function (x) { x.disabled = true; });
    chave = chave || novaChave();
    chamar('visitasMarcar', [codigo, { chave: chave, pessoas: quem, dia: dia, hora: hora, lingua: LG }], function (x) {
      if (x.ok) return minha(x, true);
      // Sem resposta, a marcação pode ter ficado feita: a mesma chave serve para repetir sem marcar duas vezes.
      if (x.error === 'rede') { escolher('rede'); return scrollTo(0, 0); }
      chave = null;
      chamar('visitasVer', [codigo], function (y) { if (y.ok) { estado = y; escolher(x.error || 'interno'); scrollTo(0, 0); } else falha(y.error); });
    });
  } }, r.aprovar || depende ? L('Pedir visita', 'Request visit') : L('Marcar visita', 'Book visit'));
  return el('section', { id: 'dados' }, el('h2', null, L('Quem vem?', 'Who is coming?')),
    depende ? el('p', { 'class': 'note' }, L('Já há outra visita neste horário. O teu pedido depende de validação, e podes receber uma hora certa para vires.', 'There is already another visit in this time slot. Your request is subject to approval, and you may be given a specific time to come.')) : '', livres > 1 ? escolha : '', campos,
    escrito('regras', 'regras') ? el('div', { 'class': 'note' }, el('b', null, L('Regras de entrada', 'Entry rules')), escrito('regras', 'regras')) : '', e, b,
    el('p', { 'class': 'muted' }, L('Os nomes desta marcação só são vistos por quem vais visitar e são apagados uma semana depois da visita.', 'Only the person you are visiting sees the names in this booking. They are deleted one week after the visit.')));
}
function minha(x, agora) {
  tela = function () { minha(x); };
  var T = {
    ok: [L('Visita marcada', 'Visit confirmed'), L('Está tudo certo. Até lá!', 'You are all set. See you then!'), 'ok', 'certo'],
    pedido: [L('Pedido enviado', 'Request sent'), L('Falta a confirmação de quem vais visitar.', 'The person you are visiting still has to confirm it.'), '', 'espera'],
    cancelada: [L('Visita cancelada', 'Visit cancelled'), L('Quem ias visitar cancelou esta visita.', 'The person you were going to visit cancelled it.'), 'no', 'nao'],
    desmarcada: [L('Visita desmarcada', 'Booking cancelled'), L('O horário ficou livre para outra pessoa.', 'That time is now free for someone else.'), 'no', 'nao']
  }[x.estado];
  titulo(T[0], T[1]);
  var ativa = x.estado === 'ok' || x.estado === 'pedido', armado = false;
  var e = el('p', { 'class': 'err', role: 'alert', hidden: true });
  var b = el('button', { type: 'button', 'class': 'danger', id: 'desmarcar', onclick: function () {
    if (!armado) { armado = true; b.textContent = L('Tocar outra vez para desmarcar', 'Tap again to cancel'); return; }
    b.disabled = true; b.textContent = L('A desmarcar', 'Cancelling');
    chamar('visitasDesmarcar', [codigo, x.id], function (y) {
      if (y.ok) return minha(y, true);
      e.hidden = false; e.textContent = erro(y.error); b.disabled = false; armado = false; b.textContent = L('Desmarcar visita', 'Cancel visit');
    });
  } }, L('Desmarcar visita', 'Cancel visit'));
  var lista = el('ul', { 'class': 'who' });
  (x.pessoas.length ? x.pessoas : [{ nome: x.nome + (x.n > 1 ? ' (' + pessoas(x.n) + ')' : ''), chegada: '' }]).forEach(function (q) { lista.append(el('li', null, el('b', null, q.nome), q.chegada ? el('span', null, L('chega às ', 'arrives at ') + q.chegada) : '')); });
  mostrar(
    el('section', null, ic('badge ' + T[2], T[3]), el('div', null, el('p', { 'class': 'big' }, maiuscula(longa(x.dia))), el('p', null, das(x.hora, x.ate))),
      x.sugestao ? el('div', { 'class': 'note', id: 'sugestao' }, el('b', null, L('Vem ', 'Please come ') + sugeridas(x.sugestao)), el('div', null, L('É a hora sugerida por quem vais visitar.', 'This is the time suggested by the person you are visiting.'))) : '',
      x.motivo ? el('div', { 'class': 'note', id: 'motivo' }, el('b', null, L('Motivo', 'Reason')), el('div', { style: 'white-space:pre-line' }, x.motivo)) : '', lista),
    entrada(x), ativa ? regras() : '',
    ativa ? el('p', { 'class': 'note' }, 
      L((x.estado === 'pedido' ? 'Para veres a resposta, abre' : 'Para confirmares que a visita se mantém, abre') + ' outra vez o link que recebeste. Fá-lo antes de saíres de casa, porque esta página não envia avisos. O link é só teu: não o partilhes.',
        (x.estado === 'pedido' ? 'To see the answer, open' : 'To check that the visit is still on, open') + ' the link you received again. Do it before you leave home, because this page does not send notifications. The link is yours only: please do not share it.')) : '',
    el('button', { type: 'button', id: 'voltar', onclick: voltar }, L('Ver as minhas visitas e os horários livres', 'See my visits and available times')),
    ativa ? el('div', null, e, b) : '');
  if (agora) scrollTo(0, 0);
}
function falha(c) { tela = function () { falha(c); }; titulo(L('Marcar visita', 'Book a visit')); mostrar(el('section', null, el('p', null, erro(c)))); }
lingua(inicial());
if (!D.r.ok) falha(D.r.error);
else { estado = D.r; escolher(); }
</script>
</body>
</html>`;
