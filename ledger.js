'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { isDeepStrictEqual: equal } = require('node:util');
const invalid = message => { const error = new Error(message); error.status = 422; throw error; };
const requireValue = (ok, message) => { if (!ok) invalid(message); };
const positive = n => Number.isSafeInteger(n) && n > 0;
const nonnegative = n => Number.isSafeInteger(n) && n >= 0;
const present = s => typeof s === 'string' && !!s.trim() && s.length <= 4096;
const dateOnly = /^\d{4}-\d{2}-\d{2}$/;
const today = () => new Date().toLocaleDateString('sv-SE');
function index(rows, key) {
  requireValue(Array.isArray(rows), '记录集格式错误');
  const map = new Map();
  for (const row of rows) {
    requireValue(row && present(row[key]) && !map.has(row[key]), '记录编号缺失或重复');
    map.set(row[key], row);
  }
  return map;
}

const isRef = value => value && typeof value==='object' && /^[a-f0-9]{64}$/.test(value.sha256);
function validate(s) {
  requireValue(s && typeof s === 'object', '缺少台账');
  const products = index(s.products, 'id'), leads = index(s.leads, 'id');
  const quotes = index(s.quotes, 'no'), contracts = index(s.contracts, 'no');
  const approvals = index(s.approvals || [], 'no');
  if (s.settings) {
    requireValue(['seller','bank','address','payment'].every(k=>present(s.settings[k])) && positive(s.settings.validDays) && s.settings.validDays<=365,'公司设置格式错误');
  }
  for (const [no,pdf] of Object.entries(s.pdfArchive || {})) requireValue((quotes.has(no)||contracts.has(no)) && (isRef(pdf) || typeof pdf==='string' && /^JVBERi0[A-Za-z0-9+/=]+$/.test(pdf)),'PDF 归档无效');
  for (const p of products.values()) requireValue(present(p.name) && [p.fob,p.moq,p.per40,p.leadDays].every(positive) && Array.isArray(p.aliases), '产品名称、价格、起订量或装载量无效');
  for (const l of leads.values()) {
    requireValue(present(l.name) && ['inquiry','quoted','negotiating','won'].includes(l.stage), '客户或阶段无效');
    if(l.signature) requireValue(l.stage==='won' && present(l.signedContractNo) && present(l.signature.signer) && /^\d{4}-\d{2}-\d{2}$/.test(l.signature.date) && (isRef(l.signature.attachment) || typeof l.signature.attachment==='string' && /^data:(application\/pdf|image\/(png|jpeg));base64,[A-Za-z0-9+/=]+$/.test(l.signature.attachment) && l.signature.attachment.length<=4200000),'签署附件或记录无效');
    for (const key of ['email','phone','address','tax','owner','nextAction','company','port','country']) requireValue(l[key]==null || typeof l[key]==='string' && l[key].length<=4096,'客户资料过长');
    if(l.fulfillment) {
      index(l.fulfillment,'id');
      for(const e of l.fulfillment) {
        requireValue(l.signature && e.contractNo===l.signedContractNo && ['定金','生产/备车','订舱/船期','尾款','提单归档'].includes(e.kind) && dateOnly.test(e.date) && present(e.note) && e.note.length<=2000 && present(e.by) && present(e.byName),'履约记录无效');
        if(['定金','尾款'].includes(e.kind)) requireValue(positive(e.cents),'收款金额无效');
      }
    }
    index(l.messages,'id');
    for (const m of l.messages) requireValue(['them','us'].includes(m.from) && typeof m.text === 'string' && m.text.length <= 100000 && Number.isFinite(Date.parse(m.at)), '消息内容或时间无效');
    if (l.signedContractNo) requireValue(!contracts.get(l.signedContractNo)?.voided && contracts.get(l.signedContractNo)?.leadId === l.id, '签约合同引用无效');
  }
  for (const a of approvals.values()) {
    requireValue(leads.has(a.leadId) && products.has(a.productId), '审批单引用无效');
    requireValue(['pending','approved','rejected','cancelled','revoked'].includes(a.status), '审批状态无效');
    requireValue(present(a.requestedBy) && present(a.requestedByName), '审批申请人无效');
    requireValue(positive(a.listPrice) && positive(a.requestedPrice) && a.requestedPrice < a.listPrice, '审批价格无效');
    requireValue(positive(a.requestedQty) && a.requestedQty <= 999, '审批数量无效');
    requireValue(typeof a.reason === 'string' && !!a.reason.trim() && a.reason.length <= 2000, '审批原因无效');
    requireValue(Number.isFinite(Date.parse(a.createdAt)), '审批时间无效');
    if (['approved','revoked'].includes(a.status)) {
      if(a.status==='revoked') requireValue(present(a.revokedBy) && present(a.revokedByName) && Number.isFinite(Date.parse(a.revokedAt)),'终止记录无效');
      requireValue(positive(a.approvedPrice) && a.approvedPrice < a.listPrice, '批准价格无效');
      requireValue(positive(a.approvedQty) && a.approvedQty <= a.requestedQty, '批准数量无效');
      requireValue(dateOnly.test(a.validUntil || ''), '审批有效期无效');
      requireValue(present(a.decidedBy) && present(a.decidedByName) && Number.isFinite(Date.parse(a.decidedAt)), '审批决定无效');
    } else if (a.status === 'rejected') {
      requireValue(present(a.decidedBy) && present(a.decidedByName) && Number.isFinite(Date.parse(a.decidedAt)), '审批决定无效');
      requireValue(typeof a.decisionNote === 'string' && !!a.decisionNote.trim() && a.decisionNote.length <= 2000, '请填写拒绝原因');
    } else if (a.status === 'cancelled') {
      requireValue(present(a.decidedBy) && present(a.decidedByName) && Number.isFinite(Date.parse(a.decidedAt)), '审批决定无效');
    } else {
      requireValue(!a.approvedPrice && !a.approvedQty && !a.validUntil && !a.decidedAt, '待审批单包含决定信息');
    }
  }
  for (const q of quotes.values()) {
    requireValue(leads.has(q.leadId) && products.has(q.productId) && ['FOB','CIF','CFR'].includes(q.incoterm), '报价引用无效');
    const lines = q.lines || [q];
    requireValue(Array.isArray(lines) && lines.length && lines.every(i => products.has(i.productId) && positive(i.qty) && positive(i.unitFob)), '报价项目无效');
    requireValue(positive(q.total) && nonnegative(q.freight) && nonnegative(q.insurance) && q.subtotal === lines.reduce((n,i)=>n+i.qty*i.unitFob,0) && q.total === q.subtotal+q.freight+q.insurance,'报价金额不一致');
    if (q.companySettings) requireValue(q.incoterm === 'FOB' ? q.freight === 0 : q.freightVerified === true && present(q.port), '目的港及核实运费必填');
    const used = new Map();
    for (const line of lines) {
      if (!line.approvalId) continue;
      const a = approvals.get(line.approvalId);
      requireValue(a && ['approved','revoked'].includes(a.status) && a.leadId === q.leadId && a.productId === line.productId, '报价审批引用无效');
      requireValue(line.unitFob === a.approvedPrice, '审批价与报价不一致');
      const total = (used.get(a.no) || 0) + line.qty;
      requireValue(total <= a.approvedQty, '报价数量超过审批数量');
      used.set(a.no, total);
    }
  }
  for (const c of contracts.values()) {
    requireValue(leads.has(c.leadId) && products.has(c.productId) && positive(c.amount),'合同引用或金额无效');
    if (c.snapshot?.q) {
      const q = quotes.get(c.snapshot.q.no);
      requireValue(q && q.leadId === c.leadId && q.total === c.amount,'合同与来源报价不一致');
    }
  }
}

function commit(current,input,dir,storage) {
  const s = input.state, old = current.state;
  const serials = {...current.serials};
  const restoring = input.operation === 'restore';
  const issue = ['quotes','contracts','approvals'].includes(input.operation) ? input.operation : null;
  let issued;
  if (issue) {
    const docs = s?.[issue];
    const doc = docs?.at(-1);
    requireValue(doc?.no === 'PENDING','单据申请无效');
    const prefix = (issue === 'quotes' ? 'PI-' : issue === 'contracts' ? 'SC-' : 'AP-') + new Date().getFullYear() + '-';
    issued = prefix + String((serials[prefix] || 0)+1).padStart(6,'0');
    doc.no = issued;
    if (issue === 'contracts') {
      requireValue(doc.snapshot?.q?.sentAt && !doc.snapshot.q.voided,'请选择登记发送的报价');
      doc.snapshot.no = issued;
      const source = s.quotes.find(q=>q.no === doc.snapshot.q.no);
      requireValue(source && equal(source,doc.snapshot.q) && doc.pay === source.companySettings?.payment && doc.port === source.port,'合同条款与报价不一致');
      requireValue(!s.contracts.some(c=>c!==doc && !c.voided && c.snapshot?.q?.no===source.no),'该报价已有有效合同');
      const expiry=new Date(Date.parse(source.createdAt)+Number(source.validDays)*86400000);
      requireValue(Number.isFinite(expiry.getTime()) && expiry.toLocaleDateString('sv-SE')>=today(),'来源报价已过期，请重新报价');
      const used=new Map();
      for(const c of s.contracts){
        if(c.voided || !c.snapshot?.q)continue;
        const q=c.snapshot.q;
        for(const line of q.lines||[q])if(line.approvalId)used.set(line.approvalId,(used.get(line.approvalId)||0)+line.qty);
      }
      for(const line of source.lines||[source])if(line.approvalId){
        const approval=s.approvals.find(a=>a.no===line.approvalId);
        requireValue(approval && used.get(line.approvalId)<=approval.approvedQty,'有效合同累计数量超过审批数量');
      }
    } else if (issue === 'quotes') {
      requireValue(!doc.sentAt && !doc.voided && equal(doc.companySettings,s.settings),'新单据必须使用已保存设置');
      requireValue(present(doc.companySettings?.seller) && present(doc.companySettings?.address) && present(doc.companySettings?.payment) && present(doc.companySettings?.bank),'请填写公司、地址、收款资料及付款条款');
      const used = new Map();
      for (const line of doc.lines || [doc]) {
        const product = s.products.find(p=>p.id === line.productId);
        requireValue(product && product.active!==false,'车型已停用');
        if (line.approvalId) {
          const approval = (s.approvals || []).find(x=>x.no === line.approvalId);
          requireValue(approval && approval.status === 'approved' && approval.leadId === doc.leadId && approval.productId === line.productId, '审批单无效或不属于该客户/车型');
          requireValue(line.unitFob === approval.approvedPrice, '审批价与报价不一致');
          requireValue(product && approval.approvedPrice < product.fob, '审批价已不低于当前价目表');
          requireValue(line.qty <= approval.approvedQty, '报价数量超过审批数量');
          requireValue(approval.validUntil >= today(), '审批单已过期');
          used.set(approval.no, (used.get(approval.no) || 0) + line.qty);
        } else {
          requireValue(product && line.unitFob === product.fob, '低于价目表的价格需要审批');
        }
      }
      for (const previous of s.quotes) {
        if (previous === doc || previous.voided) continue;
        for (const line of previous.lines || [previous]) {
          if (used.has(line.approvalId)) used.set(line.approvalId, used.get(line.approvalId) + line.qty);
        }
      }
      for (const [no, qty] of used) {
        const approval = (s.approvals || []).find(x=>x.no === no);
        requireValue(qty <= approval.approvedQty, '有效报价累计数量超过审批数量');
      }
      requireValue(doc.insurance === (doc.incoterm === 'CIF' ? Math.round((doc.subtotal+doc.freight)*0.003) : 0),'保险金额无效');
    } else {
      requireValue(doc.status === 'pending' && !doc.decidedAt && !doc.approvedPrice && !doc.approvedQty && !doc.validUntil,'新审批单无效');
    }
  }
  // Clients may reuse their exact existing reference. New files must arrive as validated bytes.
  for(const [no,value] of Object.entries(s.pdfArchive||{}))
    if(isRef(value)) requireValue(equal(old?.pdfArchive?.[no],value),'PDF 文件引用无效');
  for(const lead of s.leads)if(isRef(lead.signature?.attachment)){
    const previous=old?.leads.find(l=>l.id===lead.id);
    requireValue(previous?.signedContractNo===lead.signedContractNo && equal(previous?.signature?.attachment,lead.signature.attachment),'签署件引用无效');
  }
  validate(s);
  for (const q of [...(s.quotes||[]),...(s.contracts||[]),...(s.approvals||[])]) {
    const m = /^(PI-\d{4}-|SC-\d{4}-|AP-\d{4}-)(\d+)$/.exec(q.no);
    if (m) serials[m[1]] = Math.max(serials[m[1]] || 0,Number(m[2]));
  }
  if (restoring) for (const [key,n] of Object.entries(input.serials || {})) {
    if (/^(PI|SC|AP)-\d{4}-$/.test(key) && nonnegative(n)) serials[key] = Math.max(n,serials[key] || 0);
  }
  if (!restoring) {
    for (const [no,pdf] of Object.entries(old?.pdfArchive||{})) requireValue(equal(s.pdfArchive?.[no],pdf),'已归档 PDF 不可覆盖');
    for (const l of old?.leads||[]) if(l.signature) {
      const updated=s.leads.find(item=>item.id===l.id);
      requireValue(updated?.signedContractNo===l.signedContractNo && equal(updated.signature,l.signature),'签署证据不可覆盖');
    }
    for (const kind of ['quotes','contracts']) {
      const previous = old?.[kind] || [];
      const docs = index(s[kind],'no');
      requireValue(docs.size === previous.length + Number(issue === kind),'单据数量异常，请使用归档恢复入口');
      for (const prior of previous) {
        const next = docs.get(prior.no);
        requireValue(next,'历史单据不得删除');
        const allowed = {...prior};
        if(!prior.voided && next.voided){
          requireValue(present(next.voided.reason) && Number.isFinite(Date.parse(next.voided.at)),'作废原因及时间必填');
          requireValue(kind==='quotes' ? !s.contracts.some(c=>!c.voided && c.snapshot?.q?.no===prior.no) : !s.leads.some(l=>l.signedContractNo===prior.no),'已有生效下游单据');
          allowed.voided=next.voided;
        }
        if (kind === 'quotes' && !prior.voided && !prior.sentAt && next.sentAt) {
          requireValue(Number.isFinite(Date.parse(next.sentAt)) && Date.parse(next.sentAt)<=Date.now()+60000 && present(next.channel),'缺少发送记录或发送时间晚于当前时间');
          Object.assign(allowed,{sentAt:next.sentAt,channel:next.channel});
        }
        requireValue(equal(allowed,next),'已保存单据不可改写');
      }
    }
    {
      const previous = old?.approvals || [];
      const docs = index(s.approvals || [],'no');
      requireValue(docs.size === previous.length + Number(issue === 'approvals'),'审批单数量异常，请使用归档恢复入口');
      for (const prior of previous) {
        const next = docs.get(prior.no);
        requireValue(next,'历史审批单不得删除');
        if (equal(prior,next)) continue;
        if(prior.status==='approved' && next.status==='revoked'){
          requireValue(equal({...prior,status:'revoked',revokedBy:next.revokedBy,revokedByName:next.revokedByName,revokedAt:next.revokedAt},next),'终止操作不能更改审批条款');
          continue;
        }
        requireValue(prior.status === 'pending' && ['approved','rejected','cancelled'].includes(next.status),'已处理的审批单不可改写');
        const allowed = {...prior,status:next.status};
        if (next.decisionNote !== undefined) allowed.decisionNote = next.decisionNote;
        if (next.status === 'approved') {
          Object.assign(allowed,{approvedPrice:next.approvedPrice,approvedQty:next.approvedQty,validUntil:next.validUntil});
        }
        Object.assign(allowed,{decidedBy:next.decidedBy,decidedByName:next.decidedByName,decidedAt:next.decidedAt});
        for (const key of Object.keys(allowed)) if (allowed[key] === undefined) delete allowed[key];
        requireValue(equal(allowed,next),'审批单不可改写');
      }
    }
    const oldVoids=new Set((old?.quotes||[]).filter(q=>q.voided).map(q=>q.no));
    const voidedLeads=new Set(s.quotes.filter(q=>q.voided && !oldVoids.has(q.no)).map(q=>q.leadId));
    for (const l of s.leads) {
      const before = old?.leads.find(x=>x.id === l.id);
      if (before?.stage === l.stage && !voidedLeads.has(l.id)) continue;
      if (['quoted','negotiating'].includes(l.stage)) requireValue(s.quotes.some(q=>q.leadId === l.id && q.sentAt && !q.voided),'请先登记报价发送');
      if (l.stage === 'won') requireValue(present(l.signature?.signer) && /^\d{4}-\d{2}-\d{2}$/.test(l.signature?.date) && (isRef(l.signature?.attachment) || /^data:(application\/pdf|image\/(png|jpeg));base64,[A-Za-z0-9+/=]+$/.test(l.signature?.attachment || '')) && present(l.signedContractNo),'签署人、日期、合同及附件必填');
    }
  }
  const documentChanged = old && (
    ['quotes','contracts'].some(k=>s[k].some((d,i)=>!!d.voided !== !!old[k][i]?.voided))
    || (s.approvals||[]).some((a,i)=>a.status !== (old.approvals||[])[i]?.status)
    || Object.keys(s.pdfArchive||{}).length !== Object.keys(old.pdfArchive||{}).length
  );
  const next = {revision:current.revision+1,serials,state:s};
  const snapshots = path.join(dir,'snapshots');
  fs.mkdirSync(snapshots,{recursive:true});
  const day = new Date().toLocaleDateString('sv-SE');
  const saveCopy = (name,data) => {
    const dest = path.join(snapshots,name+'.json');
    // 快照是业务层 JSON（附件以 sha256 引用保存），不是直接拷库文件，因此不会撕裂 WAL 事务。
    const tmp = `${dest}.${process.pid}.tmp`;
    const fd = fs.openSync(tmp,'w');
    try { fs.writeFileSync(fd,JSON.stringify(storage.convert(data))); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(tmp,dest);
    try { const dh=fs.openSync(snapshots,'r'); try{fs.fsyncSync(dh);}finally{fs.closeSync(dh);} } catch { /* 目录 fsync 仅 POSIX 生效 */ }
  };
  if (old && (issue || documentChanged || restoring || !equal(old.settings,s.settings) || !equal(old.products,s.products) || old.leads.some(l=>l.stage !== s.leads.find(x=>x.id === l.id)?.stage))) saveCopy(day+'-r'+current.revision,current);
  if (!fs.existsSync(path.join(snapshots,day+'.json'))) saveCopy(day,old ? current : next);
  const stored=storage.write(next);
  const cutoff = Date.now()-30*86400000;
  try {
    const snapshotsByAge = fs.readdirSync(snapshots).filter(name=>/^\d{4}-\d\d-\d\d(?:-r\d+)?\.json$/.test(name))
      .map(name=>({name, time:fs.statSync(path.join(snapshots,name)).mtimeMs})).sort((a,b)=>b.time-a.time);
    snapshotsByAge.forEach(({name,time},i)=>{if(i>=100 || time<cutoff) fs.unlinkSync(path.join(snapshots,name));});
  } catch (error) { console.warn('Snapshot cleanup failed:', error.message); }
  return {revision:next.revision,issued,workspace:stored};
}
module.exports = { commit, validate };
