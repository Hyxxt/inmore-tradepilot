'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '..');

function freePort() {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

function makeClient(base) {
  let cookie = '';
  return {
    get cookie() { return cookie; },
    async call(route, options = {}) {
      const method = (options.method || 'GET').toUpperCase();
      const headers = { Origin: base, ...(options.headers || {}) };
      if (method !== 'GET') headers['X-TradePilot'] = '1';
      if (cookie) headers.Cookie = cookie;
      const response = await fetch(base + route, {
        method,
        headers,
        body: options.body ? JSON.stringify(options.body) : undefined,
      });
      for (const value of response.headers.getSetCookie?.() || []) {
        const match = /^tp_sid=([^;]*)/.exec(value);
        if (match) cookie = 'tp_sid=' + match[1];
      }
      let data = null;
      try { data = await response.json(); } catch { /* empty body */ }
      return { status: response.status, data };
    },
  };
}

async function waitForServer(base) {
  for (let i = 0; i < 80; i += 1) {
    try {
      const response = await fetch(base + '/api/health');
      if (response.ok) return;
    } catch { /* not up yet */ }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('server did not start');
}

(async () => {
  const port = await freePort();
  const base = 'http://127.0.0.1:' + port;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tradepilot-test-'));
  const child = spawn(process.execPath, [path.join(root, 'server.js')], {
    cwd: root,
    env: {
      ...process.env,
      TRADEPILOT_PORT: String(port),
      TRADEPILOT_SINGLE_PORT: '1',
      TRADEPILOT_DATA: dir,
      TRADEPILOT_HOST: '127.0.0.1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout.on('data', (data) => { logs += data; });
  child.stderr.on('data', (data) => { logs += data; });

  try {
    await waitForServer(base);
    console.log('server', base);
    const admin = makeClient(base);

    let r = await admin.call('/api/me');
    assert.equal(r.data.needsSetup, true);
    r = await admin.call('/api/setup', { method: 'POST', body: { username: 'admin', password: 'admin-pass-123', name: '管理员' } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    console.log('ok setup');

    const settings = {
      seller: '佛山市玫墨贸易有限公司', address: 'Foshan, China', bank: 'BOC 0000',
      payment: '30% T/T deposit, balance against B/L copy', validDays: 7,
    };
    const product = {
      id: 'p1', name: 'Test Car 100', cn: '测试车', brand: 'test', type: 'EV', spec: '40 kWh',
      fob: 10000, moq: 1, per40: 2, leadDays: 10, hs: '8703.80', aliases: ['test car'],
    };
    r = await admin.call('/api/workspace', {
      method: 'PUT',
      body: { revision: 0, operation: 'restore', state: { products: [product], leads: [], quotes: [], contracts: [], approvals: [], settings } },
    });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    console.log('ok initial workspace');

    r = await admin.call('/api/users', { method: 'POST', body: { username: 'manager', name: '经理', role: 'manager', password: 'manager-temp-1' } });
    assert.equal(r.status, 200);
    const managerId = r.data.id;
    r = await admin.call('/api/users', { method: 'POST', body: { username: 'sales', name: '销售', role: 'sales', password: 'sales-temp-1' } });
    assert.equal(r.status, 200);
    const salesId = r.data.id;
    console.log('ok users');

    const sales = makeClient(base);
    r = await sales.call('/api/login', { method: 'POST', body: { username: 'sales', password: 'sales-temp-1' } });
    assert.equal(r.status, 200);
    assert.equal(r.data.user.mustChangePassword, true);
    r = await sales.call('/api/workspace');
    assert.equal(r.status, 403);
    r = await sales.call('/api/password', { method: 'POST', body: { current: 'sales-temp-1', next: 'sales-perm-1' } });
    assert.equal(r.status, 200);
    console.log('ok forced password change');

    const manager = makeClient(base);
    r = await manager.call('/api/login', { method: 'POST', body: { username: 'manager', password: 'manager-temp-1' } });
    assert.equal(r.status, 200);
    r = await manager.call('/api/password', { method: 'POST', body: { current: 'manager-temp-1', next: 'manager-perm-1' } });
    assert.equal(r.status, 200);
    console.log('ok manager login');

    const now = new Date().toISOString();
    const lead = {
      id: 'L-test1', name: 'Ahmed', company: 'Test Motors', country: 'UAE · Dubai', port: 'Jebel Ali',
      stage: 'inquiry', ownerId: salesId, owner: '销售', createdAt: now,
      messages: [{ id: 'M1', from: 'them', text: 'Hello, 10 units test car please', at: now }],
    };
    let ws = await manager.call('/api/workspace');
    r = await manager.call('/api/workspace', {
      method: 'PUT',
      body: { revision: ws.data.revision, operation: 'save', changes: { leads: [{ id: lead.id, before: null, after: lead }] } },
    });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    console.log('ok assigned lead');

    ws = await sales.call('/api/workspace');
    assert.equal(ws.data.state.leads.length, 1);
    const salesBase = structuredClone(ws.data.state.leads[0]);
    const salesRevision = ws.data.revision;

    const badProduct = structuredClone(product);
    badProduct.fob = 1;
    r = await sales.call('/api/workspace', {
      method: 'PUT',
      body: { revision: salesRevision, operation: 'save', changes: { products: [{ id: 'p1', before: product, after: badProduct }] } },
    });
    assert.equal(r.status, 403);
    console.log('ok sales cannot edit prices');

    const managerAfter = structuredClone(salesBase);
    managerAfter.followDate = '2026-12-10';
    managerAfter.messages.push({ id: 'M2', from: 'us', text: 'Manager note', at: new Date(Date.now() + 1000).toISOString() });
    r = await manager.call('/api/workspace', {
      method: 'PUT',
      body: { revision: salesRevision, operation: 'save', changes: { leads: [{ id: lead.id, before: salesBase, after: managerAfter }] } },
    });
    assert.equal(r.status, 200);

    const salesAfter = structuredClone(salesBase);
    salesAfter.nextAction = 'Call the buyer';
    r = await sales.call('/api/workspace', {
      method: 'PUT',
      body: { revision: salesRevision, operation: 'save', changes: { leads: [{ id: lead.id, before: salesBase, after: salesAfter }] } },
    });
    assert.equal(r.status, 200);
    assert.equal(r.data.stale, true, 'stale revision should be flagged');
    ws = await admin.call('/api/workspace');
    const merged = ws.data.state.leads.find((row) => row.id === lead.id);
    assert.equal(merged.followDate, '2026-12-10');
    assert.equal(merged.nextAction, 'Call the buyer');
    assert.ok(merged.messages.find((m) => m.id === 'M2')?.by);
    console.log('ok concurrent merge + attribution');

    const conflictBase = structuredClone(merged);
    const conflictA = structuredClone(conflictBase); conflictA.followDate = '2026-12-11';
    const conflictB = structuredClone(conflictBase); conflictB.followDate = '2026-12-12';
    const rev = ws.data.revision;
    r = await manager.call('/api/workspace', { method: 'PUT', body: { revision: rev, operation: 'save', changes: { leads: [{ id: lead.id, before: conflictBase, after: conflictA }] } } });
    assert.equal(r.status, 200);
    r = await sales.call('/api/workspace', { method: 'PUT', body: { revision: rev, operation: 'save', changes: { leads: [{ id: lead.id, before: conflictBase, after: conflictB }] } } });
    assert.equal(r.status, 409);
    console.log('ok conflict detection');

    ws = await sales.call('/api/workspace');
    const quote = {
      no: 'PENDING', leadId: lead.id, productId: product.id, qty: 10, incoterm: 'FOB', port: 'Jebel Ali', validDays: 7,
      lines: [{ productId: product.id, productSnapshot: product, qty: 10, unitFob: 10000 }],
      companySettings: settings, freightVerified: false, unitFob: 10000, freight: 0, insurance: 0,
      subtotal: 100000, total: 100000, containers: 5, createdAt: new Date().toISOString(),
      buyerSnapshot: { name: 'Ahmed', company: 'Test Motors', country: 'UAE · Dubai' },
      productSnapshot: product,
    };
    r = await sales.call('/api/workspace', {
      method: 'PUT',
      body: { revision: ws.data.revision, operation: 'quotes', changes: { quotes: [{ no: 'PENDING', before: null, after: quote }] } },
    });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const issued = r.data.issued;
    assert.match(issued, /^PI-\d{4}-\d{6}$/);
    console.log('ok server-issued quote', issued);

    ws = await sales.call('/api/workspace');
    const savedQuote = ws.data.state.quotes.find((row) => row.no === issued);
    const sentQuote = structuredClone(savedQuote);
    sentQuote.sentAt = new Date().toISOString();
    sentQuote.channel = 'WhatsApp';
    const leadQuoted = structuredClone(ws.data.state.leads[0]);
    leadQuoted.stage = 'quoted';
    r = await sales.call('/api/workspace', {
      method: 'PUT',
      body: {
        revision: ws.data.revision,
        operation: 'save',
        changes: {
          quotes: [{ no: issued, before: savedQuote, after: sentQuote }],
          leads: [{ id: leadQuoted.id, before: ws.data.state.leads[0], after: leadQuoted }],
        },
      },
    });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    console.log('ok register send');

    const future = new Date(Date.now() + 7 * 86400000).toLocaleDateString('sv-SE');
    const approvalDraft = {
      no: 'PENDING', leadId: lead.id, productId: product.id, listPrice: product.fob,
      requestedPrice: 9200, requestedQty: 10, reason: 'Repeat buyer price match',
      status: 'pending', requestedBy: salesId, requestedByName: '销售', createdAt: new Date().toISOString(),
    };
    ws = await sales.call('/api/workspace');
    r = await sales.call('/api/workspace', {
      method: 'PUT',
      body: { revision: ws.data.revision, operation: 'approvals', changes: { approvals: [{ no: 'PENDING', before: null, after: { ...approvalDraft, listPrice: 20000, requestedPrice: 12000 } }] } },
    });
    assert.equal(r.status, 422, 'approval price must be below list');
    console.log('ok approval above list rejected');

    r = await sales.call('/api/workspace', {
      method: 'PUT',
      body: { revision: ws.data.revision, operation: 'approvals', changes: { approvals: [{ no: 'PENDING', before: null, after: approvalDraft }] } },
    });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const approvalNo = r.data.issued;
    assert.match(approvalNo, /^AP-\d{4}-\d{6}$/);
    console.log('ok sales approval request', approvalNo);

    ws = await sales.call('/api/workspace');
    r = await sales.call('/api/workspace', {
      method: 'PUT',
      body: { revision: ws.data.revision, operation: 'approvals', changes: { approvals: [{ no: 'PENDING', before: null, after: { ...approvalDraft, requestedPrice: 9000 } }] } },
    });
    assert.equal(r.status, 409, 'only one pending request per lead/product');
    console.log('ok duplicate pending denied');

    const pendingApproval = ws.data.state.approvals.find((a) => a.no === approvalNo);
    const localApproval = { ...approvalDraft, no: approvalNo };
    r = await sales.call('/api/workspace', {
      method: 'PUT',
      body: {
        revision: ws.data.revision,
        operation: 'save',
        changes: {
          approvals: [{
            no: approvalNo, before: localApproval,
            after: { ...localApproval, status: 'approved', approvedPrice: 9200, approvedQty: 10, validUntil: future, decisionNote: '', decidedBy: salesId, decidedByName: '销售', decidedAt: new Date().toISOString() },
          }],
        },
      },
    });
    assert.equal(r.status, 403, 'sales cannot approve');
    console.log('ok sales cannot approve');

    ws = await manager.call('/api/workspace');
    r = await manager.call('/api/workspace', {
      method: 'PUT',
      body: {
        revision: ws.data.revision,
        operation: 'save',
        changes: {
          approvals: [{
            no: approvalNo, before: localApproval,
            after: { ...localApproval, status: 'approved', approvedPrice: 9200, approvedQty: 10, validUntil: future, decisionNote: 'Approved for repeat buyer', decidedBy: managerId, decidedByName: '经理', decidedAt: new Date().toISOString() },
          }],
        },
      },
    });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    console.log('ok manager approved');

    ws = await sales.call('/api/workspace');
    const approved = ws.data.state.approvals.find((a) => a.no === approvalNo);
    assert.equal(approved.status, 'approved');
    const unapprovedQuote = {
      no: 'PENDING', leadId: lead.id, productId: product.id, qty: 10, incoterm: 'FOB', port: 'Jebel Ali', validDays: 7,
      lines: [{ productId: product.id, productSnapshot: product, qty: 10, unitFob: 9200 }],
      companySettings: settings, freightVerified: false, unitFob: 9200, freight: 0, insurance: 0,
      subtotal: 92000, total: 92000, containers: 5, createdAt: new Date().toISOString(),
      buyerSnapshot: { name: 'Ahmed', company: 'Test Motors', country: 'UAE · Dubai' },
      productSnapshot: product,
    };
    r = await sales.call('/api/workspace', {
      method: 'PUT',
      body: { revision: ws.data.revision, operation: 'quotes', changes: { quotes: [{ no: 'PENDING', before: null, after: unapprovedQuote }] } },
    });
    assert.equal(r.status, 422, 'discounted quote requires approval');
    console.log('ok quote below list without approval rejected');

    r = await sales.call('/api/workspace', {
      method: 'PUT',
      body: {
        revision: ws.data.revision,
        operation: 'quotes',
        changes: {
          quotes: [{
            no: 'PENDING', before: null,
            after: {
              ...unapprovedQuote,
              lines: [{ productId: product.id, productSnapshot: product, qty: 11, unitFob: 9200, approvalId: approvalNo }],
              qty: 11, subtotal: 101200, total: 101200,
            },
          }],
        },
      },
    });
    assert.equal(r.status, 422, 'quantity over approval rejected');
    console.log('ok over-quantity rejected');

    const approvedQuote = {
      ...unapprovedQuote,
      lines: [{ productId: product.id, productSnapshot: product, qty: 10, unitFob: 9200, approvalId: approvalNo }],
    };
    r = await sales.call('/api/workspace', {
      method: 'PUT',
      body: { revision: ws.data.revision, operation: 'quotes', changes: { quotes: [{ no: 'PENDING', before: null, after: approvedQuote }] } },
    });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.match(r.data.issued, /^PI-\d{4}-\d{6}$/);
    console.log('ok approved-price quote', r.data.issued);
    const issuedRevision = r.data.revision;
    r = await sales.call('/api/workspace', {
      method: 'PUT',
      body: { revision: ws.data.revision, changes: { quotes: [{ no: 'PENDING', before: null, after: approvedQuote }] } },
    });
    assert.equal(r.status, 422, 'a second quote cannot reuse consumed quantity');
    assert.equal((await sales.call('/api/revision')).data.revision, issuedRevision);
    console.log('ok cumulative quantity and unchanged revision after rejection');

    ws = await sales.call('/api/workspace');
    const approvedForReject = ws.data.state.approvals.find((a) => a.no === approvalNo);
    const rejectRequest = {
      ...approvalDraft, no: 'PENDING', requestedPrice: 8800, requestedQty: 5, createdAt: new Date().toISOString(),
    };
    r = await sales.call('/api/workspace', {
      method: 'PUT',
      body: { revision: ws.data.revision, operation: 'approvals', changes: { approvals: [{ no: 'PENDING', before: null, after: rejectRequest }] } },
    });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const rejectNo = r.data.issued;
    ws = await manager.call('/api/workspace');
    const pendingReject = ws.data.state.approvals.find((a) => a.no === rejectNo);
    r = await manager.call('/api/workspace', {
      method: 'PUT',
      body: {
        revision: ws.data.revision,
        operation: 'save',
        changes: {
          approvals: [{
            no: rejectNo, before: pendingReject,
            after: { ...pendingReject, status: 'rejected', decisionNote: 'Below cost floor', decidedBy: managerId, decidedByName: '经理', decidedAt: new Date().toISOString() },
          }],
        },
      },
    });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    ws = await sales.call('/api/workspace');
    assert.equal(ws.data.state.approvals.find((a) => a.no === rejectNo).status, 'rejected');
    console.log('ok approval rejection');

    ws = await sales.call('/api/workspace');
    const signed = structuredClone(ws.data.state.leads[0]);
    signed.stage = 'won';
    signed.signedContractNo = 'SC-2026-000001';
    signed.signature = { signer: 'x', date: '2026-12-06', filename: 'x.png', attachment: 'data:image/png;base64,iVBORw0KGgo=' };
    r = await sales.call('/api/workspace', { method: 'PUT', body: { revision: ws.data.revision, operation: 'save', changes: { leads: [{ id: signed.id, before: ws.data.state.leads[0], after: signed }] } } });
    assert.equal(r.status, 403);
    console.log('ok sales cannot sign');

    r = await sales.call('/api/users');
    assert.equal(r.status, 403);
    r = await manager.call('/api/users');
    assert.equal(r.status, 403);
    r = await manager.call('/api/audit?limit=20');
    assert.equal(r.status, 200);
    r = await admin.call('/api/backups');
    assert.equal(r.status, 200);
    assert.ok(Array.isArray(r.data));
    console.log('ok role boundaries, audit, backups');

    const write = async (client, changes) => {
      const result=await client.call('/api/revision');
      return client.call('/api/workspace',{method:'PUT',body:{revision:result.data.revision,changes}});
    };
    assert.deepEqual((await sales.call('/api/workspace')).data.serials,{});
    assert.equal((await admin.call('/api/backups/2000-01-01.json')).status,404);
    const hidden={...lead,id:'L-private',ownerId:managerId,email:'private@example.test',phone:'+86 139 0000 1234'};
    assert.equal((await write(manager,{leads:[{id:hidden.id,before:null,after:hidden}]})).status,200);
    const duplicate={...hidden,id:'L-other',email:'',phone:'0086-13900001234'};
    const collision=await write(sales,{leads:[{id:duplicate.id,before:null,after:duplicate}]});
    assert.equal(collision.status,409);assert.ok(!JSON.stringify(collision.data).includes(hidden.id));
    const contract={no:'PENDING',leadId:lead.id,productId:product.id,amount:sentQuote.total,port:sentQuote.port,pay:settings.payment,
      snapshot:{q:sentQuote,product,qty:10,amount:sentQuote.total,port:sentQuote.port,pay:settings.payment,lead:{country:'UAE'}}};
    const issueContract=()=>write(manager,{contracts:[{no:'PENDING',before:null,after:contract}]});
    const first=await issueContract();assert.equal(first.status,200,JSON.stringify(first.data));const no=first.data.issued;
    assert.equal((await issueContract()).status,422);
    const current=(await manager.call('/api/workspace')).data.state.leads.find(l=>l.id===lead.id);
    const signedLead={...current,stage:'won',signedContractNo:no,signature:signed.signature};
    const sign=await write(manager,{leads:[{id:lead.id,before:current,after:signedLead}]});
    assert.equal(sign.status,200,JSON.stringify(sign.data));
    const saved=(await manager.call('/api/workspace')).data.state.leads.find(l=>l.id===lead.id);
    assert.ok(saved.signature.attachment.sha256);
    const event={id:'event1',contractNo:no,kind:'定金',date:new Date().toISOString().slice(0,10),cents:12345,note:'银行回单 T1'};
    assert.equal((await write(sales,{leads:[{id:lead.id,before:saved,after:{...saved,fulfillment:[event]}}]})).status,200);
    const exp=await admin.call('/api/workspace?export=1');
    assert.equal(exp.data.state.leads.find(l=>l.id===lead.id).signature.attachment,signed.signature.attachment);
    assert.equal(exp.data.state.leads.find(l=>l.id===lead.id).fulfillment[0].by,salesId);
    const pdfResult = process.env.TRADEPILOT_VERIFY_BROWSER==='1'
      ? await manager.call('/api/pdf?kind=quotes&no='+issued,{method:'POST'})
      : {status:200,data:{pdf:Buffer.from('%PDF-1.4 test').toString('base64')}};
    assert.equal(pdfResult.status,200,JSON.stringify(pdfResult.data));
    const pdf=pdfResult.data.pdf;assert.ok(Buffer.from(pdf,'base64').subarray(0,5).equals(Buffer.from('%PDF-')));
    assert.equal((await write(manager,{pdfArchive:[{no:issued,pdf}]})).status,200);
    const download=await fetch(base+'/api/file?kind=pdf&no='+issued,{headers:{Cookie:manager.cookie}});
    assert.equal(Buffer.from(await download.arrayBuffer()).toString('base64'),pdf);
    const snapshotNames=(await admin.call('/api/backups')).data;
    let withSignature=false;
    for(const name of snapshotNames){
      const snapshot=(await admin.call('/api/backups/'+name)).data;
      if(snapshot.state?.leads.some(l=>l.signature?.attachment===signed.signature.attachment)){withSignature=true;break;}
    }
    assert.ok(withSignature,'snapshot export must include signature bytes');
    const portable=(await admin.call('/api/workspace?export=1')).data;
    const restore=await admin.call('/api/workspace?restore=1',{method:'PUT',body:{operation:'restore',...portable}});
    assert.equal(restore.status,200,JSON.stringify(restore.data));
    assert.deepEqual((await admin.call('/api/workspace?export=1')).data.state,portable.state);
    const partial={...approvedQuote,qty:3,subtotal:27600,total:27600,lines:[{...approvedQuote.lines[0],qty:3}]};
    const approvedCopy={...approved,no:approvalNo.replace(/\d{6}$/,'999990')};
    const partialQuote={...partial,no:issued.replace(/\d{6}$/,'999990'),lines:[{...partial.lines[0],approvalId:approvedCopy.no}]};
    const fresh=(await admin.call('/api/workspace?export=1')).data;
    fresh.state.approvals.push(approvedCopy);
    fresh.state.quotes.push(partialQuote);
    assert.equal((await admin.call('/api/workspace?restore=1',{method:'PUT',body:{...fresh,operation:'restore'}})).status,200);
    const revoke={approvals:[{no:approvedCopy.no,before:approvedCopy,after:{...approvedCopy,status:'revoked'}}]};
    assert.equal((await write(sales,revoke)).status,403);
    assert.equal((await write(manager,revoke)).status,200);
    assert.equal((await write(manager,{quotes:[{no:'PENDING',before:null,after:{...partialQuote,no:'PENDING'}}]})).status,422);
    const expired={...quote,createdAt:new Date(Date.now()-15*86400000).toISOString()};
    const oldReceipt=await write(manager,{quotes:[{no:'PENDING',before:null,after:expired}]});
    assert.equal(oldReceipt.status,200);
    const oldQuote={...expired,no:oldReceipt.data.issued};
    const markSent=at=>write(manager,{quotes:[{no:oldQuote.no,before:oldQuote,after:{...oldQuote,sentAt:at,channel:'邮件'}}]});
    assert.equal((await markSent(new Date(Date.now()+3600000).toISOString())).status,422);
    const at=new Date().toISOString();assert.equal((await markSent(at)).status,200);
    assert.equal((await write(manager,{contracts:[{no:'PENDING',before:null,after:{...contract,snapshot:{...contract.snapshot,q:{...oldQuote,sentAt:at,channel:'邮件'}}}}]})).status,422);
    console.log('ok revoked remaining allowance, historical quote retained, future send and expired source blocked');
    const retired={...product,active:false};
    assert.equal((await write(manager,{products:[{id:product.id,before:product,after:retired}]})).status,200);
    assert.equal((await write(manager,{quotes:[{no:'PENDING',before:null,after:quote}]})).status,422);
    const historical=(await admin.call('/api/workspace')).data.state.quotes.find(q=>q.no===issued);
    assert.deepEqual(historical,sentQuote);
    console.log('ok private duplicate check, signed fulfillment, attachment download, snapshot/portable restore, retired product');
    if(process.env.TRADEPILOT_VERIFY_BROWSER==='1')await require('./browser-check')(base,manager.cookie,admin,product);
    console.log('\nALL TESTS PASSED');
  } catch (error) {
    console.error('\nTEST FAILED:', error.message);
    if (logs) console.error(logs);
    process.exitCode = 1;
  } finally {
    child.kill();
    await new Promise((resolve) => setTimeout(resolve, 300));
    fs.rmSync(dir, { recursive: true, force: true });
  }
})();
