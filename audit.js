'use strict';

const fs = require('node:fs');
const path = require('node:path');

function auditFile(dir) { return path.join(dir, 'audit-'+new Date().toISOString().slice(0,7)+'.jsonl'); }

function appendAudit(dir, entry) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(auditFile(dir), JSON.stringify({ ...entry, at: new Date().toISOString() }) + '\n', 'utf8');
  } catch (error) {
    console.error('Audit write failed:', error.code || error.name);
  }
}

function readAudit(dir, limit = 200) {
  if(!fs.existsSync(dir))return [];
  const names=fs.readdirSync(dir).filter(n=>/^audit-\d{4}-\d{2}\.jsonl$/.test(n)).sort().reverse();
  names.push('audit.jsonl');
  const rows=[];
  for(const name of names){rows.push(...readTail(path.join(dir,name),limit-rows.length));if(rows.length>=limit)break;}
  return rows;
}
function readTail(file,limit) {
  try {
    const stat = fs.statSync(file);
    const maxBytes = 4 * 1024 * 1024;
    const start = Math.max(0, stat.size - maxBytes);
    const fd = fs.openSync(file, 'r');
    const buffer = Buffer.alloc(stat.size - start);
    fs.readSync(fd, buffer, 0, buffer.length, start);
    fs.closeSync(fd);
    const lines = buffer.toString('utf8').split('\n').filter(Boolean);
    if (start > 0) lines.shift();
    return lines.slice(-limit).reverse().map((line) => {
      try { return JSON.parse(line); } catch { return null; }
    }).filter(Boolean);
  } catch (error) {
    if (error.code !== 'ENOENT') console.error('Audit read failed:', error.code || error.name);
    return [];
  }
}

module.exports = { appendAudit, readAudit };
