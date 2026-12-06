'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROLES = ['admin', 'manager', 'sales'];
const SESSION_TTL = 12 * 60 * 60 * 1000;
const MAX_FAILS = 8;
const FAIL_WINDOW = 15 * 60 * 1000;
const ROLE_LABEL = { admin: '管理员', manager: '经理', sales: '销售' };

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const N = 16384, r = 8, p = 1;
  const key = crypto.scryptSync(String(password), salt, 64, { N, r, p });
  return { salt, hash: `scrypt$${N}$${r}$${p}$${salt}$${key.toString('hex')}` };
}

function verifyPassword(password, stored) {
  try {
    const [algo, N, r, p, salt, hash] = String(stored).split('$');
    if (algo !== 'scrypt') return false;
    const key = crypto.scryptSync(String(password), salt, 64, { N: Number(N), r: Number(r), p: Number(p) });
    const expected = Buffer.from(hash, 'hex');
    return expected.length === key.length && crypto.timingSafeEqual(expected, key);
  } catch {
    return false;
  }
}

function sanitize(user) {
  return {
    id: user.id,
    username: user.username,
    name: user.name,
    role: user.role,
    active: user.active,
    mustChangePassword: !!user.mustChangePassword,
    createdAt: user.createdAt,
  };
}

class Auth {
  constructor(dir) {
    this.dir = dir;
    this.file = path.join(dir, 'auth.json');
    this.users = [];
    this.sessions = new Map();
    this.fails = new Map();
    this.load();
    fs.mkdirSync(dir,{recursive:true});
    const keyPath=path.join(dir,'sessions.key');
    try {this.sessionKey=fs.readFileSync(keyPath);}
    catch(error){if(error.code!=='ENOENT')throw error;this.sessionKey=crypto.randomBytes(32);fs.writeFileSync(keyPath,this.sessionKey,{flag:'wx',mode:0o600});}
    this.sessionPath=path.join(dir,'sessions.json');
    if(fs.existsSync(this.sessionPath)){
      // 密文损坏、密钥被替换或强杀留下半截文件时，不能让服务起不来：
      // 降级为空会话（用户重新登录即可），并把坏文件改名留证，避免下次写入时覆盖掉排查线索。
      try {
        const {iv,tag,data}=JSON.parse(fs.readFileSync(this.sessionPath,'utf8'));
        const decrypt=crypto.createDecipheriv('aes-256-gcm',this.sessionKey,Buffer.from(iv,'base64'));
        decrypt.setAuthTag(Buffer.from(tag,'base64'));
        this.sessions=new Map(JSON.parse(Buffer.concat([decrypt.update(Buffer.from(data,'base64')),decrypt.final()]).toString('utf8')));
      } catch (error) {
        console.warn('Session store unreadable, starting with no active sessions:', error.code || error.name);
        this.sessions=new Map();
        try { fs.renameSync(this.sessionPath, this.sessionPath+'.unreadable-'+Date.now()); } catch {}
      }
    }
    this.cleanup();
    const timer = setInterval(() => this.cleanup(), 10 * 60 * 1000);
    timer.unref?.();
  }

  load() {
    try {
      const data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (Array.isArray(data.users)) this.users = data.users;
    } catch (error) {
      if (error.code !== 'ENOENT') console.error('Auth data could not be read:', error.code || error.name);
    }
  }

  persist() {
    fs.mkdirSync(this.dir, { recursive: true });
    const temp = this.file + '.tmp';
    fs.writeFileSync(temp, JSON.stringify({ users: this.users }, null, 2), { mode: 0o600 });
    fs.renameSync(temp, this.file);
  }

  count() { return this.users.length; }
  activeAdmins() { return this.users.filter((u) => u.role === 'admin' && u.active).length; }
  list() { return this.users.map(sanitize); }
  get(id) { return this.users.find((u) => u.id === id) || null; }
  byUsername(username) {
    const name = String(username || '').trim().toLowerCase();
    return this.users.find((u) => u.username === name) || null;
  }

  options() {
    return this.users.filter((u) => u.active).map((u) => ({ id: u.id, name: u.name, role: u.role }));
  }

  create({ username, name, role, password, mustChange = false }) {
    username = String(username || '').trim().toLowerCase();
    name = String(name || '').trim() || username;
    if (!/^[a-z0-9._-]{3,32}$/.test(username)) throw httpError(400, '用户名需为 3–32 位字母、数字、点、下划线或短横线');
    if (this.byUsername(username)) throw httpError(409, '用户名已存在');
    if (!ROLES.includes(role)) throw httpError(400, '角色无效');
    if (String(password || '').length < 8) throw httpError(400, '密码至少 8 位');
    if (name.length > 64) throw httpError(400, '姓名过长');
    const user = {
      id: 'U-' + crypto.randomBytes(6).toString('hex'),
      username,
      name,
      role,
      active: true,
      mustChangePassword: !!mustChange,
      createdAt: new Date().toISOString(),
      ...hashPassword(password),
    };
    this.users.push(user);
    this.persist();
    return sanitize(user);
  }

  update(id, patch) {
    const user = this.get(id);
    if (!user) throw httpError(404, '用户不存在');
    if (patch.name !== undefined) {
      const name = String(patch.name).trim();
      if (!name || name.length > 64) throw httpError(400, '姓名无效');
      user.name = name;
    }
    if (patch.role !== undefined) {
      if (!ROLES.includes(patch.role)) throw httpError(400, '角色无效');
      if (user.role === 'admin' && patch.role !== 'admin' && this.activeAdmins() <= 1) throw httpError(400, '至少保留一名管理员');
      user.role = patch.role;
    }
    if (patch.active !== undefined) {
      const active = !!patch.active;
      if (user.active && !active && user.role === 'admin' && this.activeAdmins() <= 1) throw httpError(400, '至少保留一名管理员');
      user.active = active;
      if (!active) this.destroyUserSessions(user.id);
    }
    if (patch.password !== undefined) {
      this.setPassword(user.id, patch.password, true);
    }
    user.updatedAt = new Date().toISOString();
    this.persist();
    return sanitize(user);
  }

  setPassword(id, password, mustChange = false) {
    const user = this.get(id);
    if (!user) throw httpError(404, '用户不存在');
    if (String(password || '').length < 8) throw httpError(400, '密码至少 8 位');
    Object.assign(user, hashPassword(password), {
      mustChangePassword: !!mustChange,
      updatedAt: new Date().toISOString(),
    });
    this.persist();
    this.destroyUserSessions(id);
  }

  verify(user, password) {
    return !!user && user.active && verifyPassword(password, user.hash);
  }

  persistSessions() {
    const iv=crypto.randomBytes(12);
    const encrypt=crypto.createCipheriv('aes-256-gcm',this.sessionKey,iv);
    const data=Buffer.concat([encrypt.update(JSON.stringify([...this.sessions])),encrypt.final()]);
    fs.writeFileSync(this.sessionPath+'.tmp',JSON.stringify({iv:iv.toString('base64'),tag:encrypt.getAuthTag().toString('base64'),data:data.toString('base64')}),{mode:0o600});
    fs.renameSync(this.sessionPath+'.tmp',this.sessionPath);
  }

  createSession(userId) {
    const token = crypto.randomBytes(32).toString('base64url');
    this.sessions.set(token, { userId, createdAt: Date.now(), lastSeen: Date.now() });
    this.persistSessions();
    return token;
  }

  session(token) {
    if (!token) return null;
    const entry = this.sessions.get(token);
    if (!entry) return null;
    if (Date.now() - entry.lastSeen > SESSION_TTL) { this.destroy(token); return null; }
    const user = this.get(entry.userId);
    if (!user || !user.active) { this.destroy(token); return null; }
    entry.lastSeen = Date.now();
    return user;
  }

  destroy(token) { if(this.sessions.delete(token))this.persistSessions(); }

  destroyUserSessions(userId, exceptToken) {
    for (const [token, entry] of this.sessions) {
      if (entry.userId === userId && token !== exceptToken) this.sessions.delete(token);
    }
    this.persistSessions();
  }

  cleanup() {
    const cutoff = Date.now() - SESSION_TTL;
    for (const [token, entry] of this.sessions) if (entry.lastSeen < cutoff) this.sessions.delete(token);
    this.persistSessions();
    const now = Date.now();
    for (const [key, entry] of this.fails) if (entry.until < now) this.fails.delete(key);
  }

  isLocked(key) {
    const entry = this.fails.get(key);
    if (!entry) return false;
    if (Date.now() > entry.until) { this.fails.delete(key); return false; }
    return entry.count >= MAX_FAILS;
  }

  registerFailure(key) {
    const entry = this.fails.get(key) || { count: 0, until: Date.now() + FAIL_WINDOW };
    entry.count += 1;
    entry.until = Date.now() + FAIL_WINDOW;
    this.fails.set(key, entry);
  }

  clearFailures(key) { this.fails.delete(key); }
}

module.exports = { Auth, ROLES, ROLE_LABEL, sanitize, httpError, hashPassword, verifyPassword };
