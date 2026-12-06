'use strict';
// 上线加固回归：SQLite 并发、WAL 热备、附件一致性、孤儿清理、会话密钥隔离。
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { Storage } = require('../storage');
const { commit } = require('../ledger');
const { Auth } = require('../auth');

const failures = [];
const step = (name, fn) => {
  try { fn(); console.log('ok ' + name); }
  catch (error) { failures.push({ name, error }); console.log('FAIL ' + name + ' :: ' + error.message); }
};
const tmp = (tag) => fs.mkdtempSync(path.join(os.tmpdir(), 'tradepilot-hard-' + tag + '-'));
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const PDF = 'data:application/pdf;base64,' + Buffer.from('%PDF-1.7\nhardening-test\n').toString('base64');
const blank = () => ({ products: [], leads: [], quotes: [], contracts: [], approvals: [] });

// 1. 并发写入：两个连接指向同一库，交替提交必须靠 busy_timeout 串行通过，而不是抛 SQLITE_BUSY。
step('concurrent writers serialize through busy_timeout', () => {
  const dir = tmp('concurrent');
  const a = new Storage(dir);
  const b = new Storage(dir);
  try {
    const base = { revision: 0, serials: {}, state: blank() };
    a.write(base);
    for (let i = 0; i < 40; i++) {
      const writer = i % 2 ? a : b;
      const state = { ...blank(), products: Array.from({ length: 3 }, (_, k) => ({ id: 'P-' + i + '-' + k, name: '商品' + i + k })) };
      writer.write({ revision: i + 1, serials: {}, state });
    }
    const reloaded = new Storage(dir);
    try {
      assert.equal(reloaded.load().revision, 40);
      assert.equal(reloaded.db.prepare('SELECT COUNT(*) c FROM records').get().c, 3);
    } finally { reloaded.close(); }
  } finally { a.close(); b.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

// 2. WAL 热备：VACUUM INTO 出来的一致性快照可被独立打开并复原全部记录。
step('VACUUM INTO snapshot restores on a fresh location', () => {
  const dir = tmp('vacuum');
  const store = new Storage(dir);
  try {
    const state = { ...blank(), products: [{ id: 'P-1', name: '整机' }, { id: 'P-2', name: '配件' }] };
    store.write({ revision: 7, serials: { PI: 3 }, state });
    const snapDir = tmp('snapdest');
    const snap = path.join(snapDir, 'workspace.sqlite');
    store.vacuumInto(snap);
    // 快照生成后再写一次，模拟“热备之后源库继续变化”
    store.write({ revision: 8, serials: { PI: 4 }, state: { ...state, products: [{ id: 'P-1', name: '整机' }] } });
    const restored = new Storage(snapDir); // 直接在快照目录打开，等价于拿到异机的库文件
    try {
      const data = restored.load();
      assert.equal(data.revision, 7, '快照应停留在生成时刻，而非后续写入');
      assert.equal(data.state.products.length, 2);
      assert.equal(data.state.products[1].name, '配件');
    } finally { restored.close(); fs.rmSync(snapDir, { recursive: true, force: true }); }
  } finally { store.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

// 3. 篡改拦截：磁盘附件被改一个字节，verify 与 verifyInput 都必须报 checksum。
step('tampered attachment is rejected by verify and verifyInput', () => {
  const dir = tmp('tamper');
  const store = new Storage(dir);
  try {
    const ref = store.attachment('PI-2026-000009', PDF, false);
    const good = { ...blank(), pdfArchive: { 'PI-2026-000009': ref } };
    assert.deepEqual(store.verify(good), [], '未篡改时不应报错');
    assert.deepEqual(store.verifyInput(good), [], '未篡改时不应报错');
    const file = path.join(dir, 'files', 'PI-2026-000009', ref.sha256);
    const bytes = fs.readFileSync(file);
    bytes[0] = bytes[0] ^ 0xff;
    fs.writeFileSync(file, bytes);
    assert.equal(store.verify(good)[0].reason, 'checksum');
    assert.equal(store.verifyInput(good)[0].reason, 'checksum');
    fs.rmSync(file, { force: true });
    assert.equal(store.verifyInput(good)[0].reason, 'missing', '文件被删也必须报 missing 而不是静默跳过');
  } finally { store.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

// 4. 清除演示数据后无孤儿：真实客户的附件必须留下，演示客户的全套附件删干净。
step('clearing demo data leaves no orphan attachments', () => {
  const dir = tmp('orphan');
  const store = new Storage(dir);
  try {
    const demoPdf = store.attachment('PI-2026-000101', PDF, false);
    const realPdf = store.attachment('PI-2026-000201', PDF, false);
    const demoSign = store.attachment('SC-2026-000101', PDF.replace('application/pdf', 'image/png'), false);
    const realSign = store.attachment('SC-2026-000201', PDF.replace('application/pdf', 'image/png'), false);
    const full = {
      ...blank(),
      leads: [
        { id: 'L-demo-1', demo: true, stage: 'won', signedContractNo: 'SC-2026-000101', signature: { attachment: demoSign, signer: '演示', date: '2026-12-01' } },
        { id: 'L-real-1', stage: 'won', signedContractNo: 'SC-2026-000201', signature: { attachment: realSign, signer: '真实', date: '2026-12-02' } },
      ],
      pdfArchive: { 'PI-2026-000101': demoPdf, 'PI-2026-000201': realPdf },
    };
    store.write({ revision: 1, serials: {}, state: full });
    assert.equal(store.sweepOrphans(full, { dryRun: false }).removed.length, 0, '引用齐全时不应删任何文件');

    const cleaned = { ...full, leads: full.leads.filter((l) => !l.demo), pdfArchive: { 'PI-2026-000201': realPdf } };
    const preview = store.sweepOrphans(cleaned, { dryRun: true });
    assert.equal(preview.removed.length, 2, 'dry-run 应预演 2 项孤儿');
    assert.ok(fs.existsSync(path.join(dir, 'files', 'PI-2026-000101')), 'dry-run 不得真删');

    const swept = store.sweepOrphans(cleaned, { dryRun: false });
    assert.equal(swept.removed.length, 2);
    assert.ok(!fs.existsSync(path.join(dir, 'files', 'PI-2026-000101')), '演示报价附件应被清除');
    assert.ok(!fs.existsSync(path.join(dir, 'files', 'SC-2026-000101')), '演示签署件应被清除');
    assert.ok(fs.existsSync(path.join(dir, 'files', 'PI-2026-000201', realPdf.sha256)), '真实报价附件必须保留');
    assert.ok(fs.existsSync(path.join(dir, 'files', 'SC-2026-000201', realSign.sha256)), '真实签署件必须保留');
    assert.deepEqual(store.verify(cleaned), [], '清理后引用与磁盘应完全一致');
  } finally { store.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

// 5. 会话密钥隔离：重启后会话仍有效，但任何备份/导出payload 都不含明文密钥或会话令牌。
step('session survives restart while backups never carry the key', () => {
  const dir = tmp('session');
  const store = new Storage(dir);
  try {
    store.write({ revision: 1, serials: {}, state: blank() });
  } finally { store.close(); }
  const auth = new Auth(dir);
  const user = auth.create({ name: '加固', username: 'hardener', password: 'Hardening-Pass-9', role: 'admin' });
  const token = auth.createSession(user.id);
  const keyBytes = fs.readFileSync(path.join(dir, 'sessions.key'));

  const reopened = new Auth(dir);
  assert.equal(reopened.session(token).id, user.id, '重启后会话应仍可解析');

  const reopenStore = new Storage(dir);
  try {
    const exported = JSON.stringify(reopenStore.convert(reopenStore.load(), true));
    const sessionsFile = fs.readFileSync(path.join(dir, 'sessions.json'), 'utf8');
    assert.ok(!exported.includes(token), '导出内容不得含会话令牌');
    assert.ok(!exported.includes(keyBytes.toString('hex')), '导出内容不得含会话密钥十六进制');
    assert.ok(!exported.includes('sessions.key'), '导出内容不得引用密钥文件名');
    assert.ok(!sessionsFile.includes(token), 'sessions.json 必须是密文');
    const snapshot = JSON.parse(sessionsFile);
    assert.deepEqual(Object.keys(snapshot).sort(), ['data', 'iv', 'tag'], '会话文件只应有 iv/tag/data 三段');
    const mode = fs.statSync(path.join(dir, 'sessions.key')).mode & 0o777;
    // Windows 的 chmod 只影响只读位，0600 语义仅在 POSIX 生效
    if (process.platform !== 'win32') assert.equal(mode, 0o600, '密钥文件权限必须是 0600');
  } finally { reopenStore.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

// 6. 旧 JSON 台账迁移后被归档并置只读，避免后续误读。
step('legacy workspace.json is archived read-only after migration', () => {
  const dir = tmp('legacy');
  fs.writeFileSync(path.join(dir, 'workspace.json'), JSON.stringify({ revision: 5, serials: {}, state: blank() }));
  fs.writeFileSync(path.join(dir, 'workspace.json.previous'), JSON.stringify({ revision: 4, serials: {}, state: blank() }));
  const store = new Storage(dir);
  try {
    assert.equal(store.load().revision, 5);
    assert.ok(!fs.existsSync(path.join(dir, 'workspace.json')), '根目录不应再留 workspace.json');
    const archived = path.join(dir, 'legacy-archive', 'workspace.json');
    assert.ok(fs.existsSync(archived), '应归档到 legacy-archive');
    if (process.platform !== 'win32') assert.equal(fs.statSync(archived).mode & 0o777, 0o444, '归档文件应只读');
  } finally { store.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

// 7. 会话密文损坏或密钥被换：服务必须能起来（降级为空会话），而不是构造函数直接抛错。
step('corrupted session store does not block startup', () => {
  const dir = tmp('corrupt');
  const auth = new Auth(dir);
  const user = auth.create({ name: '容错', username: 'tolerant', password: 'Tolerant-Pass-7', role: 'admin' });
  const token = auth.createSession(user.id);
  const sessionFile = path.join(dir, 'sessions.json');
  assert.ok(fs.existsSync(sessionFile));
  // 换掉密钥：旧密文再也解不开，等价于密钥被误替换
  fs.writeFileSync(path.join(dir, 'sessions.key'), crypto.randomBytes(32));
  let reopened;
  assert.doesNotThrow(() => { reopened = new Auth(dir); }, '密钥被换后构造函数不得抛错');
  assert.equal(reopened.sessions.size, 0, '应降级为空会话');
  assert.equal(reopened.session(token), null, '旧令牌必须失效');
  const leftovers = fs.readdirSync(dir).filter((n) => n.startsWith('sessions.json.unreadable-'));
  assert.equal(leftovers.length, 1, '坏文件应改名留证，而不是被直接覆盖');

  // 再来一次：直接把文件写成垃圾，模拟强杀留下半截内容
  const second = tmp('corrupt2');
  const a2 = new Auth(second);
  const u2 = a2.create({ name: '容错2', username: 'tolerant2', password: 'Tolerant-Pass-8', role: 'admin' });
  a2.createSession(u2.id);
  fs.writeFileSync(path.join(second, 'sessions.json'), '{"iv":"not-a-real-iv","tag":"x","data":"y"}');
  assert.doesNotThrow(() => new Auth(second), '垃圾密文不得阻断启动');

  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(second, { recursive: true, force: true });
});

if (failures.length) {
  console.error('\n' + failures.length + ' hardening checks failed');
  process.exit(1);
}
console.log('\nHARDENING TESTS PASSED');
