'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { Auth, sanitize, httpError } = require('./auth');
const { appendAudit, readAudit } = require('./audit');
const { applyChanges, filterStateForUser, canAccessDoc, isAdmin, isManager, isSales } = require('./merge');
const { commit } = require('./ledger');
const { renderPdf, stopPdf } = require('./pdf');

// 演示部署（PaaS）开关：TRADEPILOT_DEMO=1 时自动放宽单端口、对外监听、远程初始化与禁用 PDF。
const demo = process.env.TRADEPILOT_DEMO === '1';
const port = Number(process.env.TRADEPILOT_PORT || process.env.PORT || 8771);
const host = String(process.env.TRADEPILOT_HOST || (demo ? '0.0.0.0' : '127.0.0.1'));
const singlePort = process.env.TRADEPILOT_SINGLE_PORT === '1' || demo;
const allowRemoteSetup = process.env.TRADEPILOT_ALLOW_REMOTE_SETUP === '1' || demo;
const disablePdf = process.env.TRADEPILOT_DISABLE_PDF === '1' || demo;
const frontPort = singlePort ? null : Number(process.env.TRADEPILOT_FRONT_PORT || (port === 8771 ? 8770 : 0)) || null;
const localData=process.env.LOCALAPPDATA || os.homedir();
const standardDir=path.join(localData,'InMoreTradePilot');
const packagedDir=path.join(localData,'Packages','Claude_pzs8sxrjxfjjc','LocalCache','Local','InMoreTradePilot');
const hasLedger = folder => ['workspace.sqlite','workspace.json','auth.json'].some(name=>fs.existsSync(path.join(folder,name)));
const dir=process.env.TRADEPILOT_DATA || (!hasLedger(standardDir) && hasLedger(packagedDir) ? packagedDir : standardDir);

const auth = new Auth(dir);

const assets = {
  '/': 'index.html',
  '/index.html': 'index.html',
  '/styles.css': 'styles.css',
  '/app.js': 'app.js',
  '/daily.js': 'daily.js',
};
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript' };

const allowedHosts = new Set(['localhost', '127.0.0.1', '::1', os.hostname().toLowerCase()]);
for (const list of Object.values(os.networkInterfaces())) {
  for (const net of list || []) if (net.address) allowedHosts.add(net.address.toLowerCase());
}
for (const entry of String(process.env.TRADEPILOT_HOSTS || '').split(',')) {
  const value = entry.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (value) allowedHosts.add(value);
}
allowedHosts.delete('0.0.0.0');

const allowedOrigins = new Set();
const originPorts = [port, ...(frontPort ? [frontPort] : [])];
for (const name of allowedHosts) {
  const formatted = name.includes(':') ? `[${name}]` : name;
  for (const p of originPorts) allowedOrigins.add(`http://${formatted}:${p}`);
}
for (const entry of String(process.env.TRADEPILOT_ORIGINS || '').split(',')) {
  const value = entry.trim().replace(/\/$/, '');
  if (value) allowedOrigins.add(value);
}
// PaaS 会注入自己的对外域名（Render / Railway 等），省掉部署后手写白名单这一步。
for (const injected of [process.env.RENDER_EXTERNAL_HOSTNAME, process.env.RAILWAY_PUBLIC_DOMAIN]) {
  if (!injected) continue;
  const value = String(injected).trim().toLowerCase();
  allowedHosts.add(value);
  allowedOrigins.add(`https://${value}`);
}

const SESSION_COOKIE = 'tp_sid';

const {Storage} = require('./storage');
const storage = new Storage(dir);
let workspace = storage.load();

if (demo) {
  try {
    const { seed } = require('./demo');
    const seeded = seed(storage, auth);
    if (seeded.users.length || seeded.leads) {
      workspace = storage.load();
      console.log(`Demo seed: users=[${seeded.users.join(', ')}] leads=${seeded.leads}`);
    }
  } catch (error) {
    console.error('Demo seed failed:', error.message);
  }
}

function hostOf(value) {
  let name = String(value || '').toLowerCase();
  if (name.startsWith('[')) name = name.slice(1, name.indexOf(']'));
  else name = name.split(':')[0];
  return name;
}

function setCors(req, res) {
  const origin = req.headers.origin;
  if (origin && allowedOrigins.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Vary', 'Origin');
  }
}

function send(res, code, body, type = 'application/json', extra = {}) {
  res.writeHead(code, {
    'Content-Type': type + '; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    ...extra,
  });
  res.end(body);
}

function json(res, code, value) {
  send(res, code, JSON.stringify(value));
}

function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    out[part.slice(0, index).trim()] = decodeURIComponent(part.slice(index + 1).trim());
  }
  return out;
}

const sessionToken = (req) => parseCookies(req)[SESSION_COOKIE] || '';
const sessionUser = (req) => auth.session(sessionToken(req));

function sessionCookie(req, res, token) {
  const secure = !!req.socket.encrypted || req.headers['x-forwarded-proto'] === 'https';
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${12 * 3600}${secure ? '; Secure' : ''}`);
}

function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`);
}

function isLoopback(req) {
  const address = clientIp(req);
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
}

function clientIp(req) {
  const remote = req.socket.remoteAddress || '';
  const localProxy = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
  const forwarded = localProxy ? String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() : '';
  return forwarded || remote;
}

async function readJson(req, limit = 32 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw httpError(413, '请求超过 '+Math.round(limit/1048576)+' MiB');
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw httpError(400, '请求格式错误'); }
}

function requireUser(req, res) {
  const user = sessionUser(req);
  if (!user) { json(res, 401, { message: '请先登录' }); return null; }
  return user;
}

function requireFresh(req, res, user) {
  if (!user.mustChangePassword) return true;
  json(res, 403, { message: '请先修改初始密码' });
  return false;
}

function apiUser(user) {
  return sanitize(user);
}

function audit(req, user, action, detail = {}) {
  appendAudit(dir, {
    userId: user?.id || null,
    username: user?.username || null,
    role: user?.role || null,
    ip: clientIp(req),
    action,
    detail,
  });
}

function checkCsrf(req, res) {
  if (req.headers['x-tradepilot'] !== '1') { json(res, 403, { message: '请求校验失败' }); return false; }
  const origin = req.headers.origin;
  if (origin && !allowedOrigins.has(origin)) { json(res, 403, { message: '来源不受信任' }); return false; }
  return true;
}

function usersMap() {
  return new Map(auth.users.map((user) => [user.id, user]));
}

const handle = async (req, res) => {
  setCors(req, res);
  try {
    const route = req.url.split('?')[0];
    // 健康检查要最先响应：PaaS 探针的 Host 头可能是容器内地址，不应被白名单拦住导致部署失败。
    if (route === '/api/health' && req.method === 'GET') return json(res, 200, { status: 'ok', version: 3 });
    if (!allowedHosts.has(hostOf(req.headers.host))) return json(res, 403, { message: 'Host 不受信任' });

    if (req.method === 'OPTIONS') {
      if (req.headers.origin && !allowedOrigins.has(req.headers.origin)) return json(res, 403, { message: '来源不受信任' });
      res.setHeader('Access-Control-Allow-Methods', 'GET, PUT, POST, PATCH, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-TradePilot');
      res.setHeader('Access-Control-Max-Age', '600');
      return send(res, 204, '');
    }

    if (!route.startsWith('/api/')) {
      if (route === '/config.js' && req.method === 'GET') {
        return send(res, 200, `window.TP_CONFIG = ${JSON.stringify({ apiPort: port, sameOrigin: singlePort })};`, 'text/javascript');
      }
      if (req.method !== 'GET' || !Object.hasOwn(assets, route)) return json(res, 404, {});
      const name = assets[route];
      const headers = {};
      if (name.endsWith('.html')) {
        const connect = [...allowedOrigins].filter((value) => !value.includes('[')).join(' ');
        headers['Content-Security-Policy'] = `default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self' ${connect}; frame-ancestors 'none'`;
      }
      return send(res, 200, fs.readFileSync(path.join(__dirname, name)), types[path.extname(name)], headers);
    }

    if (req.socket.localPort !== port) return json(res, 404, {});

    if (route === '/api/me' && req.method === 'GET') {
      const user = sessionUser(req);
      return json(res, 200, { needsSetup: auth.count() === 0, user: user ? apiUser(user) : null });
    }

    if (route === '/api/setup' && req.method === 'POST') {
      if (!checkCsrf(req, res)) return;
      if (auth.count() > 0) return json(res, 403, { message: '系统已初始化' });
      if (!isLoopback(req) && !allowRemoteSetup) return json(res, 403, { message: '首次初始化请在本机完成' });
      const body = await readJson(req);
      const user = auth.create({
        username: body.username,
        name: body.name,
        role: 'admin',
        password: body.password,
        mustChange: false,
      });
      const token = auth.createSession(user.id);
      sessionCookie(req, res, token);
      audit(req, auth.get(user.id), 'setup', { username: user.username });
      return json(res, 200, { user: apiUser(auth.get(user.id)) });
    }

    if (route === '/api/login' && req.method === 'POST') {
      if (!checkCsrf(req, res)) return;
      const body = await readJson(req);
      const username = String(body.username || '').trim().toLowerCase();
      const key = clientIp(req) + '|' + username;
      if (auth.isLocked(key)) return json(res, 429, { message: '尝试次数过多，请 15 分钟后再试' });
      const user = auth.byUsername(username);
      if (!auth.verify(user, body.password)) {
        auth.registerFailure(key);
        await new Promise((resolve) => setTimeout(resolve, 250));
        audit(req, user, 'login_failed', { username });
        return json(res, 401, { message: '用户名或密码错误' });
      }
      auth.clearFailures(key);
      auth.destroy(sessionToken(req));
      const token = auth.createSession(user.id);
      sessionCookie(req, res, token);
      audit(req, user, 'login', {});
      return json(res, 200, { user: apiUser(user) });
    }

    if (route === '/api/logout' && req.method === 'POST') {
      if (!checkCsrf(req, res)) return;
      const user = sessionUser(req);
      auth.destroy(sessionToken(req));
      clearSessionCookie(res);
      if (user) audit(req, user, 'logout', {});
      return json(res, 200, {});
    }

    if (route === '/api/password' && req.method === 'POST') {
      if (!checkCsrf(req, res)) return;
      const user = requireUser(req, res);
      if (!user) return;
      const body = await readJson(req);
      if (!auth.verify(user, body.current)) return json(res, 400, { message: '当前密码不正确' });
      auth.setPassword(user.id, body.next, false);
      const token = auth.createSession(user.id);
      sessionCookie(req, res, token);
      audit(req, user, 'password_change', {});
      return json(res, 200, { user: apiUser(auth.get(user.id)) });
    }

    if (route === '/api/users' && req.method === 'GET') {
      const user = requireUser(req, res);
      if (!user) return;
      if (!requireFresh(req, res, user)) return;
      if (!isAdmin(user)) return json(res, 403, { message: '只有管理员可以管理用户' });
      return json(res, 200, auth.list());
    }

    if (route === '/api/users/options' && req.method === 'GET') {
      const user = requireUser(req, res);
      if (!user) return;
      if (!requireFresh(req, res, user)) return;
      if (!isManager(user)) return json(res, 403, { message: '没有权限' });
      return json(res, 200, auth.options());
    }

    if (route === '/api/users' && req.method === 'POST') {
      if (!checkCsrf(req, res)) return;
      const user = requireUser(req, res);
      if (!user) return;
      if (!requireFresh(req, res, user)) return;
      if (!isAdmin(user)) return json(res, 403, { message: '只有管理员可以管理用户' });
      const body = await readJson(req);
      const created = auth.create({
        username: body.username,
        name: body.name,
        role: body.role,
        password: body.password,
        mustChange: true,
      });
      audit(req, user, 'user_create', { username: created.username, role: created.role });
      return json(res, 200, created);
    }

    const userPatch = /^\/api\/users\/([^/]+)$/.exec(route);
    if (userPatch && req.method === 'PATCH') {
      if (!checkCsrf(req, res)) return;
      const user = requireUser(req, res);
      if (!user) return;
      if (!requireFresh(req, res, user)) return;
      if (!isAdmin(user)) return json(res, 403, { message: '只有管理员可以管理用户' });
      const body = await readJson(req);
      const updated = auth.update(decodeURIComponent(userPatch[1]), {
        name: body.name,
        role: body.role,
        active: body.active,
        password: body.password,
      });
      audit(req, user, 'user_update', { target: updated.username, role: updated.role, active: updated.active });
      return json(res, 200, updated);
    }

    if (route === '/api/audit' && req.method === 'GET') {
      const user = requireUser(req, res);
      if (!user) return;
      if (!requireFresh(req, res, user)) return;
      if (!isManager(user)) return json(res, 403, { message: '没有权限' });
      const params = new URL(req.url, 'http://localhost').searchParams;
      const limit = Math.min(500, Math.max(1, Number(params.get('limit')) || 200));
      return json(res, 200, readAudit(dir, limit));
    }

    if (route === '/api/backups' && req.method === 'GET') {
      const user = requireUser(req, res);
      if (!user) return;
      if (!requireFresh(req, res, user)) return;
      if (!isAdmin(user)) return json(res, 403, { message: '只有管理员可以访问备份' });
      const folder = path.join(dir, 'snapshots');
      return json(res, 200, fs.existsSync(folder)
        ? fs.readdirSync(folder).filter((name) => name.endsWith('.json')).sort().reverse()
        : []);
    }

    if (route.startsWith('/api/backups/') && req.method === 'GET') {
      const user = requireUser(req, res);
      if (!user) return;
      if (!requireFresh(req, res, user)) return;
      if (!isAdmin(user)) return json(res, 403, { message: '只有管理员可以访问备份' });
      const name = route.slice('/api/backups/'.length);
      if (!/^\d{4}-\d{2}-\d{2}(?:-r\d+)?\.json$/.test(name)) return json(res, 404, {});
      const file=path.join(dir,'snapshots',name);
      if(!fs.existsSync(file))return json(res,404,{message:'备份文件不存在'});
      return json(res, 200, storage.convert(JSON.parse(fs.readFileSync(file, 'utf8')), true));
    }

    if (route === '/api/maintenance/orphans' && (req.method === 'GET' || req.method === 'POST')) {
      const user = requireUser(req, res);
      if (!user) return;
      if (!requireFresh(req, res, user)) return;
      if (!isAdmin(user)) return json(res, 403, { message: '只有管理员可以清理附件' });
      const dryRun = req.method === 'GET';
      if (!dryRun && !checkCsrf(req, res)) return;
      const result = storage.sweepOrphans(workspace.state, { dryRun });
      if (!dryRun) audit(req, user, 'orphan_cleanup', { removed: result.removed.length, bytes: result.bytes });
      return json(res, 200, { dryRun, removed: result.removed, bytes: result.bytes, dirs: result.dirs });
    }

    if (route === '/api/file' && req.method==='GET') {
      const user=requireUser(req,res);if(!user || !requireFresh(req,res,user))return;
      const params=new URL(req.url,'http://localhost').searchParams;
      const no=params.get('no');
      if(!workspace.state || !canAccessDoc(workspace.state,user,no))return json(res,404,{});
      const signature=params.get('kind')==='signature';
      const ref=signature ? workspace.state.leads.find(l=>l.signedContractNo===no)?.signature?.attachment : workspace.state.pdfArchive?.[no];
      if(!ref)return json(res,404,{});
      const data=storage.attachment(no,ref,true);
      const mime=signature ? ref.prefix.split(':')[1].split(';')[0] : 'application/pdf';
      return send(res,200,Buffer.from(data.slice(data.indexOf(',')+1),'base64'),mime,{'Content-Disposition':'attachment; filename="'+no+'.'+mime.split('/')[1]+'"'});
    }

    if (route === '/api/pdf' && req.method === 'POST') {
      if (!checkCsrf(req, res)) return;
      if (disablePdf) return json(res, 503, { message: '演示环境不提供 PDF 导出（云端无浏览器内核）' });
      const user = requireUser(req, res);
      if (!user) return;
      if (!requireFresh(req, res, user)) return;
      const params = new URL(req.url, 'http://localhost').searchParams;
      const kind = params.get('kind');
      const no = params.get('no');
      const saved = workspace.state;
      if (!['quotes', 'contracts'].includes(kind) || !saved || !canAccessDoc(saved, user, no)) return json(res, 404, {});
      const pdf = await renderPdf(port, kind, no, sessionToken(req));
      return json(res, 200, { pdf });
    }

    if (route === '/api/revision' && req.method === 'GET') {
      const user = requireUser(req, res);
      if (!user) return;
      if (!requireFresh(req, res, user)) return;
      return json(res, 200, { revision: workspace.revision });
    }

    if (route === '/api/workspace' && req.method === 'GET') {
      const user = requireUser(req, res);
      if (!user) return;
      if (!requireFresh(req, res, user)) return;
      const portable=new URL(req.url,'http://localhost').searchParams.has('export');
      if(portable && !isAdmin(user))return json(res,403,{});
      const saved = portable ? storage.convert(workspace,true) : workspace;
      return json(res, 200, {
        revision: saved.revision,
        serials: isSales(user) ? {} : saved.serials || {},
        state: filterStateForUser(saved.state, user),
      });
    }

    if (route === '/api/workspace' && req.method === 'PUT') {
      if (!checkCsrf(req, res)) return;
      const user = requireUser(req, res);
      if (!user) return;
      if (!requireFresh(req, res, user)) return;
      const restoring = new URL(req.url,'http://localhost').searchParams.has('restore');
      if(restoring && !isAdmin(user))return json(res,403,{});
      const input = await readJson(req,restoring ? 256*1024*1024 : undefined);
      const current = workspace;

      if (input.operation === 'restore') {
        if (!isAdmin(user)) return json(res, 403, { message: '只有管理员可以恢复备份' });
        if (current.revision !== input.revision) return json(res, 409, { message: '台账已变化，请刷新后重试' });
        if (!input.state || !['products', 'leads', 'quotes', 'contracts'].every((key) => Array.isArray(input.state[key]))) {
          return json(res, 422, { message: '备份格式错误' });
        }
        // 附件引用先整体校验，任何一个缺失或被篡改都中止，不写库（天然回滚）。
        const problems = storage.verifyInput(input.state);
        if (problems.length) {
          return json(res, 422, {
            message: `备份中有 ${problems.length} 个附件校验失败，已中止恢复`,
            details: problems.slice(0, 50),
          });
        }
        const receipt = commit(current, { state: input.state, serials:input.serials, operation: 'restore' }, dir, storage);
        workspace = receipt.workspace;
        // 整体替换后旧附件必然失去引用，顺手清掉，避免孤儿文件长期堆积。
        const swept = storage.sweepOrphans(workspace.state, { dryRun: false });
        audit(req, user, 'restore', { revision: receipt.revision, orphans: swept.removed.length, orphanBytes: swept.bytes });
        return json(res, 200, { revision: receipt.revision, issued: receipt.issued || null, orphans: swept.removed.length });
      }

      const { state, summary } = applyChanges({
        current: current.state,
        changes: input.changes || {},
        user,
        users: usersMap(),
      });
      const stale = current.revision !== input.revision;

      let operation = 'save';
      if (state.approvals.length > (current.state?.approvals?.length || 0)) operation = 'approvals';
      else if (state.quotes.length > (current.state?.quotes?.length || 0)) operation = 'quotes';
      else if (state.contracts.length > (current.state?.contracts?.length || 0)) operation = 'contracts';

      const receipt = commit(current, { state, operation }, dir, storage);
      workspace = receipt.workspace;
      const fileRefs={pdf:Object.create(null),signatures:Object.create(null)};
      for(const no of summary.pdf) fileRefs.pdf[no]=workspace.state.pdfArchive[no];
      for(const row of summary.leads){
        const lead=workspace.state.leads.find(l=>l.id===row.id);
        if(lead.signature)fileRefs.signatures[row.id]=lead.signature.attachment;
      }
      if (receipt.issued && summary.quotes.length) summary.quotes = summary.quotes.map(() => receipt.issued);
      if (receipt.issued && summary.contracts.length) summary.contracts = summary.contracts.map(() => receipt.issued);
      if (receipt.issued && summary.approvals.length) summary.approvals = summary.approvals.map(() => receipt.issued);
      audit(req, user, 'workspace', { summary, revision: receipt.revision, issued: receipt.issued || null });
      return json(res, 200, { revision: receipt.revision, issued: receipt.issued || null, fileRefs, stale });
    }

    return json(res, 404, {});
  } catch (error) {
    const status = error.status || 500;
    if (status === 401 || status === 403 || status === 409 || status === 422 || status === 400 || status === 413 || status === 429) {
      return json(res, status, { message: error.message });
    }
    console.error('Workspace operation failed:', error.code || error.name, error.message);
    return json(res, 500, { message: '服务内部错误' });
  }
};

const server = http.createServer(handle);
server.listen(port, host, () => {
  console.log(`TradePilot API: http://${host}:${port}`);
  console.log(`Data directory: ${dir}`);
  console.log(`Allowed hosts: ${[...allowedHosts].join(', ')}`);
  if (!auth.count()) console.log('No users yet. Open the app on this machine to create the first administrator.');
  if (host !== '127.0.0.1' && host !== 'localhost' && host !== '::1') {
    console.log('LAN mode: use HTTPS (reverse proxy) when exposing customer data beyond a trusted network.');
  }
});

let frontend;
if (frontPort) {
  frontend = http.createServer(handle);
  frontend.on('error', (error) => {
    if (error.code !== 'EADDRINUSE') throw error;
    console.info(`Port ${frontPort} is already in use. The app can also be opened on ${port}.`);
  });
  frontend.listen(frontPort, host, () => console.log(`TradePilot app: http://${host}:${frontPort}`));
}

let closing=false;
async function shutdown(){
  if(closing)return;
  closing=true;
  // 浏览器默认 Keep-Alive，空闲连接会让 close() 一直等：先踢掉空闲的，再优雅关闭，
  // 保证后面的 wal_checkpoint(TRUNCATE) 能及时执行。
  await Promise.all([stopPdf(),...[server,frontend].filter(s=>s?.listening).map(s=>new Promise(resolve=>{
    s.closeIdleConnections?.();
    s.close(resolve);
  }))]);
  auth.persistSessions();
  storage.close(); // 先 checkpoint(TRUNCATE) 再关库，退出后 WAL 不残留半提交状态
}
process.once('SIGINT',shutdown);
process.once('SIGTERM',shutdown);
