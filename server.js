const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const os = require('node:os');

const dir = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(__dirname, '.local');
fs.mkdirSync(dir, { recursive: true });
const tokenFile = path.join(dir, 'token');
const configuredToken = process.env.HEALTH_WRITE_TOKEN?.trim();
if (configuredToken && !/^[a-fA-F0-9]{48}$/.test(configuredToken)) {
  throw new Error('HEALTH_WRITE_TOKEN должен содержать 48 шестнадцатеричных символов');
}
if (!configuredToken && !fs.existsSync(tokenFile)) fs.writeFileSync(tokenFile, crypto.randomBytes(24).toString('hex'), { mode: 0o600 });
const token = configuredToken ? configuredToken.toLowerCase() : fs.readFileSync(tokenFile, 'utf8').trim();
const dataFile = path.join(dir, 'days.json');
const publicDir = path.join(__dirname, 'public');
let pairCode = String(crypto.randomInt(100000, 1000000));
const pairCodeExpiresAt = Date.now() + 15 * 60 * 1000;
const pairAttempts = new Map();
const assets = { '/': ['index.html','text/html; charset=utf-8'], '/app.js': ['app.js','text/javascript; charset=utf-8'], '/style.css': ['style.css','text/css; charset=utf-8'], '/favicon.svg': ['favicon.svg','image/svg+xml'] };
function readDays() { return fs.existsSync(dataFile) ? JSON.parse(fs.readFileSync(dataFile, 'utf8')) : {}; }
function validDay(d) {
  return d && typeof d.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d.date) &&
    !Number.isNaN(Date.parse(d.date)) && new Date(d.date).toISOString().slice(0,10) === d.date &&
    Number.isInteger(d.steps) && d.steps >= 0 && d.steps <= 200000 &&
    Number.isFinite(d.calories) && d.calories >= 0 && d.calories <= 20000 &&
    Array.isArray(d.heart) && d.heart.length <= 20000 &&
    d.heart.every(h => h && typeof h.time === 'string' && !Number.isNaN(Date.parse(h.time)) && Number.isFinite(h.bpm) && h.bpm >= 20 && h.bpm <= 250) &&
    (d.heartSamples === undefined || (Array.isArray(d.heartSamples) && d.heartSamples.length <= 100000 &&
      d.heartSamples.every(h => h && typeof h.time === 'string' && !Number.isNaN(Date.parse(h.time)) && Number.isFinite(h.bpm) && h.bpm >= 20 && h.bpm <= 250))) &&
    (d.oxygenSamples === undefined || (Array.isArray(d.oxygenSamples) && d.oxygenSamples.length <= 100000 &&
      d.oxygenSamples.every(o => o && typeof o.time === 'string' && !Number.isNaN(Date.parse(o.time)) && Number.isFinite(o.percent) && o.percent >= 0 && o.percent <= 100))) &&
    (d.oxygenStatus === undefined || ['permission_required','available','empty'].includes(d.oxygenStatus));
}
const server = http.createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const send = (status, obj) => { res.writeHead(status, {'Content-Type':'application/json; charset=utf-8'}); res.end(JSON.stringify(obj)); };
  const url = new URL(req.url, 'http://localhost');
  if (req.method === 'GET' && url.pathname === '/api/public/days') {
    try {
      return send(200, Object.values(readDays()).sort((a,b) => a.date.localeCompare(b.date)));
    } catch { return send(500, {error:'Не удалось прочитать данные'}); }
  }
  if (req.method === 'POST' && url.pathname === '/api/pair') {
    const ip = req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const attempt = pairAttempts.get(ip);
    if (attempt && now - attempt.startedAt < 10 * 60 * 1000 && attempt.count >= 5)
      return send(429, {error:'Слишком много попыток. Перезапусти сервер и попробуй новый PIN.'});
    let body = '';
    try {
      for await (const chunk of req) {
        body += chunk;
        if (Buffer.byteLength(body) > 1024) return send(413, {error:'Request too large'});
      }
      const submitted = JSON.parse(body).code;
      if (Date.now() > pairCodeExpiresAt) return send(410, {error:'PIN истёк. Перезапусти сервер, чтобы получить новый.'});
      const actual = Buffer.from(typeof submitted === 'string' ? submitted : '');
      const expectedCode = Buffer.from(pairCode);
      if (actual.length !== expectedCode.length || !crypto.timingSafeEqual(actual, expectedCode)) {
        const current = attempt && now - attempt.startedAt < 10 * 60 * 1000
          ? attempt : {startedAt:now,count:0};
        current.count++;
        pairAttempts.set(ip,current);
        return send(403, {error:'PIN не подошёл'});
      }
      pairAttempts.delete(ip);
      return send(200, {token});
    } catch { return send(400, {error:'Не удалось обработать запрос'}); }
  }
  if (req.method === 'GET' && url.pathname === '/bridge.apk') {
    const apk = path.join(__dirname, 'dist', 'health-studio-bridge.apk');
    if (!fs.existsSync(apk)) return send(404, {error:'APK ещё не собран'});
    res.writeHead(200, {
      'Content-Type':'application/vnd.android.package-archive',
      'Content-Disposition':'attachment; filename="health-studio-bridge.apk"'
    });
    return fs.createReadStream(apk).pipe(res);
  }
  if (req.method === 'GET' && assets[url.pathname]) {
    const [file, type] = assets[url.pathname];
    res.writeHead(200, {'Content-Type':type, 'Content-Security-Policy':"default-src 'self'; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'"});
    return fs.createReadStream(path.join(publicDir, file)).pipe(res);
  }
  if (req.method === 'POST' && url.pathname === '/api/read') {
    let body = '';
    try {
      for await (const chunk of req) {
        body += chunk;
        if (Buffer.byteLength(body) > 1024) return send(413, {error:'Request too large'});
      }
      const supplied = Buffer.from(typeof JSON.parse(body).token === 'string' ? JSON.parse(body).token : '');
      const expected = Buffer.from(token);
      if (supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected))
        return send(403, {error:'Неверный код доступа'});
      return send(200, Object.values(readDays()).sort((a,b) => a.date.localeCompare(b.date)));
    } catch { return send(400, {error:'Не удалось обработать запрос'}); }
  }
  if (!url.pathname.startsWith('/api/')) return send(404, {error:'Not found'});
  const supplied = Buffer.from(req.headers.authorization || '');
  const expected = Buffer.from('Bearer ' + token);
  if (supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected)) return send(403, {error:'Неверный код доступа'});
  try {
    if (req.method === 'GET' && url.pathname === '/api/days') return send(200, Object.values(readDays()).sort((a,b) => a.date.localeCompare(b.date)));
    if (req.method === 'POST' && url.pathname === '/api/days') {
      let body = '';
      for await (const chunk of req) {
        body += chunk;
        if (Buffer.byteLength(body) > 32000000) return send(413, {error:'Слишком большой файл'});
      }
      const days = JSON.parse(body);
      if (!Array.isArray(days) || !days.length || days.length > 90 || !days.every(validDay)) return send(400, {error:'Неверный формат данных'});
      const saved = readDays();
      const syncedAt = new Date().toISOString();
      for (const d of days) saved[d.date] = { date:d.date, steps:d.steps, calories:d.calories,
        heart:d.heart.map(h => ({time:h.time,bpm:h.bpm})),
        ...(d.oxygenStatus ? {oxygenStatus:d.oxygenStatus} : {}),
        ...(d.oxygenSamples !== undefined ? {oxygenSamples:d.oxygenSamples.map(o => ({time:o.time,percent:o.percent}))} :
          saved[d.date]?.oxygenSamples ? {oxygenSamples:saved[d.date].oxygenSamples} : {}),
        ...(d.heartSamples !== undefined ? {heartSamples:d.heartSamples.map(h => ({time:h.time,bpm:h.bpm}))} :
          saved[d.date]?.heartSamples ? {heartSamples:saved[d.date].heartSamples} : {}), syncedAt };
      fs.writeFileSync(dataFile + '.tmp', JSON.stringify(saved));
      fs.renameSync(dataFile + '.tmp', dataFile);
      return send(200, {ok:true, days:days.length});
    }
    return send(404, {error:'Not found'});
  } catch { return send(400, {error:'Не удалось обработать данные'}); }
});
if (require.main === module) {
  const port = Number(process.env.PORT || 3000);
  server.listen(port, '0.0.0.0', () => {
    console.log('Дашборд: http://localhost:' + port);
    for (const list of Object.values(os.networkInterfaces())) for (const item of list || []) {
      if (item.family === 'IPv4' && !item.internal) console.log('В сети: http://' + item.address + ':' + port);
    }
    console.log('Код доступа: ' + token);
    console.log('PIN для нового подключения (15 минут): ' + pairCode);
    console.log('Используйте только в доверенной локальной сети. HTTP не шифруется.');
  });
}
module.exports = { validDay, server };
