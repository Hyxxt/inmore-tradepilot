'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const collections = ['products','leads','quotes','contracts','approvals'];
const digest = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const DOC_NO = /^(?:PI|SC)-\d{4}-\d+$/;
const SHA = /^[a-f0-9]{64}$/;

// 原子写：先写临时文件并 fsync，再 rename 覆盖，最后 fsync 目录，避免断电留下半截文件。
function durableWrite(file, bytes, mode) {
  const fd = fs.openSync(file, 'w', mode);
  try { fs.writeFileSync(fd, bytes); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}
function fsyncDir(dir) {
  // Windows 上不允许对目录做 fsync，失败即视为已尽力，不影响正确性。
  let fd;
  try { fd = fs.openSync(dir, 'r'); fs.fsyncSync(fd); }
  catch { /* 目录 fsync 仅 POSIX 生效 */ }
  finally { if (fd !== undefined) try { fs.closeSync(fd); } catch {} }
}
function atomicReplace(file, bytes, mode) {
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  durableWrite(tmp, bytes, mode);
  fs.renameSync(tmp, file);
  fsyncDir(path.dirname(file));
}

class Storage {
  constructor(dir) {
    this.dir = dir;
    fs.mkdirSync(dir, { recursive: true });
    this.db = new DatabaseSync(path.join(dir, 'workspace.sqlite'));
    this.db.exec([
      'PRAGMA journal_mode=WAL',
      'PRAGMA synchronous=FULL',
      'PRAGMA busy_timeout=5000',
      'PRAGMA foreign_keys=ON',
      'CREATE TABLE IF NOT EXISTS records(kind TEXT, id TEXT, position INTEGER, body TEXT, PRIMARY KEY(kind,id))',
      'CREATE TABLE IF NOT EXISTS meta(id INTEGER PRIMARY KEY, body TEXT)',
    ].join('; '));
  }

  // 单号 + 内容寻址的附件：files/<单号>/<sha256>。写盘走 tmp → fsync → rename。
  attachment(no, value, expand) {
    if (expand && typeof value === 'string') return value; // legacy snapshot
    if (!DOC_NO.test(no)) throw Error('附件单号无效');
    if (expand) {
      if (!SHA.test(value.sha256)) throw Error('附件摘要无效');
      const file = path.join(this.dir, 'files', no, value.sha256);
      if (!fs.existsSync(file)) throw Error('附件缺失 ' + no);
      const bytes = fs.readFileSync(file);
      if (digest(bytes) !== value.sha256) throw Error('附件校验失败 ' + no);
      return (value.prefix || '') + bytes.toString('base64');
    }
    if (typeof value === 'object' && value !== null) {
      if (!SHA.test(String(value.sha256 || ''))) throw Error('附件摘要无效 ' + no);
      return value;
    }
    const start = value.startsWith('data:') ? value.indexOf(',') + 1 : 0;
    const bytes = Buffer.from(value.slice(start), 'base64');
    const ref = { sha256: digest(bytes), prefix: value.slice(0, start) };
    const folder = path.join(this.dir, 'files', no);
    fs.mkdirSync(folder, { recursive: true });
    const file = path.join(folder, ref.sha256);
    const intact = fs.existsSync(file) && digest(fs.readFileSync(file)) === ref.sha256;
    if (!intact) atomicReplace(file, bytes);
    return ref;
  }

  // 收集 state 里所有附件引用（含缺失 kind 信息），供校验与孤儿判定共用。
  references(state) {
    const out = [];
    if (!state) return out;
    for (const lead of state.leads || []) {
      const attachment = lead && lead.signature && lead.signature.attachment;
      if (attachment && typeof attachment === 'object' && lead.signedContractNo) {
        out.push({ no: lead.signedContractNo, kind: 'signature', ref: attachment, owner: lead.id });
      }
    }
    for (const [no, ref] of Object.entries(state.pdfArchive || {})) {
      if (ref && typeof ref === 'object') out.push({ no, kind: 'pdf', ref });
    }
    return out;
  }

  // 校验磁盘上的附件与引用是否一一对应。返回问题清单，空数组表示一致。
  verify(state) {
    const problems = [];
    for (const { no, kind, ref } of this.references(state)) {
      if (!SHA.test(String(ref.sha256 || ''))) { problems.push({ no, kind, reason: 'invalid-digest' }); continue; }
      const file = path.join(this.dir, 'files', no, ref.sha256);
      if (!fs.existsSync(file)) { problems.push({ no, kind, reason: 'missing' }); continue; }
      if (digest(fs.readFileSync(file)) !== ref.sha256) problems.push({ no, kind, reason: 'checksum' });
    }
    return problems;
  }

  // 恢复输入校验：字符串（data URL 或裸 base64）自带内容，写入时会重算摘要，无需预检；
  // 只有 {sha256} 引用才要求磁盘文件存在且摘要一致，这类才可能被篡改或丢失。
  verifyInput(state) {
    const problems = [];
    const check = (no, kind, value) => {
      if (value === undefined || value === null || value === '') return;
      if (typeof value === 'string') return;
      if (!SHA.test(String(value.sha256 || ''))) { problems.push({ no, kind, reason: 'invalid-digest' }); return; }
      const file = path.join(this.dir, 'files', no, value.sha256);
      if (!fs.existsSync(file)) problems.push({ no, kind, reason: 'missing' });
      else if (digest(fs.readFileSync(file)) !== value.sha256) problems.push({ no, kind, reason: 'checksum' });
    };
    if (!state) return problems;
    for (const lead of state.leads || []) {
      if (lead && lead.signature && lead.signedContractNo) check(lead.signedContractNo, 'signature', lead.signature.attachment);
    }
    for (const [no, ref] of Object.entries(state.pdfArchive || {})) check(no, 'pdf', ref);
    return problems;
  }

  // 清理 files/ 下没有被任何记录引用的文件。默认 dryRun，显式传 dryRun:false 才真删。
  sweepOrphans(state, options = {}) {
    const dryRun = options.dryRun !== false;
    const root = path.join(this.dir, 'files');
    const result = { dryRun, removed: [], bytes: 0, dirs: 0 };
    if (!fs.existsSync(root)) return result;
    const valid = new Map();
    for (const { no, ref } of this.references(state)) {
      if (!valid.has(no)) valid.set(no, new Set());
      valid.get(no).add(String(ref.sha256));
    }
    for (const name of fs.readdirSync(root)) {
      const dirPath = path.join(root, name);
      let stat;
      try { stat = fs.statSync(dirPath); } catch { continue; }
      if (!stat.isDirectory()) continue;
      const keep = valid.get(name);
      const sizeOf = file => { try { return fs.statSync(file).size; } catch { return 0; } };
      if (!keep) {
        let bytes = 0;
        const entries = [];
        try { entries.push(...fs.readdirSync(dirPath)); } catch {}
        for (const file of entries) bytes += sizeOf(path.join(dirPath, file));
        result.removed.push({ no: name, file: '*', bytes });
        result.bytes += bytes;
        if (!dryRun) { try { fs.rmSync(dirPath, { recursive: true, force: true }); result.dirs++; } catch {} }
        continue;
      }
      for (const file of fs.readdirSync(dirPath)) {
        if (!SHA.test(file) || keep.has(file)) continue;
        const full = path.join(dirPath, file);
        const bytes = sizeOf(full);
        result.removed.push({ no: name, file, bytes });
        result.bytes += bytes;
        if (!dryRun) { try { fs.rmSync(full, { force: true }); } catch {} }
      }
      if (!dryRun) {
        try { if (!fs.readdirSync(dirPath).length) { fs.rmdirSync(dirPath); result.dirs++; } } catch {}
      }
    }
    return result;
  }

  // 迁移完成后把历史 JSON 台账移进独立归档目录并置只读，避免后续脚本误读旧数据。
  archiveLegacy() {
    const archive = path.join(this.dir, 'legacy-archive');
    const moved = [];
    for (const name of ['workspace.json', 'workspace.json.previous']) {
      const from = path.join(this.dir, name);
      if (!fs.existsSync(from)) continue;
      fs.mkdirSync(archive, { recursive: true });
      const to = path.join(archive, name);
      try {
        if (fs.existsSync(to)) fs.rmSync(to, { force: true });
        fs.renameSync(from, to);
        try { fs.chmodSync(to, 0o444); } catch {}
        moved.push(name);
      } catch (error) {
        console.warn('Legacy archive failed:', name, error.message);
      }
    }
    return moved;
  }

  // 数据库热备：VACUUM INTO 产出一致性快照，含 WAL 中已提交但未回写的事务。
  vacuumInto(file) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (fs.existsSync(file)) fs.rmSync(file, { force: true });
    this.db.exec(`VACUUM INTO '${String(file).replace(/'/g, "''")}'`);
    return file;
  }

  checkpoint() {
    try { this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); return true; }
    catch (error) { console.warn('WAL checkpoint failed:', error.message); return false; }
  }

  close() {
    this.checkpoint();
    try { this.db.close(); } catch {}
  }

  convert(workspace, expand = false) {
    if (!workspace.state) return workspace;
    const state = { ...workspace.state };
    state.leads = state.leads.map(l => l.signature ? { ...l, signature: { ...l.signature, attachment: this.attachment(l.signedContractNo, l.signature.attachment, expand) } } : l);
    if (state.pdfArchive) state.pdfArchive = Object.fromEntries(Object.entries(state.pdfArchive).map(([no, value]) => [no, this.attachment(no, value, expand)]));
    return { ...workspace, state };
  }

  load() {
    const meta = this.db.prepare('SELECT body FROM meta WHERE id=1').get();
    if (!meta) {
      const legacy = path.join(this.dir, 'workspace.json');
      if (!fs.existsSync(legacy)) return { revision: 0, state: null };
      const data = JSON.parse(fs.readFileSync(legacy, 'utf8'));
      const stored = this.write(data);
      this.archiveLegacy();
      return { ...stored, state: { ...stored.state, approvals: stored.state.approvals || [] } };
    }
    // 已迁移到 SQLite，但旧 JSON 可能仍躺在原地（迁移发生在本逻辑之前）。
    // 幂等归档，避免备份脚本、排查命令误读旧台账。
    this.archiveLegacy();
    const data = JSON.parse(meta.body);
    for (const kind of collections) data.state[kind] = [];
    for (const r of this.db.prepare('SELECT * FROM records ORDER BY position').all()) {
      data.state[r.kind].push(JSON.parse(r.body));
    }
    return data;
  }

  write(workspace) {
    const data = this.convert(workspace);
    const state = { ...data.state };
    this.db.exec('BEGIN IMMEDIATE');
    try {
      // 以库内真实行做 diff，而不是进程内缓存：多连接或多进程写入时缓存会漂移，
      // 会导致「该删的行没删」而留下幽灵记录。
      const actual = new Map();
      for (const r of this.db.prepare('SELECT kind,id,body,position FROM records').all()) {
        if (!actual.has(r.kind)) actual.set(r.kind, new Map());
        actual.get(r.kind).set(r.id, r);
      }
      const put = this.db.prepare('INSERT OR REPLACE INTO records VALUES(?,?,?,?)');
      const remove = this.db.prepare('DELETE FROM records WHERE kind=? AND id=?');
      for (const kind of collections) {
        const previous = new Map(actual.get(kind));
        (state[kind] || []).forEach((r, i) => {
          const id = kind === 'products' || kind === 'leads' ? r.id : r.no, body = JSON.stringify(r), old = previous.get(id);
          if (!old || old.body !== body || old.position !== i) put.run(kind, id, i, body);
          previous.delete(id);
        });
        for (const id of previous.keys()) remove.run(kind, id);
        delete state[kind];
      }
      this.db.prepare('INSERT OR REPLACE INTO meta VALUES(1,?)').run(JSON.stringify({ ...data, state }));
      this.db.exec('COMMIT'); return data;
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
}
module.exports = { Storage, durableWrite, atomicReplace };
