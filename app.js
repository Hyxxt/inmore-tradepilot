'use strict';

/* ============================================================
   贸智销 · IN MORE AI 外贸销售工作台 — app.js
   演示用本地 Agent 引擎：意图识别 → 实体抽取 → 价格库检索
   → 自反思校验 → 草稿生成。业务台账在本机服务保存。
   ============================================================ */

/* ---------------- 常量与种子数据 ---------------- */

const STORE_KEY = 'inmore-tradeos-v1';

const STAGES = {
  inquiry:      { cn: '新询盘', next: { to: 'quoted',      label: '去登记报价发送' } },
  quoted:       { cn: '已报价', next: { to: 'negotiating', label: '移至谈判' } },
  negotiating:  { cn: '谈判中', next: { to: 'won',         label: '确认签约' } },
  won:          { cn: '已签约', next: null },
};

const VIEW_META = {
  today:{title:'今日跟进',sub:'按到期日安排客户联系，记录下一步动作'},
  settings:{title:'设置与备份',sub:'维护单据默认值，导出或恢复工作区'},
  inbox:     { title: '询盘收件箱', sub: '检索客户往来，起草回复并跟进询盘' },
  pipeline:  { title: '销售管线',   sub: '从询盘到签约，一屏掌握全部在途订单' },
  quote:     { title: '报价中心',   sub: '30 秒生成形式发票，运费与保险自动核算，审批价可追溯' },
  approvals: { title: '调价审批',   sub: '低于价目表的价格须经理批准后才能用于报价' },
  products:  { title: '产品价格库', sub: 'Agent 的唯一价格来源，修改后立即生效' },
  contract:  { title: '合同中心',   sub: '报价确认后自动生成中英销售合同' },
  social:    { title: '社媒内容',   sub: '基于车型卖点，一稿适配多平台' },
};

const SIGNATURE = [
  'Best regards,',
  'Export Sales · In-More Trading Co., Ltd.',
  'Foshan, Guangdong, China',
];

const REGIONS = {
  me:      { cn: '中东',        freight: 2100 },
  af:      { cn: '非洲',        freight: 2900 },
  latam:   { cn: '拉美',        freight: 3600 },
  eu:      { cn: '欧洲 / 独联体', freight: 3200 },
  sa:      { cn: '南亚',        freight: 2400 },
  sae:     { cn: '东南亚',      freight: 1400 },
  oceania: { cn: '大洋洲',      freight: 2600 },
  na:      { cn: '北美',        freight: 4200 },
  unknown: { cn: '未知区域',    freight: 3000 },
};

const PORTS = {
  'jebel ali':   { display: 'Jebel Ali',   country: 'UAE',          region: 'me',      transit: '18–22' },
  'manzanillo':  { display: 'Manzanillo',  country: 'Mexico',       region: 'latam',   transit: '35–40' },
  'novorossiysk':{ display: 'Novorossiysk',country: 'Russia',       region: 'eu',      transit: '32–38' },
  'mombasa':     { display: 'Mombasa',     country: 'Kenya',        region: 'af',      transit: '28–32' },
  'lagos':       { display: 'Lagos',       country: 'Nigeria',      region: 'af',      transit: '30–35' },
  'valparaiso':  { display: 'Valparaíso',  country: 'Chile',        region: 'latam',   transit: '38–42' },
  'santos':      { display: 'Santos',      country: 'Brazil',       region: 'latam',   transit: '36–42' },
  'dar es salaam':{ display: 'Dar es Salaam', country: 'Tanzania',  region: 'af',      transit: '28–33' },
  'djibouti':    { display: 'Djibouti',    country: 'Djibouti',     region: 'af',      transit: '25–30' },
  'karachi':     { display: 'Karachi',     country: 'Pakistan',     region: 'sa',      transit: '16–20' },
  'casablanca':  { display: 'Casablanca',  country: 'Morocco',      region: 'af',      transit: '30–34' },
  'durban':      { display: 'Durban',      country: 'South Africa', region: 'af',      transit: '30–35' },
  'colon':       { display: 'Colón',       country: 'Panama',       region: 'latam',   transit: '35–40' },
  'laem chabang':{ display: 'Laem Chabang',country: 'Thailand',     region: 'sae',     transit: '8–11' },
  'ho chi minh': { display: 'Ho Chi Minh', country: 'Vietnam',      region: 'sae',     transit: '8–11' },
  'hamburg':     { display: 'Hamburg',     country: 'Germany',      region: 'eu',      transit: '32–36' },
  'rotterdam':   { display: 'Rotterdam',   country: 'Netherlands',  region: 'eu',      transit: '30–34' },
  'melbourne':   { display: 'Melbourne',   country: 'Australia',    region: 'oceania', transit: '20–25' },
  'san antonio': { display: 'San Antonio', country: 'Chile',        region: 'latam',   transit: '38–42' },
  'guayaquil':   { display: 'Guayaquil',   country: 'Ecuador',      region: 'latam',   transit: '35–40' },
  'callao':      { display: 'Callao',      country: 'Peru',         region: 'latam',   transit: '35–40' },
};

const SEED_PRODUCTS = [
  { id:'song-plus', name:'BYD Song PLUS DM-i 110KM', cn:'比亚迪 宋PLUS DM-i', brand:'byd', type:'PHEV SUV', spec:'1.5L + 110 km EV range', fob:17800, moq:2, per40:3, leadDays:25, hs:'8703.60', aliases:['song plus','songplus','song-plus','宋plus','宋 plus'] },
  { id:'dolphin', name:'BYD Dolphin 420KM', cn:'比亚迪 海豚', brand:'byd', type:'EV hatchback', spec:'44.9 kWh · 420 km CLTC', fob:13500, moq:4, per40:6, leadDays:25, hs:'8703.80', aliases:['dolphin','海豚'] },
  { id:'seagull', name:'BYD Seagull 405KM', cn:'比亚迪 海鸥', brand:'byd', type:'EV city car', spec:'38.9 kWh · 405 km CLTC', fob:8900, moq:6, per40:8, leadDays:20, hs:'8703.80', aliases:['seagull','海鸥'] },
  { id:'yuan-plus', name:'BYD Yuan PLUS 430KM', cn:'比亚迪 元PLUS', brand:'byd', type:'EV SUV', spec:'49.9 kWh · 430 km CLTC', fob:15800, moq:3, per40:4, leadDays:25, hs:'8703.80', aliases:['yuan plus','yuanplus','元plus','元 plus','atto 3'] },
  { id:'aion-y', name:'GAC Aion Y Plus 510KM', cn:'广汽埃安 Y Plus', brand:'gac', type:'EV SUV', spec:'61.5 kWh · 510 km CLTC', fob:15200, moq:3, per40:4, leadDays:28, hs:'8703.80', aliases:['aion y','aion-y','埃安y','埃安 y','y plus'] },
  { id:'monjaro', name:'Geely Monjaro 2.0T', cn:'吉利 星越L', brand:'geely', type:'ICE SUV', spec:'2.0T · 218 hp', fob:21000, moq:2, per40:3, leadDays:30, hs:'8703.23', aliases:['monjaro','星越l','星越 l','星越'] },
  { id:'tiggo-8', name:'Chery Tiggo 8 Pro 1.6T', cn:'奇瑞 瑞虎8 Pro', brand:'chery', type:'ICE SUV', spec:'1.6T · 197 hp', fob:16400, moq:2, per40:4, leadDays:28, hs:'8703.23', aliases:['tiggo 8','tiggo8','tiggo','瑞虎8','瑞虎 8'] },
  { id:'haval-h6', name:'Haval H6 1.5T', cn:'长城 哈弗H6', brand:'haval', type:'ICE SUV', spec:'1.5T · 184 hp', fob:14900, moq:3, per40:4, leadDays:26, hs:'8703.23', aliases:['haval h6','haval','h6','哈弗h6','哈弗 h6'] },
  { id:'cs75', name:'Changan CS75 Plus 1.5T', cn:'长安 CS75 Plus', brand:'changan', type:'ICE SUV', spec:'1.5T · 188 hp', fob:15600, moq:3, per40:4, leadDays:26, hs:'8703.23', aliases:['cs75','cs75plus','长安cs75','长安 cs75'] },
  { id:'leapmotor-c11', name:'Leapmotor C11 515KM', cn:'零跑 C11', brand:'leapmotor', type:'EV SUV', spec:'78.5 kWh · 515 km CLTC', fob:18700, moq:2, per40:3, leadDays:30, hs:'8703.80', aliases:['leapmotor c11','leapmotor','c11','零跑c11','零跑 c11'] },
];

/* ---------------- 小工具 ---------------- */

const $  = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

const money = (n) => {
  const v = Math.round(Number(n) || 0);
  return v.toLocaleString('en-US');
};

const pad = (n) => String(n).padStart(2, '0');
const fmtDate = (iso) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const fmtTime = (iso) => {
  const d = new Date(iso);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const addDays = (iso, days) => {
  const d = new Date(iso);
  d.setDate(d.getDate() + days);
  return d;
};
const uid = () => crypto.randomUUID?.() || Array.from(crypto.getRandomValues(new Uint8Array(16)), b=>b.toString(16).padStart(2,'0')).join('');
const ACCENT_MAP = { 'á':'a','à':'a','â':'a','ä':'a','ã':'a','å':'a','é':'e','è':'e','ê':'e','ë':'e','í':'i','ì':'i','î':'i','ï':'i','ó':'o','ò':'o','ô':'o','ö':'o','õ':'o','ú':'u','ù':'u','û':'u','ü':'u','ñ':'n','ç':'c' };
const normalize = (s) => String(s || '').toLowerCase().replace(/[áàâäãåéèêëíìîïóòôöõúùûüñç]/g, (c) => ACCENT_MAP[c] || c);
const countWords = (s) => (String(s || '').trim().match(/\S+/g) || []).length;

function timeAgo(iso) {
  const diff = Date.now() - new Date(iso).getTime();
  const m = Math.floor(diff / 60000);
  if (m < 1) return '刚刚';
  if (m < 60) return `${m} 分钟前`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} 小时前`;
  return `${Math.floor(h / 24)} 天前`;
}

function dayLabel(iso) {
  const d = new Date(iso);
  const now = new Date();
  const same = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  if (same(d, now)) return '今天';
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (same(d, y)) return '昨天';
  return fmtDate(iso);
}

const prefersReduced = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function initials(name) {
  const parts = String(name || '?').trim().split(/\s+/);
  return ((parts[0]?.[0] || '') + (parts[1]?.[0] || '')).toUpperCase() || '?';
}

const AV_COLORS = ['#1F5E4F', '#8A5A22', '#3E5B76', '#7A4232', '#4B5E45', '#5A4A6B'];
function avatarColor(name) {
  let h = 0;
  for (const c of String(name || '')) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return AV_COLORS[h % AV_COLORS.length];
}

const countryShort = (c) => String(c || '').split('·')[0].trim();

let toastTimer = null;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

/* ---------------- 种子状态 ---------------- */

/* ---------------- 状态 ---------------- */

let state;
const sameOriginApi = !!window.TP_CONFIG?.sameOrigin;
const configuredApiPort = window.TP_CONFIG?.apiPort ? String(window.TP_CONFIG.apiPort) : '';
const workspaceUrl = sameOriginApi
  ? '/api/workspace'
  : configuredApiPort && configuredApiPort !== location.port
    ? location.protocol + '//' + location.hostname + ':' + configuredApiPort + '/api/workspace'
    : '/api/workspace';
const apiRoot = workspaceUrl.replace(/\/workspace$/, '');
let revision = 0;
let queue = Promise.resolve();
let pending = 0;
let saveGeneration = 0;
let failed = false;
let currentUser = null;
let syncedState = null;
let ownerOptions = [];
let authMode = 'login';
let pollTimer = null;
let appInitialized = false;

const ROLE_LABEL = { admin: '管理员', manager: '经理', sales: '销售' };
const isAdmin = () => currentUser?.role === 'admin';
const isManager = () => currentUser?.role === 'admin' || currentUser?.role === 'manager';
const isSales = () => currentUser?.role === 'sales';

function apiFetch(pathname, options = {}) {
  const method = String(options.method || 'GET').toUpperCase();
  const headers = { ...(options.headers || {}) };
  if (method !== 'GET') headers['X-TradePilot'] = '1';
  return fetch(apiRoot + '/' + pathname, { credentials: 'include', ...options, headers });
}

function setAuthMessage(message) {
  const el = $('#authError');
  if (el) el.textContent = message || '';
}

function showAuth(mode, message) {
  authMode = mode;
  currentUser = null;
  const screen = $('#authScreen');
  if (!screen) return;
  screen.hidden = false;
  document.querySelector('.app').inert = true;
  $('#authTitle').textContent = mode === 'setup' ? '创建管理员' : '登录工作台';
  $('#authSub').textContent = mode === 'setup'
    ? '首次使用，请创建本机管理员账号。初始化只能在这台电脑上完成。'
    : '使用公司分配的账号登录。';
  $('#authNameRow').hidden = mode !== 'setup';
  $('#authSubmit').textContent = mode === 'setup' ? '创建并登录' : '登录';
  $('#authForm').reset();
  setAuthMessage(message || '');
  const chip = $('#userChip'); if (chip) chip.hidden = true;
  const logout = $('#btnLogout'); if (logout) logout.hidden = true;
  setTimeout(() => $('#authForm [name="username"]')?.focus(), 50);
}

async function afterLogin(user) {
  if (appInitialized) { location.reload(); return; }
  currentUser = user;
  failed = false;
  $('#authScreen').hidden = true;
  applyRoleUI();
  if (user.mustChangePassword) {
    document.querySelector('.app').inert = true;
    openPasswordDialog(true);
    return;
  }
  await enterWorkspace();
}

async function enterWorkspace() {
  await loadOwnerOptions();
  await startWorkspace();
}

async function loadOwnerOptions() {
  ownerOptions = [];
  if (!isManager()) return;
  try {
    const response = await apiFetch('users/options');
    if (response.ok) ownerOptions = await response.json();
  } catch { /* ignore */ }
}

async function boot() {
  try {
    const response = await apiFetch('me', { cache: 'no-store' });
    if (!response.ok) throw Error();
    const info = await response.json();
    if (info.needsSetup) return showAuth('setup');
    if (!info.user) return showAuth('login');
    await afterLogin(info.user);
  } catch {
    showAuth('login', '无法连接工作区服务，请确认本机服务正在运行。');
  }
}

function openPasswordDialog(force = false) {
  const box = document.createElement('dialog');
  box.className = 'work-dialog';
  box.innerHTML = `<form>
    <h2>${force ? '设置新密码' : '账号与密码'}</h2>
    <p class="quiet">${force ? '首次登录需要修改初始密码。' : '当前账号：' + esc(currentUser?.username || '')}</p>
    <label class="field"><span>${force ? '初始密码' : '当前密码'}</span><input name="current" type="password" autocomplete="current-password" required></label>
    <label class="field"><span>新密码（至少 8 位）</span><input name="next" type="password" autocomplete="new-password" minlength="8" required></label>
    <label class="field"><span>确认新密码</span><input name="confirm" type="password" autocomplete="new-password" minlength="8" required></label>
    <p role="alert"></p>
    <footer>${force
      ? '<button type="button" class="btn btn-ghost" id="pwLogout">退出登录</button>'
      : '<button type="button" class="btn btn-ghost">取消</button>'}
      <button class="btn btn-primary">保存</button></footer>
  </form>`;
  document.body.append(box);
  box.onclose = () => box.remove();
  box.oncancel = (event) => { if (force) event.preventDefault(); };
  box.querySelectorAll('button[type="button"]').forEach((button) => {
    if (button.id === 'pwLogout') button.onclick = () => logout();
    else button.onclick = () => box.close();
  });
  const form = box.querySelector('form');
  form.onsubmit = async (event) => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(form));
    const alert = box.querySelector('[role="alert"]');
    alert.textContent = '';
    if (values.next !== values.confirm) { alert.textContent = '两次输入的新密码不一致'; return; }
    try {
      const response = await apiFetch('password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ current: values.current, next: values.next }),
      });
      const result = await response.json();
      if (!response.ok) throw Error(result.message || '修改失败');
      currentUser = result.user;
      box.close();
      applyRoleUI();
      toast('密码已更新');
      if (force || !state) await enterWorkspace();
    } catch (error) {
      alert.textContent = error.message;
    }
  };
  box.showModal();
  setTimeout(() => box.querySelector('[name="current"]')?.focus(), 50);
}

async function logout() {
  try { await apiFetch('logout', { method: 'POST' }); } catch { /* ignore */ }
  location.reload();
}

function applyRoleUI() {
  const chip = $('#userChip');
  if (chip && currentUser) {
    chip.hidden = false;
    $('#userName').textContent = currentUser.name;
    $('#userRole').textContent = ROLE_LABEL[currentUser.role] || currentUser.role;
    $('#btnLogout').hidden = false;
  }
  const settingsNav = $('.nav-item[data-view="settings"]');
  if (settingsNav) settingsNav.hidden = !isManager();
  const saveBtn = $('#btnSaveProducts');
  if (saveBtn) saveBtn.hidden = !isManager();
  const resetBtn = $('#btnResetProducts');
  if (resetBtn) resetBtn.hidden = !isManager();
  $$('#productTable input').forEach((input) => { input.disabled = !isManager(); });
  if (!isManager() && ui.view === 'settings' && state) switchView('today');
}

function applyRailState() {
  const app = document.querySelector('.app');
  if (!app) return;
  const collapsed = localStorage.getItem('tradepilot-rail-collapsed') === '1';
  app.classList.toggle('rail-collapsed', collapsed);
  const button = $('#railToggle');
  if (button) {
    button.setAttribute('aria-expanded', String(!collapsed));
    button.title = collapsed ? '展开侧栏' : '折叠侧栏';
  }
}

function blockWorkspace(message, unsaved = state) {
  failed = true;
  document.querySelector('.app').inert = true;
  const box = document.createElement('dialog');
  const note = document.createElement('p');
  note.textContent = message;
  const reload = document.createElement('button');
  reload.className = 'btn btn-primary';
  reload.textContent = '重新载入';
  reload.onclick = () => location.reload();
  box.append(note, reload);
  if (unsaved) {
    const backup = document.createElement('button');
    backup.className = 'btn btn-ghost';
    backup.textContent = '导出当前修改';
    backup.onclick = () => {
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([JSON.stringify(unsaved)], {type:'application/json'}));
      link.download = '贸智销-待核对修改.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    };
    box.append(backup);
  }
  box.oncancel = event => event.preventDefault();
  document.body.append(box);
  box.showModal();
}

async function startWorkspace() {
  try {
    const response = await fetch(workspaceUrl, { credentials: 'include', cache: 'no-store' });
    if (response.status === 401) { showAuth('login', '登录已过期，请重新登录'); return; }
    if (response.status === 403) {
      const info = await response.json().catch(() => ({}));
      if (/初始密码/.test(info.message || '')) {
        currentUser.mustChangePassword = true;
        document.querySelector('.app').inert = true;
        openPasswordDialog(true);
        return;
      }
      blockWorkspace(info.message || '没有权限读取工作区');
      return;
    }
    if (!response.ok) throw Error();
    const saved = await response.json();
    revision = saved.revision;
    state = saved.state;
    if (!state) {
      state = { products: structuredClone(SEED_PRODUCTS), leads: [], quotes: [], contracts: [], approvals: [] };
      const old = localStorage.getItem(STORE_KEY);
      if (isAdmin() && old && confirm('发现本浏览器旧版数据（可能含演示客户）。导入本机工作区？取消将创建空白客户台账并保留旧版数据。')) {
        const legacy = JSON.parse(old);
        if (!['products','leads','quotes','contracts'].every(key => Array.isArray(legacy[key]))) throw Error();
        state = legacy;
      }
    }
    if (!Array.isArray(state.approvals)) state.approvals = [];
    syncedState = structuredClone(state);
    if (!revision && !isAdmin()) {
      blockWorkspace('工作区尚未初始化，请管理员先登录完成初始化。');
      return;
    }
    if (!revision && isAdmin()) { if(!await save('restore'))return; }
    init();
    document.querySelector('.app').inert = false;
    $('#syncStatus').textContent = revision ? '已保存到本机' : '本机工作区就绪';
    applyRoleUI();
    startPolling();
  } catch {
    blockWorkspace('工作区读取失败。请检查本机服务，再重新载入。');
  }
}

const ui = {
  view: 'inbox',
  leadId: null,
  runToken: 0,
  contractLeadId: null,
  social: { platform: 'instagram', tone: 'pro', productId: null, variants: null },
};

const deepSame = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

function diffRows(baseRows = [], rows = [], key = 'id') {
  const base = new Map(baseRows.map((row) => [row[key], row]));
  const out = [];
  for (const row of rows) {
    const before = base.get(row[key]);
    if (!before) out.push({ [key]: row[key], before: null, after: row });
    else if (!deepSame(before, row)) out.push({ [key]: row[key], before, after: row });
  }
  return out;
}

function buildChanges(base, currentState) {
  if (!base) return null;
  const changes = {};
  if (!deepSame(base.settings ?? null, currentState.settings ?? null)) {
    changes.settings = { before: base.settings ?? null, after: currentState.settings ?? null };
  }
  const products = diffRows(base.products, currentState.products, 'id');
  if (products.length) changes.products = products;
  const leads = diffRows(base.leads, currentState.leads, 'id');
  if (leads.length) changes.leads = leads;
  const quotes = diffRows(base.quotes, currentState.quotes, 'no');
  if (quotes.length) changes.quotes = quotes;
  const contracts = diffRows(base.contracts, currentState.contracts, 'no');
  if (contracts.length) changes.contracts = contracts;
  const approvals = diffRows(base.approvals || [], currentState.approvals || [], 'no');
  if (approvals.length) changes.approvals = approvals;
  const pdfs = [];
  for (const [no, pdf] of Object.entries(currentState.pdfArchive || {})) {
    if (!base.pdfArchive || !deepSame(base.pdfArchive[no],pdf)) pdfs.push({ no, pdf });
  }
  if (pdfs.length) changes.pdfArchive = pdfs;
  return Object.keys(changes).length ? changes : null;
}

function startPolling() {
  clearInterval(pollTimer);
  pollTimer = setInterval(async () => {
    if (!currentUser || failed || pending || document.hidden) return;
    try {
      const response = await apiFetch('revision', { cache: 'no-store' });
      if (!response.ok) return;
      const info = await response.json();
      if (info.revision > revision) {
        const banner = $('#collabBanner');
        if (banner) banner.hidden = false;
      }
    } catch { /* offline until next tick */ }
  }, 20000);
}

async function syncWorkspace() {
  if (failed) return;
  const banner=$('#collabBanner');
  try {
    await queue;
    if (failed || pending) return;
    const before=revision;
    const response=await apiFetch('workspace',{cache:'no-store'});
    if(!response.ok)throw Error('同步失败，请重试');
    const data=await response.json();
    if(pending || revision!==before || buildChanges(syncedState,state))return;
    const prior=state;
    state=data.state; syncedState=structuredClone(state); revision=data.revision;
    if(!currentLead())ui.leadId=state.leads[0]?.id;
    renderChrome();renderLeadList();renderPipeline();
    if(ui.view==='inbox'){renderConvo();renderAgent(false);}
    if(ui.view==='today')renderToday();
    if(ui.view==='approvals'){
      const filter=$('#approvalFilter')?.value;renderApprovals();
      if(filter){$('#approvalFilter').value=filter;$('#approvalFilter').onchange();}
    }
    if(ui.view==='products'){
      const edits=[];
      for(const row of $$('#productTable tbody tr')){
        const old=prior.products.find(p=>p.id===row.dataset.id);
        if(!old)continue;
        for(const control of row.querySelectorAll('input,select')){
          const key=control.dataset.k || 'active';
          const initial=key==='active' ? (old.active===false?'inactive':'active') : String(old[key]??'');
          if(control.value!==initial)edits.push({id:old.id,key,value:control.value});
        }
      }
      renderProducts();
      for(const edit of edits){
        const row=$$('#productTable tbody tr').find(r=>r.dataset.id===edit.id);
        const control=row?.querySelector(edit.key==='active'?'select':'[data-k="'+edit.key+'"]');
        if(control)control.value=edit.value;
      }
    }
    if(ui.view==='contract'){
      const history=$('#contractHistory').value;
      const leadId=$('#cLead').value;
      const q=$('#cQuote').value;
      fillContractForm(leadId);
      if(q && [...$('#cQuote').options].some(o=>o.value===q)){$('#cQuote').value=q;applyContractDefaults(true);}
      if(history){$('#contractHistory').value=history;$('#contractHistory').onchange();}
    }
    if(ui.view==='quote'){
      const leadSelect=$('#qLead'),selectedLead=leadSelect.value;
      leadSelect.innerHTML=options(state.leads.map(l=>[l.id,l.company||l.name]),selectedLead);
      if(selectedLead && !state.leads.some(l=>l.id===selectedLead))leadSelect.value='';
      for(const select of [$('#qProduct'),...$$('#extraLines .line-product')]){
        const value=select.value;
        select.innerHTML=options(state.products.filter(p=>p.active!==false).map(p=>[p.id,p.name+' · USD '+money(p.fob)]),value);
        if(value && !state.products.some(p=>p.id===value && p.active!==false))select.value='';
      }
      const history=$('#quoteHistory').value;
      if(history){refreshHistory('quote',$('#qLead').value);$('#quoteHistory').value=history;$('#quoteHistory').dispatchEvent(new Event('change'));}
      else {refreshQuoteApprovals();previewQuote();}
    }
    banner.hidden=true;toast('台账已同步');
  } catch(error){toast(error.message);}
}

function save(operation, documentRow) {
  const generation=saveGeneration;
  if (documentRow) $('.app').inert = true;
  pending++;
  $('#syncStatus').textContent = '保存中…';
  queue = queue.then(async () => {
    if (failed || generation!==saveGeneration) return false;
    const submitted = structuredClone(state);
    let payload;
    if (operation === 'restore') {
      payload = { revision, operation: 'restore', state: submitted };
    } else {
      const changes = buildChanges(syncedState, submitted);
      if (!changes) {
        if (documentRow) $('.app').inert = false;
        return true;
      }
      payload = { revision, operation: operation || 'save', changes };
    }
    const response = await fetch(workspaceUrl, {
      method: 'PUT',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', 'X-TradePilot': '1' },
      body: JSON.stringify(payload),
    });
    if (response.status === 401) throw Object.assign(Error('登录已过期，请重新登录。'), { auth: true });
    if (response.status === 413) throw Error('本次提交超过 32 MiB，请导出当前修改并分批提交。');
    if([403,409,422].includes(response.status)){
      const body=await response.json().catch(()=>({}));
      throw Object.assign(Error(body.message||'操作未通过校验'),{recoverable:true});
    }
    if (!response.ok) throw Error('保存失败。请导出当前修改并检查本机服务。');
    const receipt = await response.json();
    revision = receipt.revision;
    if (documentRow) {
      const savedRow = submitted[operation].find(row => row.no === documentRow.no);
      savedRow.no = receipt.issued;
      if (savedRow.snapshot) savedRow.snapshot.no = receipt.issued;
      documentRow.no = receipt.issued;
      if (documentRow.snapshot) documentRow.snapshot.no = receipt.issued;
      $('.app').inert = false;
    }
    for(const [no,ref] of Object.entries(receipt.fileRefs?.pdf || {})) state.pdfArchive[no]=submitted.pdfArchive[no]=ref;
    for(const [id,ref] of Object.entries(receipt.fileRefs?.signatures || {})){
      state.leads.find(l=>l.id===id).signature.attachment=ref;
      submitted.leads.find(l=>l.id===id).signature.attachment=ref;
    }
    syncedState = submitted;
    if (receipt.stale) {
      const banner = $('#collabBanner');
      if (banner) banner.hidden = false;
    }
    return true;
  }).catch(error => {
    saveGeneration++;
    const unsaved = state;
    if (syncedState) state = structuredClone(syncedState);
    if(error.recoverable && syncedState){
      $('.app').inert=false;
      $('#collabBanner').hidden=false;
      renderChrome();renderLeadList();renderPipeline();
      if(ui.view==='inbox'){renderConvo();renderAgent(false);}
      if(ui.view==='approvals')renderApprovals();
      if(ui.view==='today')renderToday();
      if(ui.view==='products')renderProducts();
      if(ui.view==='quote')previewQuote();
      if(ui.view==='contract')applyContractDefaults(true);
      toast(error.message);return false;
    }
    $('#syncStatus').textContent = '保存未确认，请重新载入核对';
    blockWorkspace(error.auth ? '登录已过期，请重新登录。' : error.message, unsaved);
  }).finally(() => {
    pending--;
    if (!pending && !failed) $('#syncStatus').textContent = '已保存到本机';
  });
  return queue;
}

/* ---------------- 查询 ---------------- */

const productById = (id) => state.products.find((p) => p.id === id);
const leadById = (id) => state.leads.find((l) => l.id === id);
const currentLead = () => leadById(ui.leadId);
const lastMsgAt = (lead) => lead.messages.length
  ? Math.max(...lead.messages.map((m) => +new Date(m.at)))
  : +new Date(lead.createdAt || 0);
const lastMessage = (lead) => lead.messages.length ? lead.messages[lead.messages.length - 1] : null;
const lastThemMessage = (lead) => [...lead.messages].reverse().find((m) => m.from === 'them') || null;
const recentThemText = (lead, n = 2) => lead.messages.filter((m) => m.from === 'them').slice(-n).map((m) => m.text).join(' ');
const latestQuote = (leadId) => [...state.quotes].reverse().find((q) => q.leadId === leadId && !q.voided) || null;

function leadValue(lead) {
  if (lead.signedContractNo) return state.contracts.find(c=>c.no===lead.signedContractNo)?.amount || 0;
  const q = latestQuote(lead.id);
  if (q) return q.total;
  const text = lead.messages.filter((m) => m.from === 'them').map((m) => m.text).join(' ');
  const m = matchProduct(text);
  const qty = extractQty(text);
  if (m.product) return m.product.fob * (qty || m.product.moq);
  return 0;
}

/* ---------------- Agent 引擎 ---------------- */

const INTENT_RULES = [
  { key: 'price',    cn: '询价', w: 1,   re: /price|cost|quote|quotation|how much|\bfob\b|\bcif\b|\bcfr\b|price list|报价|价格|多少钱/g },
  { key: 'shipping', cn: '物流', w: 0.95, re: /ship|deliver|freight|container|40hq|40 ft|transit|\bport\b|物流|运费|港口|船期/g },
  { key: 'payment',  cn: '付款', w: 0.9, re: /payment|\bpay\b|t\/t|\btt\b|deposit|\blc\b|l\/c|\bterms\b|付款|定金/g },
  { key: 'moq',      cn: '起订', w: 1.1, re: /\bmoq\b|minimum|min order|起订/g },
  { key: 'spec',     cn: '规格', w: 0.85,re: /\bspecs?\b|specification|range|battery|horsepower|\bhp\b|dimension|参数|续航|配置/g },
  { key: 'stock',    cn: '现货', w: 0.8, re: /in stock|\bstock\b|available|ready to ship|现货|库存/g },
];

function classify(text) {
  const t = normalize(text);
  const rows = [];
  for (const r of INTENT_RULES) {
    r.re.lastIndex = 0;
    const n = (t.match(r.re) || []).length;
    if (n) rows.push({ key: r.key, cn: r.cn, score: n * r.w });
  }
  rows.sort((a, b) => b.score - a.score);
  if (!rows.length) return [{ key: 'general', cn: '一般咨询', score: 0, conf: 0.5 }];
  return rows.slice(0, 3).map((r, i) => ({
    key: r.key, cn: r.cn, score: r.score,
    conf: i === 0 ? Math.min(0.97, 0.6 + 0.09 * r.score) : Math.min(0.55, 0.12 + 0.07 * r.score),
  }));
}

function matchProduct(text) {
  const t = normalize(text);
  const hits = [];
  for (const p of state.products) {
    if(p.active===false) continue;
    let score = 0;
    for (const a of p.aliases || []) {
      const na = normalize(a);
      if (na && t.includes(na)) score = Math.max(score, na.length >= 6 ? 0.94 : 0.86);
    }
    if (score > 0) hits.push({ id: p.id, name: p.name, score });
  }
  hits.sort((a, b) => b.score - a.score || b.name.length - a.name.length);
  return {
    product: hits.length ? productById(hits[0].id) : null,
    score: hits.length ? hits[0].score : 0,
    hits: hits.slice(0, 3),
  };
}

function extractQty(text) {
  const m = text.match(/(\d{1,4})\s*(?:units?|cars?|vehicles?|pcs|pieces|台|辆)/i);
  if (m) return Math.max(1, Math.min(999, parseInt(m[1], 10)));
  const m2 = text.match(/\b(?:need|want|take|order|quantity|qty)[^\d]{0,15}(\d{1,3})\b/i);
  if (m2) return Math.max(1, Math.min(999, parseInt(m2[1], 10)));
  return null;
}

function findPort(text) {
  const t = normalize(text);
  if (!t) return null;
  for (const [key, info] of Object.entries(PORTS)) {
    if (t.includes(normalize(key))) return { ...info, key };
  }
  return null;
}

// Match whole country names only; an unlisted port can still be entered manually.
const destinationCountries = new Map();
for (const locale of ['zh', 'en']) {
  const names = new Intl.DisplayNames(locale, {type:'region', fallback:'none'});
  for (const first of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
    for (const last of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
      const code = first + last;
      const name = names.of(code);
      if (name) {
        destinationCountries.set(normalize(name), name);
        destinationCountries.set(code.toLowerCase(), name);
      }
    }
  }
}
for (const [alias, country] of [['uk','英国'], ['u.k.','英国'], ['usa','美国'], ['uae','阿联酋']]) {
  destinationCountries.set(alias, country);
}

function resolveDestination(lead, text = '') {
  const raw = (lead.port || '').trim();
  const portInfo = findPort(text) || findPort(raw);
  const country = destinationCountries.get(normalize(raw));
  return {
    portInfo,
    port: portInfo?.display || (country ? '' : raw),
    country: portInfo?.country || country || '',
  };
}

function runAgent(lead) {
  const themMsgs = lead.messages.filter((m) => m.from === 'them');
  const recent = themMsgs.slice(-3);
  const text = recent.map((m) => m.text).join('\n');

  const intents = classify(text);
  const primary = intents[0];
  const match = matchProduct(text);
  const qty = extractQty(text);
  const {portInfo, port, country} = resolveDestination(lead, text);
  const portKnown = !!portInfo;

  const incMatch = text.match(/\b(FOB|CIF|CFR|EXW|DDP)\b/i);
  const incoterm = incMatch ? incMatch[1].toUpperCase() : null;
  const product = match.product;
  const qtyProvided = qty != null;
  const effQty = qty ?? product?.moq ?? null;
  const effIncoterm = incoterm || (portKnown ? 'CIF' : 'FOB');
  const noteIncoterm = (effIncoterm === 'EXW' || effIncoterm === 'DDP') ? effIncoterm : null;
  const ambiguous = match.hits.length > 1 && (match.hits[0].score - match.hits[1].score) < 0.01;

  const wantsDiscount = /discount|best price|better price|lower price|reduce|cheaper/i.test(text);

  const lang = detectLanguage(recent.at(-1)?.text || text);

  /* --- 自反思校验 --- */
  const checks = [];
  if (product) {
    checks.push({
      status: match.score >= 0.9 ? 'ok' : 'warn',
      text: `车型命中价格库「${product.name}」（匹配度 ${Math.round(match.score * 100)}%）`,
    });
    if (ambiguous) {
      checks.push({ status: 'warn', text: `询盘提到多个车型，草稿以「${product.name}」为主，发送前请确认` });
    }
  } else {
    checks.push({ status: 'bad', text: '价格库中未找到对应车型 —— 草稿不承诺任何价格' });
  }
  if (!product?.moq) {
    checks.push({status:'warn', text: qtyProvided
      ? `采购数量 ${qty} 台，起订量待核实`
      : (product ? '请确认采购数量并核实起订量' : '请先确认车型和采购数量，再核对起订量')});
  } else if (!qtyProvided) {
    checks.push({status:'warn', text:`采购数量待确认，该车型起订量为 ${product.moq} 台`});
  } else {
    const meetsMinimum = qty >= product.moq;
    checks.push({status: meetsMinimum ? 'ok' : 'warn',
      text:`采购数量 ${qty} 台${meetsMinimum ? '满足' : '低于'}起订量（${product.moq} 台）`});
  }
  if (portKnown) {
    checks.push({ status: 'ok', text: `目的港 ${port} 已识别，海运费待人工核实` });
  } else if (port) {
    checks.push({ status: 'warn', text: `目的港「${port}」不在运费表内，CIF 金额需人工核价` });
  } else {
    checks.push({ status: 'warn', text: '目的港待确认，请向客户询问卸货港' });
  }
  if (wantsDiscount) checks.push({status:'warn',text:'客户提出议价，仅引用核准价格，优惠待确认'});
  if (noteIncoterm) {
    checks.push({ status: 'warn', text: `客户提到 ${noteIncoterm}，草稿按 FOB 计价并说明关税另算` });
  }
  checks.push({ status: 'ok', text: `有效期及付款条件以正式报价为准` });

  /* --- 生成草稿 --- */
  const ctx = {
    lead, product, qty: effQty, qtyProvided, port, portInfo, portKnown,
    incoterm: effIncoterm, intents, ambiguous, noteIncoterm,
  };
  const draft = buildDraft(ctx);

  /* --- 处理链步骤 --- */
  const worst = checks.some((c) => c.status === 'bad') ? 'bad'
    : checks.some((c) => c.status === 'warn') ? 'warn' : 'ok';

  const entPairs = [
    ['product', product ? product.name : '未识别'],
    ['采购数量', qtyProvided ? `${qty} 台` : '待确认'],
    ['目的国', country || '待确认'],
    ['目的港', port || '待确认'],
    ['incoterm', effIncoterm + (noteIncoterm ? '（按 FOB 计价）' : '')],
    ['region', portInfo ? REGIONS[portInfo.region].cn : '—'],
  ];

  const hitsHTML = match.hits.length
    ? `<div class="hits">${match.hits.map((h, i) => `
        <div class="hit">
          <span class="hit-name">${esc(h.name)}</span>
          <span class="hit-score">${Math.round(h.score * 100)}%</span>
          <span class="hit-bar"><i style="width:${Math.round(h.score * 100)}%"></i></span>
        </div>`).join('')}</div>`
    : '<div>价格库检索无命中 · 触发「未识别即不报价」策略</div>';

  const icon = { ok: '✓', warn: '!', bad: '✕' };
  const checksHTML = `<div class="checks">${checks.map((c) => `
    <div class="check ${c.status}"><i>${icon[c.status]}</i><span>${esc(c.text)}</span></div>`).join('')}</div>`;

  const steps = [
    {
      title: '读取询盘', num: '01', t: '+0.2s', status: 'ok',
      html: `最近 ${recent.length} 条客户消息 · 语言 <code>${lang}</code> · <code>${text.length}</code> 字符`,
    },
    {
      title: '意图识别', num: '02', t: '+0.5s', status: 'ok',
      html: `主意图 <b>${primary.cn}</b> · 置信度 ${Math.round(primary.conf * 100)}%`,
      chips: intents.map((i) => `<span class="chip chip-intent" data-intent="${i.key}">${i.cn} ${Math.round(i.conf * 100)}%</span>`).join(''),
    },
    {
      title: '实体抽取', num: '03', t: '+0.8s', status: product ? 'ok' : 'warn',
      html: `<dl class="entity-grid">${entPairs.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`,
    },
    {
      title: '价格库检索 (RAG)', num: '04', t: '+1.1s', status: match.hits.length ? 'ok' : 'warn',
      html: hitsHTML,
    },
    {
      title: '自反思校验', num: '05', t: '+1.4s', status: worst,
      html: checksHTML,
    },
    {
      title: '生成回复草稿', num: '06', t: '+1.7s', status: 'ok',
      html: `草稿 ${countWords(draft)} 词 · 已写入编辑框 · <b>未发送</b>`,
    },
  ];

  return {
    at: new Date().toISOString(),
    pricingVersion:3,
    elapsed: '1.8',
    lang,
    intents,
    entities: {
      productId: product ? product.id : null,
      productName: product ? product.name : null,
      qty,
      country,
      qtyProvided,
      port,
      portKnown,
      incoterm: effIncoterm,
    },
    retrieval: match.hits,
    checks,
    steps,
    draft,
    sent: false,
  };
}

function buildDraft(ctx) {
  const {lead,product} = ctx;
  const sent = [...state.quotes].reverse().find(q=>q.leadId === lead.id && q.sentAt && !q.voided);
  const detected=detectLanguage(lastThemMessage(lead)?.text||'');
  const language=lead.replyLanguage||detected;
  const draft=priceDraft(language,lead,product,sent,ctx);
  return lead.bilingual && language!=='ZH' ? draft+'\n\n'+priceDraft('ZH',lead,product,sent,ctx) : draft;
}

/* ---------------- 渲染：主体框架 ---------------- */

function renderChrome() {
  $('#navInboxCount').textContent = state.leads.length;
  const pendingApprovals = (state.approvals || []).filter((a) => a.status === 'pending').length;
  const approvalCount = $('#navApprovalCount');
  if (approvalCount) approvalCount.textContent = pendingApprovals;

  $('#railPending').textContent = state.leads.filter((l) => l.stage === 'inquiry').length;
  $('#railQuoted').textContent = state.quotes.filter(q=>!q.voided).length;
  const won = state.leads.filter(l => l.stage === 'won').reduce((sum, l) => sum + ([...state.contracts].reverse().find(c => c.leadId === l.id && (!l.signedContractNo || c.no === l.signedContractNo))?.amount || 0), 0);
  $('#railWon').textContent = won ? '$' + money(won) : '$0';
}

const leadSearchCache = new WeakMap();
function searchEntry(lead) {
  const key=[lead.name,lead.company,lead.country,lead.port,lead.messages.length,lead.messages.at(-1)?.id];
  const cached=leadSearchCache.get(lead);
  if(cached && key.every((v,i)=>cached.key[i]===v))return cached;
  const entry={key,text:normalize([lead.name,lead.company,lead.country,lead.port,...lead.messages.map(m=>m.text)].join(' ')),intent:classify(recentThemText(lead))[0]};
  leadSearchCache.set(lead,entry);return entry;
}
function renderLeadList() {
  const el = $('#leadList');
  const leads = [...state.leads].sort((a, b) => lastMsgAt(b) - lastMsgAt(a));
  const term = normalize($('#leadSearch').value.trim());
  const stage = $('#leadStage').value;
  const matches = leads.filter(l => (!stage || l.stage === stage) &&
    (!term || searchEntry(l).text.includes(term)));
  $('#leadCount').textContent = matches.length;
  el.innerHTML = matches.map((lead) => {
    const last = lastMessage(lead);
    const intent = searchEntry(lead).intent;
    const active = lead.id === ui.leadId;
    return `
      <button class="lead-item${active ? ' is-active' : ''}" data-id="${esc(lead.id)}">
        <span class="avatar" style="background:${avatarColor(lead.name)}">${esc(initials(lead.name))}</span>
        <span class="lead-main">
          <span class="lead-top"><b>${esc(lead.name)}</b><time>${last ? timeAgo(last.at) : ''}</time></span>
          <span class="lead-sub">${esc(lead.company || '—')} · ${esc(countryShort(lead.country) || '')}${lead.port ? ' · ' + esc(lead.port) : ''}</span>
          <span class="lead-snip">${esc(last ? last.text : '暂无消息')}</span>
        </span>
        <span class="lead-tags">${lead.demo ? '<span class="chip chip-demo">演示</span>' : ''}<span class="chip chip-intent" data-intent="${intent.key}">${intent.cn}</span></span>
      </button>`;
  }).join('');
  if (!matches.length) el.textContent = leads.length ? '没有匹配的询盘' : '新建后，客户将显示在这里';
  $$('.lead-item', el).forEach((btn) => btn.addEventListener('click', () => selectLead(btn.dataset.id)));
}

function renderConvo() {
  const el = $('#convo');
  const lead = currentLead();
  if (!lead) {
    el.innerHTML = '<div class="agent-empty" style="margin:24px"><h2>询盘工作台</h2><p>录入客户与询盘原文，即可整理回复、生成报价并跟进签约。</p><button class="btn btn-primary" id="emptyCreate">新建询盘</button></div>';
    $('#emptyCreate').onclick = openModal;
    return;
  }
  let msgs = '';
  let prevDay = '';
  for (const m of lead.messages) {
    const label = dayLabel(m.at);
    if (label !== prevDay) {
      msgs += `<div class="day-sep">${label}</div>`;
      prevDay = label;
    }
    msgs += `<div class="msg ${m.from === 'us' ? 'us' : 'them'}">${esc(m.text)}<time>${esc(m.channel||'')} ${fmtTime(m.at)}</time></div>`;
  }

  const run = lead.lastRun;
  const cached = JSON.parse(localStorage.getItem('tradepilot-draft-'+lead.id) || 'null');
  const draftVal = cached?.value ?? lead.editedDraft ?? (run && !run.sent ? (run.pricingVersion===3 ? run.draft : runAgent(lead).draft) : '');
  const hint = run ? (run.sent ? '回复已登记' : `已生成 · ${countWords(run.draft)} 词 · 待发送`) : '尚未生成';
  const stage = STAGES[lead.stage] || STAGES.inquiry;

  el.innerHTML = `
    <header class="convo-head">
      <div class="wa-avatar">${esc(initials(lead.name))}</div>
      <div class="convo-id">
        <h2>${esc(lead.name)}</h2>
        <p>${esc(lead.company || '—')} · ${esc(lead.country || '')}</p>
      </div>
      <div class="convo-meta"><button class="btn btn-ghost btn-sm" id="editContact">资料与跟进</button>
        ${lead.demo ? '<span class="chip chip-demo">演示</span>' : ''}
        <span class="chip">${esc(resolveDestination(lead).port || '目的港待确认')}</span>
        <span class="chip chip-stage" data-stage="${lead.stage}">${stage.cn}</span>
      </div>
    </header>
    <div class="msgs" id="msgs">${msgs || '<div class="day-sep">还没有消息</div>'}</div>
    <div class="composer">
      <div class="composer-head"><span>AI 回复草稿</span><span class="hint mono" id="draftHint">${hint}</span></div>
      <div class="language-tools"><label>草稿语言 <select id="replyLang">${options([['','自动识别'],['EN','英语'],['ZH','中文'],['ES','西语'],['RU','俄语'],['AR','阿语']],lead.replyLanguage||'')}</select></label><label><input id="bilingual" type="checkbox" ${lead.bilingual?'checked':''}> 附中文对照</label></div><textarea dir="auto" class="draft" id="draft"  rows="6" placeholder="点击「生成 AI 草稿」，Agent 会基于价格库起草回复；也可以直接手写…">${esc(draftVal)}</textarea>
      <div class="composer-actions">
        <button class="btn btn-ghost" id="btnIncoming">登记客户来信</button><button class="btn btn-ghost" id="btnRun">${run && !run.sent ? '重新生成' : '生成 AI 草稿'}</button>
        <button class="btn btn-primary" id="btnSend">登记销售回复</button>
      </div>
    </div>`;

  const msgsEl = $('#msgs');
  if (msgsEl) {
    const toBottom = () => { msgsEl.scrollTop = msgsEl.scrollHeight; };
    toBottom();
    requestAnimationFrame(toBottom);
  }
  $('#draft').oninput = event => {
    localStorage.setItem('tradepilot-draft-'+lead.id,JSON.stringify({value:event.target.value,revision}));
  };
  const languageChange=()=>{
    if ($('#draft').value.trim() && !confirm('按所选语言重新生成草稿？')) { renderConvo();return; }
    lead.replyLanguage=$('#replyLang').value;lead.bilingual=$('#bilingual').checked;runForLead(lead);
  };
  $('#replyLang').onchange=languageChange;$('#bilingual').onchange=languageChange;
  $('#btnIncoming').onclick = () => incoming(lead);
  $('#editContact').onclick = () => editLead(lead);
  $('#btnRun').addEventListener('click', () => runForLead(lead, { animate: true }));
  $('#btnSend').addEventListener('click', () => sendDraft(lead));
}

function renderAgent(animate) {
  const lead = currentLead();
  const el = $('#agentPanel');
  if (!lead) { el.innerHTML = '<div class="agent-head"><b>询盘分析</b></div><div class="agent-empty">选择客户后查看车型、数量和报价依据。</div>'; return; }
  const run = lead?.lastRun ? runAgent(lead) : null;
  el.innerHTML = `
    <div class="agent-head">
      <div>
        <div class="agent-title">询盘分析</div>
        <div class="agent-sub">意图识别 · 车型匹配 · 报价核对</div>
      </div>
      <button class="icon-btn" id="btnRerun" title="重新运行 Agent" aria-label="重新运行 Agent">⟳</button>
    </div>
    <div class="agent-body" id="agentBody">
      ${run ? agentRunHTML(run, animate) : `
        <div class="agent-empty">
          <b>Agent 尚未运行</b>
          将读取该客户的 WhatsApp 消息，识别意图、检索价格库，并给出可审计的回复草稿。
          <button class="btn btn-primary btn-sm" id="btnEmptyRun">运行 Agent</button>
        </div>`}
    </div>
    <div class="agent-foot">本地规则分析 · 回复需人工核对</div>`;

  $('#btnRerun')?.addEventListener('click', () => { if (lead) runForLead(lead, { animate: true }); });
  $('#btnEmptyRun')?.addEventListener('click', () => { if (lead) runForLead(lead, { animate: true }); });
}

function agentRunHTML(run, animate) {
  return `
    <div class="steps${animate ? '' : ' no-anim'}">
      ${run.steps.map((s, i) => `
        <section class="step${s.status ? ' is-' + s.status : ''}" style="--i:${i}">
          <span class="node"></span>
          <div class="step-head"><b>${s.title}</b><span class="step-num">${s.num}</span><time>${s.t}</time></div>
          <div class="step-body">
            ${s.html}
            ${s.chips ? `<div class="chips">${s.chips}</div>` : ''}
          </div>
        </section>`).join('')}
    </div>
    <div class="run-meta"><span>耗时 ${run.elapsed}s · 6 步 · 0 外部调用</span><span>${fmtDate(run.at)} ${fmtTime(run.at)}</span></div>`;
}

function renderPipeline() {
  const el = $('#pipeline');
  el.innerHTML = Object.entries(STAGES).map(([key, st]) => {
    const leads = state.leads.filter((l) => l.stage === key);
    const sum = leads.reduce((s, l) => s + leadValue(l), 0);
    return `
      <section class="pcol" data-stage="${key}">
        <header class="pcol-head">
          <span class="pcol-dot"></span><h3>${st.cn}</h3>
          <span class="pcol-count">${leads.length}</span>
          <span class="pcol-sum">${sum ? '$' + money(sum) : '—'}</span>
        </header>
        <div class="pcol-body">
          ${leads.map(leadCardHTML).join('') || '<div class="pcol-empty">暂无</div>'}
        </div>
      </section>`;
  }).join('');

  $$('.pcard', el).forEach((card) => {
    card.addEventListener('click', (e) => {
      if (e.target.closest('[data-advance]')) return;
      openLead(card.dataset.id);
    });
  });
  $$('[data-advance]', el).forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      advanceLead(btn.dataset.advance);
    });
  });
}

function leadCardHTML(lead) {
  const last = lastThemMessage(lead);
  const intent = searchEntry(lead).intent;
  const val = leadValue(lead);
  const next = STAGES[lead.stage]?.next;
  return `
    <article class="pcard" data-id="${esc(lead.id)}">
      <div class="pcard-top"><b>${esc(lead.company || lead.name)}</b><span class="flag">${esc(countryShort(lead.country))}</span></div>
      <div class="pcard-sub">${esc(lead.name)}${lead.port ? ' · ' + esc(lead.port) : ''}</div>
      <div class="pcard-mid">
        <span class="chip chip-intent" data-intent="${intent.key}">${intent.cn}</span>
        <span class="chip">${lead.messages.length} 条消息</span>
        <span class="chip">${esc(lead.owner || '未分配')}</span>
        ${lead.demo ? '<span class="chip chip-demo">演示</span>' : ''}
        ${val ? `<span class="pcard-val">$${money(val)}</span>` : ''}
      </div>
      <div class="pcard-foot">
        <time>${last ? timeAgo(last.at) : ''}</time>
        ${!next
          ? '<span class="chip chip-stage" data-stage="won">已签约</span>'
          : next.to === 'won' && !isManager()
            ? '<span class="chip">待经理签约</span>'
            : `<button class="btn btn-ghost btn-sm" data-advance="${esc(lead.id)}">${next.label}</button>`}
      </div>
    </article>`;
}

function renderProducts() {
  $('#addProduct').hidden=!isManager();
  $('#addProduct').onclick=newProduct;
  $('#exportProducts').onclick=exportProducts;
  const table = $('#productTable');
  table.innerHTML = `
    <thead><tr>
      <th>车型</th><th>类型</th><th>规格</th><th>FOB USD</th><th>MOQ</th><th>40HQ</th><th>交期</th><th>HS 编码</th><th>状态</th>
    </tr></thead>
    <tbody>
      ${state.products.map((p) => `
        <tr data-id="${esc(p.id)}">
          <td class="name-cell"><input data-k="name" value="${esc(p.name)}"><span class="cn">${esc(p.cn)}</span></td>
          <td><input data-k="type" value="${esc(p.type)}"></td>
          <td><input data-k="spec" value="${esc(p.spec)}"></td>
          <td><input class="num" data-k="fob" type="number" min="0" value="${p.fob}"></td>
          <td><input class="num" data-k="moq" type="number" min="1" value="${p.moq}"></td>
          <td><input class="num" data-k="per40" type="number" min="1" value="${p.per40}"></td>
          <td><input class="num" data-k="leadDays" type="number" min="1" value="${p.leadDays}"></td>
          <td><input data-k="hs" value="${esc(p.hs)}"></td><td><select aria-label="车型状态" ${isManager()?'':'disabled'}><option value="active">在售</option><option value="inactive" ${p.active===false?'selected':''}>停用</option></select></td>
        </tr>`).join('')}
    </tbody>`;
  if (!isManager()) $$('#productTable input').forEach((input) => { input.disabled = true; });
}

/* ---------------- 报价 ---------------- */

function defaultForLead(lead) {
  const text = lead.messages.map((m) => m.text).join(' ');
  const m = matchProduct(text);
  const qty = extractQty(text) || (m.product ? m.product.moq : 1);
  const incoming = lead.messages.filter(m => m.from === 'them').slice(-3);
  const {port, portInfo} = resolveDestination(lead, incoming.map(m => m.text).join(' '));
  return {
    productId: m.product ? m.product.id : null,
    qty,
    port,
    incoterm: portInfo ? 'CIF' : 'FOB',
  };
}

function refreshHistory(kind, leadId) {
  const select = $('#' + kind + 'History');
  const rows = (kind === 'quote' ? state.quotes : state.contracts).filter(row => row.leadId === leadId).reverse();
  select.replaceChildren(new Option(rows.length ? '选择已保存的单据' : '暂无单据', ''));
  rows.forEach(row => select.add(new Option(row.no + (row.voided ? '（作废）' : '') + ' · USD ' + money(row.total ?? row.amount), row.no)));
  select.disabled = !rows.length;
  select.onchange = () => {
    const row = rows.find(item => item.no === select.value);
    if (!row) { if (kind === 'quote') previewQuote(); else applyContractDefaults(); return; }
    if (kind === 'quote') renderQuoteDoc(row, leadById(leadId), productById(row.productId));
    else if (row.snapshot) renderContractDoc(row.snapshot);
    else $('#contractPreview').textContent = row.no + ' · 旧版合同仅保存摘要 · USD ' + money(row.amount);
  };
}

function fillQuoteForm(prefillLeadId) {
  const leadSel = $('#qLead');
  const prodSel = $('#qProduct');
  const prevLead = prefillLeadId || leadSel.value || ui.leadId;
  leadSel.innerHTML = state.leads.map((l) =>
    `<option value="${esc(l.id)}">${esc(l.company || l.name)} · ${esc(countryShort(l.country) || '')}</option>`).join('');
  if (prevLead) leadSel.value = prevLead;
  prodSel.innerHTML = state.products.filter(p=>p.active!==false).map((p) =>
    `<option value="${esc(p.id)}">${esc(p.name)} · USD ${money(p.fob)}</option>`).join('');
  applyLeadDefaults(leadById(leadSel.value));
}

function applyLeadDefaults(lead) {
  refreshHistory('quote', lead?.id);
  if (!lead) return;
  $('#extraLines').replaceChildren();
  const days = company().validDays;
  if (!Array.from($('#qValid').options).some(o=>Number(o.value)===days)) $('#qValid').add(new Option(days,days));
  $('#qValid').value=String(days);
  $('#qFreight').value = '';
  $('#qMode').value='40HQ';$('#qLoading').value='';
  const d = defaultForLead(lead);
  if (d.productId) $('#qProduct').value = d.productId;
  $('#qPort').value = d.port || '';
  $('#qQty').value = Math.max(1, d.qty);
  $('#qIncoterm').value = d.incoterm;
  refreshQuoteApprovals();
}

function buildQuoteFromForm(no) {
  const lead = leadById($('#qLead').value);
  const product = productById($('#qProduct').value);
  if (!lead || !product || product.active===false) throw Error('请先选择客户和在售车型');
  const qty = Number($('#qQty').value);
  const incoterm = $('#qIncoterm').value;
  const port = $('#qPort').value.trim();
  if (destinationCountries.has(normalize(port)) && !findPort(port)) throw Error('请填写具体目的港，当前填写的是国家或地区');
  const validDays = Number($('#qValid').value);
  const todayDate = new Date().toLocaleDateString('sv-SE');
  const items = [
    [product, qty, $('#qApproval')?.value || ''],
    ...$$('#extraLines .line-edit').map((row) => [
      productById(row.querySelector('.line-product')?.value || row.querySelector('select')?.value),
      Number(row.querySelector('input').value),
      row.querySelector('.line-approval')?.value || '',
    ]),
  ];
  if (items.some(([p, n]) => !p || p.active===false || !Number.isInteger(n) || n < 1 || n > 999)) throw Error('每行数量须为 1 至 999 的整数');
  const used = new Map();
  const lines = items.map(([p, n, approvalNo]) => {
    let unitFob = p.fob;
    let approvalId;
    if (approvalNo) {
      const approval = (state.approvals || []).find((a) => a.no === approvalNo);
      if (!approval || approval.status !== 'approved' || approval.leadId !== lead.id || approval.productId !== p.id) {
        throw Error('审批单不可用，请刷新后重试');
      }
      if (approval.validUntil < todayDate) throw Error('审批单已过期，请刷新后重试');
      if (approval.approvedPrice >= p.fob) throw Error('审批价已不低于当前价目表');
      if (n > approval.approvedQty) throw Error(`数量超过审批数量（${approval.approvedQty} 台）`);
      const totalQty = (used.get(approval.no) || 0) + n;
      if (totalQty > remainingApprovedQty(approval)) throw Error(`累计数量超过审批余额（剩余 ${remainingApprovedQty(approval)} 台）`);
      used.set(approval.no, totalQty);
      unitFob = approval.approvedPrice;
      approvalId = approval.no;
    }
    return { productId: p.id, productSnapshot: structuredClone(p), qty: n, unitFob, ...(approvalId ? { approvalId } : {}) };
  });
  const calc = { goods: lines.reduce((n, i) => n + i.qty * i.unitFob, 0), containers: items.reduce((n, [p, q]) => n + Math.ceil(q / p.per40), 0) };
  const freight = incoterm === 'FOB' ? 0 : Number($('#qFreight').value);
  if (incoterm !== 'FOB' && (!port || !$('#qFreight').value.trim() || freight < 0 || !Number.isSafeInteger(freight))) throw Error('请填写目的地及已核实运输费用');
  const insurance = incoterm === 'CIF' ? Math.round((calc.goods + freight) * 0.003) : 0;
  const total = calc.goods + freight + insurance;

  return {
    q: {
      no, lines, companySettings:company(),freightVerified:incoterm!=='FOB',leadId:lead.id, productId:product.id, qty, incoterm, port, validDays,
      unitFob: lines[0].unitFob, freight, insurance, subtotal: calc.goods, total,
      shippingMode:$('#qMode').value, loadingNote:$('#qLoading').value.trim(), containers: $('#qMode').value==='40HQ'?calc.containers:null, createdAt: new Date().toISOString(),
    },
    lead, product,
  };
}

function previewQuote() {
  $('#quoteHistory').value = '';
  const needsFreight = $('#qIncoterm').value !== 'FOB';
  $('#qFreight').disabled = !needsFreight;
  $('#qFreight').required = needsFreight;
  try {
    const { q, lead, product } = buildQuoteFromForm('PI-DRAFT');
    renderQuoteDoc(q, lead, product, { draft: true });
  } catch (e) {
    $('#quotePreview').innerHTML = '<div class="empty-doc"><b>报价预览</b>'+esc(e.message)+'</div>';
  }
}

function renderQuoteDoc(q, lead, product, opts = {}) {
  const wrap = $('#quotePreview');
  const approvalRefs = [...new Set((q.lines || []).map((i) => i.approvalId).filter(Boolean))];
  wrap.innerHTML = `
    <div class="doc-toolbar">
      <span class="tag">${opts.draft ? '草稿预览 · 未保存' : 'PROFORMA INVOICE · ' + esc(q.no)}${approvalRefs.length ? ' · 审批 ' + approvalRefs.map((no) => esc(no)).join(' / ') : ''}</span>
      <div class="actions">
        <button class="btn btn-ghost btn-sm" id="btnPrintQuote">打印</button>
        <button class="btn btn-primary btn-sm" id="btnSendQuote" ${opts.draft ? 'disabled' : ''}>登记报价跟进</button>
      </div>
    </div>
    ${quoteDocHTML(q, q.buyerSnapshot || lead, q.productSnapshot || product)}`;

  $('#btnPrintQuote').addEventListener('click', () => window.print());
  if (!opts.draft) {
    archiveButton(wrap.querySelector('.actions'),'quotes',q.no);
    voidButton(wrap.querySelector('.actions'),'quotes',q);
    $('#btnSendQuote').disabled = !!q.sentAt || !!q.voided;
    $('#btnSendQuote').textContent = q.sentAt ? '已发送 · '+q.channel+' · '+fmtDate(q.sentAt) : '登记实际发送';
    $('#btnSendQuote').onclick = () => registerSend(q,lead);
  }
}

function quoteDocHTML(q, lead, product) {
  const date = fmtDate(q.createdAt);
  const validUntil = fmtDate(addDays(q.createdAt, q.validDays));
  const showFreight = q.incoterm !== 'FOB';
  const showInsurance = q.incoterm === 'CIF';
  return `
    <article class="doc" aria-label="形式发票">
      <header class="doc-head">
        <div class="doc-brand">
          <div class="doc-logo">IM</div>
          <div><b>${esc(q.companySettings?.seller || '佛山市玫墨贸易有限公司')}</b><span>${esc(q.companySettings?.address || '')}</span></div>
        </div>
        <div class="doc-title"><h2>PROFORMA INVOICE</h2><span>形式发票</span></div>
      </header>

      <div class="doc-meta">
        <div><span>Invoice No.</span><b class="mono">${esc(q.no)}</b></div>
        <div><span>Date</span><b class="mono">${date}</b></div>
        <div><span>Valid until</span><b class="mono">${validUntil}</b></div>
        <div><span>Incoterm</span><b>${esc(q.incoterm)} ${esc(q.port || '—')}</b></div>
      </div>

      <div class="doc-parties">
        <div><span>BUYER 买方</span><b>${esc(lead.company || lead.name)}</b><p>${esc(lead.name)}${lead.country ? ' · ' + esc(lead.country) : ''}</p><p>${esc([lead.address,lead.tax,lead.email,lead.phone].filter(Boolean).join(' · '))}</p></div>
        <div><span>SELLER 卖方</span><b>${esc(q.companySettings?.seller || '佛山市玫墨贸易有限公司')}</b><p>${esc(q.companySettings?.address || '')}</p></div>
      </div>

      <table class="doc-table">
        <thead><tr><th>#</th><th>Description 品名</th><th>HS Code</th><th class="num">Qty</th><th class="num">Unit Price</th><th class="num">Amount</th></tr></thead>
        <tbody>
${q.lines ? lineRows(q) : `          <tr>
            <td>1</td>
            <td><b>${esc(product.name)}</b><span>${esc(product.type)} · ${esc(product.spec)}</span></td>
            <td class="mono">${esc(product.hs)}</td>
            <td class="num">${q.qty}</td>
            <td class="num mono">USD ${money(q.unitFob)}</td>
            <td class="num mono">USD ${money(q.subtotal)}</td>
          </tr>`}
        </tbody>
      </table>

      <div class="doc-totals">
        <div><span>Subtotal (FOB)</span><span class="mono">USD ${money(q.subtotal)}</span></div>
        ${showFreight ? `<div><span>Freight (${esc(q.shippingMode || '40HQ')})</span><span class="mono">USD ${money(q.freight)}</span></div>` : ''}
        ${showInsurance ? `<div><span>Insurance (0.3%)</span><span class="mono">USD ${money(q.insurance)}</span></div>` : ''}
        <div class="grand"><span>TOTAL ${esc(q.incoterm)}</span><b>USD ${money(q.total)}</b></div>
      </div>

      <div class="doc-terms">
        <div><span>运输与装载</span>${esc(q.shippingMode && q.shippingMode!=='40HQ' ? q.shippingMode : q.containers+' × 40HQ')}${q.loadingNote?' · '+esc(q.loadingNote):''}</div>
        <div><span>付款</span>${esc(q.companySettings?.payment || '30% T/T deposit, balance against B/L copy')}</div>
        <div><span>交期</span>${q.lines ? Math.max(...q.lines.map(i=>i.productSnapshot.leadDays)) : product.leadDays} days after deposit</div>
        <div><span>时效</span>Price valid ${q.validDays} days from invoice date</div>
      </div>

      <div class="doc-foot">
        <p>This proforma invoice is for reference only; the signed sales contract prevails.<br>${esc(q.companySettings?.bank || '旧版单据未记录收款资料')}</p>
        <div class="stamp" hidden><span>${esc(q.companySettings?.seller || '佛山市玫墨贸易有限公司')}</span><em>IN MORE TRADING</em></div>
      </div>
    </article>`;
}

/* ---------------- 合同 ---------------- */

function contractData(lead) {
  const q=state.quotes.find(row=>row.leadId===lead.id && row.no===$('#cQuote').value && row.sentAt);
  const product=q?.productSnapshot || productById(q?.productId);
  return {q,product,qty:q?.qty,unit:q?.unitFob,amount:q?.total,port:q?.port,pay:q?.companySettings?.payment,buyer:q?.buyerSnapshot?.company || q?.buyerSnapshot?.name,incoterm:q?.incoterm,lead};
}

function fillContractForm(prefillLeadId) {
  const sel = $('#cLead');
  const prev = prefillLeadId || sel.value || ui.contractLeadId
    || state.leads.find((l) => l.stage === 'won')?.id || state.leads[0]?.id;
  sel.innerHTML = state.leads.map((l) =>
    `<option value="${esc(l.id)}">${esc(l.company || l.name)} · ${STAGES[l.stage].cn}</option>`).join('');
  if (prev) sel.value = prev;
  ui.contractLeadId = sel.value;
  applyContractDefaults();
}

function applyContractDefaults(keepSelection=false) {
  const lead = leadById($('#cLead').value);
  refreshHistory('contract', lead?.id);
  if (!lead) { $('#contractPreview').textContent = '请先新建询盘并生成报价。'; return; }
  const sel=$('#cQuote');
  const prev=keepSelection ? sel.value : '';
  const contracted=new Set(state.contracts.filter(c=>!c.voided).map(c=>c.snapshot?.q?.no));
  const rows=state.quotes.filter(q=>q.leadId===lead.id && !q.voided && q.sentAt && q.companySettings && !contracted.has(q.no)
    && new Date(Date.parse(q.createdAt)+q.validDays*86400000).toLocaleDateString('sv-SE')>=localDate()).reverse();
  sel.innerHTML=options(rows.map(q=>[q.no,q.no+' · USD '+money(q.total)]),prev);
  const data=contractData(lead);
  $('#cBuyer').value=data.buyer||'';
  $('#cPort').value=data.port||'';
  $('#cPay').value=data.pay||'';
  renderContractDoc(data, { draft: true });
}

function renderContractDoc(d, opts = {}) {
  const wrap = $('#contractPreview');
  if (!d.q || !d.product) {
    wrap.innerHTML = '<div class="empty-doc"><b>暂无可签约报价</b>请选择已登记发送、仍在有效期内且尚未生成有效合同的报价。</div>';
    return;
  }
  const date = fmtDate(new Date());
  wrap.innerHTML = `
    <div class="doc-toolbar">
      <span class="tag">${opts.draft ? '合同预览 · 未保存' : 'SALES CONTRACT · ' + esc(d.no)}</span>
      <div class="actions"><button class="btn btn-ghost btn-sm" id="btnPrintContract">打印合同</button></div>
    </div>
    ${contractDocHTML(d, opts)}
  `;
  if (!opts.draft) {
    archiveButton(wrap.querySelector('.actions'),'contracts',d.no);
    voidButton(wrap.querySelector('.actions'),'contracts',state.contracts.find(c=>c.no===d.no));
    const signed=state.leads.find(l=>l.signedContractNo===d.no && l.signature);
    if (signed) {
      showFulfillment(wrap,signed);
      const a=document.createElement('a');a.className='btn btn-ghost';a.textContent=signed.signature.signer+' · '+signed.signature.date+' · 下载签署件';a.download=signed.signature.filename;a.href=apiRoot+'/file?kind=signature&no='+encodeURIComponent(d.no);wrap.querySelector('.actions').append(a);
    }
  }
  $('#btnPrintContract').addEventListener('click', () => window.print());
}

function contractDocHTML(d, opts) {
  const date = fmtDate(d.createdAt || new Date());
  return `
    <article class="doc" aria-label="销售合同">
      <header class="doc-head">
        <div class="doc-brand">
          <div class="doc-logo">IM</div>
          <div><b>${esc(d.q.companySettings?.seller || '佛山市玫墨贸易有限公司')}</b><span>${esc(d.q.companySettings?.address || '')}</span></div>
        </div>
        <div class="doc-title"><h2>SALES CONTRACT</h2><span>销售合同</span></div>
      </header>

      <div class="doc-meta">
        <div><span>Contract No.</span><b class="mono">${esc(opts.draft ? 'IM-SC-DRAFT' : (d.no || 'IM-SC-DRAFT'))}</b></div>
        <div><span>Date</span><b class="mono">${date}</b></div>
        <div><span>Incoterm</span><b>${esc(d.incoterm)} ${esc(d.port || '—')}</b></div>
        <div><span>Payment</span><b class="pay">${esc(d.pay)}</b></div>
      </div>

      <div class="doc-parties">
        <div><span>THE SELLER 卖方</span><b>${esc(d.q.companySettings?.seller || '佛山市玫墨贸易有限公司')}</b><p>${esc(d.q.companySettings?.address || '')}</p></div>
        <div><span>THE BUYER 买方</span><b>${esc(d.buyer)}</b><p>${esc(d.q?.buyerSnapshot?.country || d.lead.country || '')}</p><p>${esc([d.q?.buyerSnapshot?.address,d.q?.buyerSnapshot?.tax].filter(Boolean).join(' · '))}</p></div>
      </div>

      <table class="doc-table">
        <thead><tr><th>#</th><th>Description 品名</th><th>HS Code</th><th class="num">Qty</th><th class="num">Unit Price</th><th class="num">Amount</th></tr></thead>
        <tbody>
${d.q.lines ? lineRows(d.q) : `          <tr>
            <td>1</td>
            <td><b>${esc(d.product.name)}</b><span>${esc(d.product.type)} · ${esc(d.product.spec)}</span></td>
            <td class="mono">${esc(d.product.hs)}</td>
            <td class="num">${d.qty}</td>
            <td class="num mono">USD ${money(d.unit)}</td>
            <td class="num mono">USD ${money(d.q.subtotal)}</td>
          </tr>`}
        </tbody>
      </table>

      <div class="doc-totals">${d.incoterm !== 'FOB' ? '<div><span>Freight</span><span>USD ' + money(d.q.freight) + '</span></div>' : ''}${d.incoterm === 'CIF' ? '<div><span>Insurance</span><span>USD ' + money(d.q.insurance) + '</span></div>' : ''}<div class="grand"><span>TOTAL CONTRACT VALUE</span><b>USD ${money(d.amount)}</b></div></div>

      <div class="doc-clauses">
        <h3>1. 品质与检验 Quality &amp; Inspection</h3>
        <p>The goods shall conform to the manufacturer's standard specification. A pre-shipment inspection by a third party (e.g. SGS) can be arranged at the Buyer's cost.</p>
        <h3>2. 装运 Shipment</h3>
        <p>Shipment from ${esc(d.q.companySettings?.loadingPort || 'Guangzhou or Shenzhen, China')} to ${esc(d.port || 'the port nominated by the Buyer')}. Partial shipment and transshipment are allowed. The transport schedule is to be confirmed upon booking.</p>
        <h3>3. 付款 Payment</h3>
        <p>${esc(d.pay)}. All bank charges outside China are for the Buyer's account.</p>
        <h3>4. 单据 Documents</h3>
        <p>Commercial invoice, packing list, bill of lading and certificate of origin, all issued in English. Additional documents requested by the Buyer are at the Buyer's cost.</p>
        <h3>5. 包装 Packing</h3>
        <p>${esc(d.q.shippingMode || '40HQ')} · ${esc(d.q.loadingNote || (d.q.shippingMode && d.q.shippingMode!=='40HQ' ? 'Loading arrangements to be confirmed before dispatch.' : 'Standard export packing with protective film; containers are sealed and photographed before departure.'))}</p>
        <h3>6. 不可抗力 Force Majeure</h3>
        <p>Neither party shall be liable for delay or failure caused by events beyond reasonable control, including but not limited to natural disasters, epidemics, war or government actions.</p>
        <h3>7. 仲裁 Arbitration</h3>
        <p>Any dispute arising from this contract shall be submitted to CIETAC Shenzhen for arbitration in accordance with its rules. The award shall be final and binding on both parties.</p>
        <h3>8. 生效 Effectiveness</h3>
        <p>This contract takes effect upon signature by both parties. Any amendment must be made in writing and signed by both parties.</p>
      </div>

      <div class="sign-grid">
        <div class="sign-box">
          <span>THE SELLER 卖方</span>
          <div class="line"><span>${esc(d.q.companySettings?.seller || '佛山市玫墨贸易有限公司')}</span><span>Date</span></div>
        </div>
        <div class="sign-box">
          <span>THE BUYER 买方</span>
          <div class="line"><span>${esc(d.buyer)}</span><span>Date</span></div>
        </div>
      </div>

      <div class="doc-foot">
        <p>Generated by 贸智销 · based on quotation ${esc(d.q?.no || '—')}.<br>Both parties confirm the terms above by signature.</p>
        <div class="stamp" hidden><span>${esc(d.q.companySettings?.seller || '佛山市玫墨贸易有限公司')}</span><em>IN MORE TRADING</em></div>
      </div>
    </article>`;
}

/* ---------------- 社媒 ---------------- */

function renderSocialForm() {
  const sel = $('#sProduct');
  if (!state.products.some(p=>p.id===ui.social.productId && p.active!==false)) ui.social.productId = state.products.find(p=>p.active!==false)?.id;
  sel.innerHTML = state.products.filter(p=>p.active!==false).map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('');
  if (productById(ui.social.productId)) sel.value = ui.social.productId;
  $$('#sPlatform button').forEach((b) => b.classList.toggle('is-on', b.dataset.val === ui.social.platform));
  $$('#sTone button').forEach((b) => b.classList.toggle('is-on', b.dataset.val === ui.social.tone));
}

function renderSocialOut() {
  const el = $('#socialOut');
  const v = ui.social.variants;
  if (!v) {
    el.innerHTML = '<div class="empty-doc"><b>还没有生成内容</b>选择车型、平台与语气，生成两版可直接发布的英文文案。</div>';
    return;
  }
  el.innerHTML = v.map((post, i) => `
    <article class="post-card">
      <div class="post-head">
        <span class="platform">${esc(ui.social.platform)}</span>
        <span class="variant">${esc(post.label)}</span>
        <button class="btn btn-ghost btn-sm" data-copy="${i}">复制</button>
      </div>
      <div class="post-body">${esc(post.text)}</div>
      <div class="post-foot">
        <span>${post.text.length} characters</span>
        <span>${(post.text.match(/#\w+/g) || []).length} hashtags</span>
        <span>${countWords(post.text)} words</span>
      </div>
    </article>`).join('');

  $$('[data-copy]', el).forEach((btn) => btn.addEventListener('click', async () => {
    const post = v[+btn.dataset.copy];
    try {
      await navigator.clipboard.writeText(post.text);
      toast('文案已复制');
    } catch (e) {
      const ta = document.createElement('textarea');
      ta.value = post.text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      toast('文案已复制');
    }
  }));
}

function socialPosts(product, platform, tone) {
  const price = money(product.fob);
  const tag = String(product.name).split(' ')[0].toLowerCase();
  const specs = product.spec;
  const per = product.per40;
  const lead = product.leadDays;
  const moq = product.moq;
  const name = product.name;

  const hashtags = {
    instagram: `#${tag} #carExport #ChinaCars #AutoTrade #MadeInChina`,
    linkedin: `#automotive #export #supplychain #china #${tag}`,
    tiktok: `#${tag} #carsoftiktok #export #china #newcars`,
  }[platform];

  let primary = '';
  if (platform === 'instagram') {
    if (tone === 'pro') {
      primary = `${new Date().getFullYear()} ${name} — export-ready from Foshan.\n\n${product.type} · ${specs}\nFOB Guangzhou from USD ${price} / unit\n${per} units per 40HQ · ${lead}-day lead time · full export documents\n\nTell us your destination port for a CIF quotation.\n\n${hashtags}`;
    } else if (tone === 'hype') {
      primary = `🚢 ${name} is moving.\n\n⚡ ${specs}\n💰 FOB from USD ${price}\n📦 ${per} units per 40HQ\n🌍 Shipping worldwide from Foshan\n\nDM "PRICE" for the dealer sheet.\n\n${hashtags}`;
    } else {
      primary = `Dealer allocation open — ${name}\n\n· FOB Guangzhou: USD ${price} / unit\n· MOQ ${moq} units · 40HQ loads ${per}\n· ${lead} days production + full export docs\n· Stable monthly supply, mixed models allowed\n\nMessage us for the full price list.\n\n${hashtags}`;
    }
  } else if (platform === 'linkedin') {
    if (tone === 'pro') {
      primary = `We are shipping another batch of ${name} from Foshan this month.\n\n${product.type} · ${specs}\n\n• FOB Guangzhou from USD ${price} per unit\n• ${per} units per 40HQ · ${lead}-day lead time\n• MOQ ${moq} units, mixed-model consolidation possible\n\nIf you distribute vehicles in your market, message me for CIF pricing to your port and our dealer terms.\n\n${hashtags}`;
    } else if (tone === 'hype') {
      primary = `Shipping season is here 🚢\n\n${name} is one of our fastest-moving models this quarter — ${specs}, from USD ${price} FOB Foshan.\n\n${per} units fit in a 40HQ, and we handle documents, inspection and booking end to end.\n\nDM for the current allocation. ${hashtags}`;
    } else {
      primary = `Distributors: a margin car for your ${new Date().getFullYear()} lineup.\n\n${name} — ${specs}.\n\n• From USD ${price} FOB, MOQ ${moq}\n• ${per} units per 40HQ\n• Consistent monthly allocation from our Foshan office\n• Full export documentation included\n\nAsk me for the dealer price list and landed-cost estimate for your port.\n\n${hashtags}`;
    }
  } else {
    if (tone === 'pro') {
      primary = `${name} — POV: your next fleet car 👀\n\n${specs}\nFOB from USD ${price}\n${per} per 40HQ 🚢\nBooking now from Foshan, China.\n\n${hashtags}`;
    } else if (tone === 'hype') {
      primary = `This is what USD ${price} gets you 👇\n\n${name}\n⚡ ${specs}\n📦 ${per} units per container\n\nStop overpaying. DM "PRICE".\n\n${hashtags}`;
    } else {
      primary = `Dealers 🇨🇳→🌍\n\n${name} at USD ${price} FOB.\n${per} per 40HQ, MOQ ${moq}.\nWe handle the export, you handle the market.\n\nDM for the sheet.\n\n${hashtags}`;
    }
  }

  const short = {
    instagram: `New batch: ${name}.\nFrom USD ${price} FOB Foshan.\n${per} units per 40HQ — DM for the price sheet.\n\n${hashtags}`,
    linkedin: `${name} — ${specs}. FOB from USD ${price}, ${per} units per 40HQ. DM for CIF pricing to your port.\n\n${hashtags}`,
    tiktok: `${name} at USD ${price} FOB 😮 ${per} per container. DM PRICE.\n\n${hashtags}`,
  }[platform];

  return [
    { label: '主文案', text: primary },
    { label: '短版', text: short },
  ];
}

/* ---------------- 交互 ---------------- */

function selectLead(id) {
  ui.leadId = id;
  ui.runToken++;
  renderLeadList();
  renderConvo();
  renderAgent(false);
}

function openLead(id) {
  switchView('inbox');
  selectLead(id);
}

function switchView(view) {
  ui.view = view;
  $$('.nav-item').forEach((b) => b.classList.toggle('is-active', b.dataset.view === view));
  $$('.view').forEach((v) => v.classList.toggle('is-active', v.id === 'view-' + view));
  const meta = VIEW_META[view] || VIEW_META.inbox;
  $('#viewTitle').textContent = meta.title;
  $('#viewSub').textContent = meta.sub;

  if (view === 'inbox') { renderLeadList(); renderConvo(); renderAgent(false); }
  if (view === 'today') renderToday();
  if (view === 'approvals') renderApprovals();
  if (view === 'settings') renderSettings();
  if (view === 'pipeline') renderPipeline();
  if (view === 'quote') { fillQuoteForm(); previewQuote(); }
  if (view === 'products') renderProducts();
  if (view === 'contract') fillContractForm();
  if (view === 'social') { renderSocialForm(); renderSocialOut(); }
}

function runForLead(lead, opts = {}) {
  ++ui.runToken;
  const run = runAgent(lead);
  localStorage.removeItem('tradepilot-draft-'+lead.id);
  delete lead.editedDraft;
  lead.lastRun = run;
  save();

  renderConvo();
  renderAgent(Boolean(opts.animate));
  renderLeadList();
  renderChrome();
  renderPipeline();
}

async function sendDraft(lead) {
  const ta = $('#draft');
  const text = ta ? ta.value.trim() : '';
  if (!text) { toast('草稿为空：先生成或输入回复内容'); return; }

  lead.messages.push({ id: uid(), from: 'us', text, at: new Date().toISOString() });
  localStorage.removeItem('tradepilot-draft-'+lead.id);
  delete lead.editedDraft;
  if (lead.lastRun) lead.lastRun.sent = true;
  if(!await save())return;
  renderLeadList();
  renderConvo();
  renderAgent(false);
  renderChrome();
  renderPipeline();
  toast('销售回复已记入台账');
}

async function advanceLead(id) {
  const lead = leadById(id);
  if (!lead) return;
  const next = STAGES[lead.stage]?.next;
  if (!next) return;
  if (next.to === 'won' && !isManager()) { toast('签约需经理或管理员确认'); return; }
  if (next.to === 'quoted') {ui.leadId=id;switchView('quote');fillQuoteForm(id);previewQuote();toast('请选取已保存的报价并登记实际发送');return;}
  if (next.to === 'won') {signContract(lead);return;}
  if (!state.quotes.some(q=>q.leadId===id && !q.voided && q.sentAt)) {toast('请在报价中心登记实际发送');return;}
  lead.stage = next.to;
  if(!await save())return;
  renderPipeline();
  renderChrome();
  renderLeadList();
  toast(`已推进到「${STAGES[next.to].cn}」`);
}

/* ---------------- 初始化 ---------------- */

function openModal() {
  $('#modal').hidden = false;
  setTimeout(() => $('#newLeadForm [name="name"]')?.focus(), 30);
}

function closeModal() {
  $('#modal').hidden = true;
  $('#newLeadForm').reset();
}

function renderAll() {
  renderChrome();
  renderLeadList();
  renderConvo();
  renderAgent(false);
  renderPipeline();
  renderProducts();
  renderSocialForm();
  renderSocialOut();
}

function bindStatic() {
  $$('.nav-item').forEach((btn) => btn.addEventListener('click', () => switchView(btn.dataset.view)));
  $('#railToggle')?.addEventListener('click', () => {
    const app = document.querySelector('.app');
    const collapsed = !app.classList.contains('rail-collapsed');
    app.classList.toggle('rail-collapsed', collapsed);
    localStorage.setItem('tradepilot-rail-collapsed', collapsed ? '1' : '0');
    const button = $('#railToggle');
    if (button) {
      button.setAttribute('aria-expanded', String(!collapsed));
      button.title = collapsed ? '展开侧栏' : '折叠侧栏';
    }
  });
  $('#userChip')?.addEventListener('click', () => openPasswordDialog(false));
  $('#btnLogout')?.addEventListener('click', logout);
  $('#btnReloadWorkspace')?.addEventListener('click', syncWorkspace);

  for (const [value, item] of Object.entries(STAGES)) $('#leadStage').add(new Option(item.cn, value));
  let searchTimer;
  $('#leadSearch').oninput = ()=>{clearTimeout(searchTimer);searchTimer=setTimeout(renderLeadList,175);};
  $('#leadStage').onchange = renderLeadList;
  $('#btnNewLead').addEventListener('click', openModal);
  $('#modalClose').addEventListener('click', closeModal);
  $('#modalCancel').addEventListener('click', closeModal);
  $('#modal').addEventListener('click', (e) => { if (e.target === $('#modal')) closeModal(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#modal').hidden) closeModal(); });

  $('#newLeadForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    if (['name','country','text'].some(k => !String(f.get(k) || '').trim())) { toast('请填写客户姓名、国家和询盘正文'); return; }
    const ownerId = isManager() ? (String(f.get('ownerId') || '') || currentUser.id) : currentUser.id;
    const owner = ownerOptions.find((u) => u.id === ownerId)?.name || currentUser.name;
    const lead = {
      ...Object.fromEntries(contacts.map(([k])=>[k,String(f.get(k)||'').trim()])),
      ownerId,
      owner,
      id: 'L-' + uid(),
      name: String(f.get('name') || '').trim() || 'New Buyer',
      company: String(f.get('company') || '').trim(),
      country: String(f.get('country') || '').trim() || 'Unknown',
      port: String(f.get('port') || '').trim(),
      stage: 'inquiry',
      createdAt: new Date().toISOString(),
      messages: [{ id: uid(), from: 'them', text: String(f.get('text') || '').trim(), at: new Date().toISOString() }],
      lastRun: null,
    };
    $('#leadSearch').value = ''; $('#leadStage').value = '';
    state.leads.unshift(lead);
    ui.leadId = lead.id;
    if(!await save())return;
    closeModal();
    switchView('inbox');
    renderAll();
    toast('询盘已创建 · Agent 开始分析');
    setTimeout(() => { if (ui.leadId === lead.id) runForLead(lead, { animate: true }); }, 350);
  });

  // quote form
  $('#qLead').addEventListener('change', () => {
    applyLeadDefaults(leadById($('#qLead').value));
    previewQuote();
  });
  $('#quoteForm').addEventListener('input', e => { if (e.target.id !== 'quoteHistory') previewQuote(); });
  $('#quoteForm').addEventListener('change', e => {
    if (e.target.id === 'quoteHistory') return;
    if (e.target.id === 'qProduct' || e.target.id === 'qLead' || e.target.classList.contains('line-product')) refreshQuoteApprovals();
    previewQuote();
  });
  $('#quoteForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const lead = leadById($('#qLead').value);
    if (!lead) return;
    if (['seller','address','bank','payment'].some(k=>!company()[k]?.trim())) {toast('请先填写公司、地址、银行和付款条款'); switchView('settings');return;}
    let built;
    try {built=buildQuoteFromForm('PENDING');} catch(error){toast(error.message);return;}
    const {q,product}=built;
    q.buyerSnapshot = { name: lead.name, country: lead.country, company:lead.company,address:lead.address||'',tax:lead.tax||'',email:lead.email||'',phone:lead.phone||'' };
    q.productSnapshot = structuredClone(product);
    state.quotes.push(q);
    if(!await save('quotes',q))return;
    refreshHistory('quote', lead.id);
    $('#quoteHistory').value = q.no;
    renderQuoteDoc(q, lead, product, { draft: false });
    renderChrome(); renderLeadList(); renderPipeline();
    toast(`报价单 ${q.no} 已生成 · 总额 USD ${money(q.total)}`);
  });

  // contract form
  $('#cLead').addEventListener('change', applyContractDefaults);
  for(const selector of ['#cBuyer','#cPort','#cPay']) $(selector).readOnly=true;
  $('#contractForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const lead = leadById($('#cLead').value);
    if (!lead) return;
    const data = contractData(lead);
    if (!data.q || !data.product) { toast('该客户还没有报价车型：请先在报价中心生成报价单'); return; }
    data.no = 'PENDING';
    data.createdAt = new Date().toISOString();
    state.contracts.push({
      snapshot: { ...data, lead: {country:lead.country}, product:structuredClone(data.product) },
      id: uid(), no: data.no, leadId: lead.id, productId: data.product.id,
      qty: data.qty, amount: data.amount, port: data.port, pay: data.pay,
      createdAt: new Date().toISOString(),
    });
    if (lead.stage !== 'won') lead.stage = 'negotiating';
    if(!await save('contracts',state.contracts.at(-1)))return;
    data.no=state.contracts.at(-1).no;refreshHistory('contract', lead.id);
    $('#contractHistory').value = data.no;
    renderContractDoc(data, { draft: false });
    renderChrome(); renderLeadList(); renderPipeline();
    toast(`合同 ${data.no} 已生成 · 等待双方签署`);
  });

  // products
  $('#btnSaveProducts').addEventListener('click', async () => {
    const invalid = $$('#productTable input').find(input => !input.value.trim() || !input.checkValidity() || (input.dataset.k === 'fob' && Number(input.value) <= 0));
    if (invalid) { invalid.focus(); toast('请填写完整的产品资料，价格与数量须为正数'); return; }
    $$('#productTable tbody tr').forEach((tr) => {
      const p = productById(tr.dataset.id);
      if (!p) return;
      p.active=tr.querySelector('select').value==='active';
      $$('input', tr).forEach((inp) => {
        const k = inp.dataset.k;
        if (['fob', 'moq', 'per40', 'leadDays'].includes(k)) {
          p[k] = Math.max(k === 'fob' ? 0 : 1, parseInt(inp.value, 10) || p[k]);
        } else if (inp.value.trim()) {
          p[k] = inp.value.trim();
        }
      });
    });
    if(!await save())return;
    renderAll();
    toast('价格库已保存 · 后续回复与报价立即使用新价格');
  });
  $('#btnResetProducts').addEventListener('click', async () => {
    if (!confirm('恢复默认价格库？当前修改会丢失。')) return;
    state.products = SEED_PRODUCTS.map((p) => ({ ...p, aliases: [...p.aliases] }));
    if(!await save())return;
    renderAll();
    toast('价格库已恢复默认');
  });

  // social
  $('#sPlatform').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-val]');
    if (!b) return;
    $$('#sPlatform button').forEach((x) => x.classList.toggle('is-on', x === b));
    ui.social.platform = b.dataset.val;
  });
  $('#sTone').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-val]');
    if (!b) return;
    $$('#sTone button').forEach((x) => x.classList.toggle('is-on', x === b));
    ui.social.tone = b.dataset.val;
  });
  $('#socialForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const p = productById($('#sProduct').value);
    if (!p) return;
    ui.social.productId = p.id;
    ui.social.variants = socialPosts(p, ui.social.platform, ui.social.tone);
    renderSocialOut();
    toast('已生成 2 版文案 · 可直接复制发布');
  });


}

function init() {
  const leads = [...state.leads].sort((a, b) => lastMsgAt(b) - lastMsgAt(a));
  ui.leadId = leads[0]?.id || null;
  ui.social.productId = state.products[0]?.id || null;
  applyRailState();

  if (!appInitialized) {
    $('#newLeadForm .modal-actions').insertAdjacentHTML('beforebegin','<details><summary>联系资料与跟进安排</summary>'+contactFields({})+'</details>');
    if (isManager()) {
      const anchor = $('#newLeadForm [name="port"]')?.closest('.field-row');
      if (anchor) {
        anchor.insertAdjacentHTML('afterend', '<label class="field"><span>负责人</span><select name="ownerId">'
          + ownerOptions.map((u) => `<option value="${esc(u.id)}">${esc(u.name)} · ${ROLE_LABEL[u.role] || u.role}</option>`).join('')
          + '</select></label>');
      }
    }
    $('#addLine').onclick = addLine;
    $('#cQuote').onchange = () => applyContractDefaults(true);
    bindStatic();
    appInitialized = true;
  }
  renderProducts();
  renderSocialForm();
  renderSocialOut();
  renderChrome();
  renderLeadList();
  renderConvo();
  renderAgent(false);
  renderPipeline();

  switchView('today');
  applyRoleUI();
}

function bindAuth() {
  const form = $('#authForm');
  if (!form || form.dataset.bound) return;
  form.dataset.bound = '1';
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(form));
    const submit = $('#authSubmit');
    submit.disabled = true;
    setAuthMessage('');
    try {
      const endpoint = authMode === 'setup' ? 'setup' : 'login';
      const payload = authMode === 'setup'
        ? { username: values.username, password: values.password, name: values.name }
        : { username: values.username, password: values.password };
      const response = await apiFetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const result = await response.json();
      if (!response.ok) throw Error(result.message || '操作失败');
      await afterLogin(result.user);
    } catch (error) {
      setAuthMessage(error.message);
    } finally {
      submit.disabled = false;
    }
  });
}

window.addEventListener('beforeunload', event => { if (pending) { event.preventDefault(); event.returnValue = ''; } });
bindAuth();
boot();
