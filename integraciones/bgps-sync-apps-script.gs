/**
 * Sincroniza las planillas de BlackGPS con Carclass Core (core_v98).
 *
 * Dónde se instala: en la planilla «Control Facturacion BlackGPS Global»
 *   Extensiones → Apps Script → pegar este archivo → Guardar → elegir la función «instalar» → Ejecutar → Autorizar.
 *
 * Qué hace «instalar»:
 *   1. Genera una clave al azar y la guarda en las propiedades del script (nadie la ve, no va al repo).
 *   2. Registra en Core solo el hash de esa clave (Core debe tener abierta la ventana de registro).
 *   3. Crea un activador que sincroniza cada 10 minutos y hace la primera carga.
 * Además agrega el menú «Core → Sincronizar ahora» en la planilla.
 *
 * Lee los valores tal como se ven (getDisplayValues) de todas las hojas de la planilla de control
 * y de «STOCK FELIPE MONTECINOS» (compartida con fmontecinos@carclass.cl).
 */
const CORE_URL = 'https://tvjpwwwnpchecolcsnxp.supabase.co';
const CORE_KEY = 'sb_publishable_-yYDQIhqaqqmI3VGe2Y7Ng_6a7VP_zr'; // clave publicable (la seguridad vive en la base)
const ARCHIVOS = {
  control: '10RZOjN8JcKU5nbLjUqh2cHxvTnLQoFZzpwhlBcOP0No',
  stock_felipe: '1-8teXeJxr4KW_qTPlFj-lTbIlfNwCVIUEbKNtcNpWCY',
};

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Core').addItem('Sincronizar ahora', 'sincronizar').addToUi();
}

function rpc_(fn, body) {
  const r = UrlFetchApp.fetch(CORE_URL + '/rest/v1/rpc/' + fn, {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { apikey: CORE_KEY, Authorization: 'Bearer ' + CORE_KEY },
    payload: JSON.stringify(body),
  });
  if (r.getResponseCode() >= 300) throw new Error(fn + ': ' + r.getContentText());
  return JSON.parse(r.getContentText() || 'null');
}

function instalar() {
  const props = PropertiesService.getScriptProperties();
  const clave = Utilities.getUuid() + Utilities.getUuid();
  const hash = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, clave, Utilities.Charset.UTF_8)
    .map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join('');
  rpc_('bgps_registrar', { p_hash: hash });
  props.setProperty('CORE_CLAVE', clave);
  ScriptApp.getProjectTriggers().filter(function (t) { return t.getHandlerFunction() === 'sincronizar'; })
    .forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('sincronizar').timeBased().everyMinutes(10).create();
  sincronizar();
}

function sincronizar() {
  const clave = PropertiesService.getScriptProperties().getProperty('CORE_CLAVE');
  if (!clave) throw new Error('Falta ejecutar «instalar» una vez.');
  const res = [];
  Object.keys(ARCHIVOS).forEach(function (archivo) {
    let ss;
    try { ss = SpreadsheetApp.openById(ARCHIVOS[archivo]); } catch (e) { res.push(archivo + ': sin acceso'); return; }
    const hojas = {};
    ss.getSheets().forEach(function (sh) {
      const rng = sh.getDataRange();
      // recorta filas finales vacías para no mandar las 1.000 filas de la grilla
      const v = rng.getDisplayValues();
      let n = v.length;
      while (n > 0 && v[n - 1].every(function (c) { return String(c).trim() === ''; })) n--;
      hojas[sh.getName()] = v.slice(0, n);
    });
    const r = rpc_('bgps_sync', { p_secreto: clave, p_archivo: archivo, p_hojas: hojas });
    res.push(archivo + ': ' + (r && r.filas) + ' filas');
  });
  console.log(res.join(' · '));
  return res;
}
