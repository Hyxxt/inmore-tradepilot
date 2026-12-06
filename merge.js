'use strict';

const { isDeepStrictEqual: equal } = require('node:util');

const same = (a, b) => equal(a ?? null, b ?? null);
const isAdmin = (user) => user.role === 'admin';
const isManager = (user) => user.role === 'admin' || user.role === 'manager';
const isSales = (user) => user.role === 'sales';

function httpError(status, message, entity) {
  const error = new Error(message);
  error.status = status;
  if (entity) error.entity = entity;
  return error;
}
const deny = (message = '没有权限执行此操作') => httpError(403, message);
const conflict = (label, id) => httpError(409, `${label}${id ? `（${id}）` : ''}已被其他用户修改，请刷新后重试。`, { label, id });

function emptyState() {
  return { products: [], leads: [], quotes: [], contracts: [], approvals: [] };
}
const today = () => new Date().toLocaleDateString('sv-SE');

function accessibleLead(state, user, leadId) {
  const lead = state.leads.find((row) => row.id === leadId);
  if (!lead) return null;
  if (isSales(user) && lead.ownerId !== user.id) return null;
  return lead;
}

function canAccessDoc(state, user, no) {
  const doc = state.quotes.find((row) => row.no === no) || state.contracts.find((row) => row.no === no);
  if (!doc) return false;
  return !isSales(user) || !!accessibleLead(state, user, doc.leadId);
}

function filterStateForUser(state, user) {
  if (!state) return null;
  if (!isSales(user)) return { ...state, approvals: state.approvals || [] };
  const own = new Set(state.leads.filter((lead) => lead.ownerId === user.id).map((lead) => lead.id));
  const quotes = state.quotes.filter((quote) => own.has(quote.leadId));
  const contracts = state.contracts.filter((contract) => own.has(contract.leadId));
  const approvals = (state.approvals || []).filter((approval) => own.has(approval.leadId));
  const docs = new Set([...quotes.map((row) => row.no), ...contracts.map((row) => row.no)]);
  const pdfArchive = {};
  for (const [no, pdf] of Object.entries(state.pdfArchive || {})) if (docs.has(no)) pdfArchive[no] = pdf;
  return {
    ...state,
    approvals,
    leads: state.leads.filter((lead) => own.has(lead.id)),
    quotes,
    contracts,
    pdfArchive,
  };
}

function mergeMessages(beforeMsgs, currentMsgs, afterMsgs, user) {
  const beforeById = new Map(beforeMsgs.map((m) => [m.id, m]));
  const currentById = new Map(currentMsgs.map((m) => [m.id, m]));
  const merged = [...currentMsgs];

  for (const original of beforeMsgs) {
    const changed = afterMsgs.find((m) => m.id === original.id);
    if (!changed) throw conflict('客户消息', original.id);
    if (same(changed, original)) continue;
    const current = currentById.get(original.id);
    if (!current || !same(current, original)) throw conflict('客户消息', original.id);
    const index = merged.findIndex((m) => m.id === original.id);
    merged[index] = changed;
  }

  for (const message of afterMsgs) {
    if (beforeById.has(message.id) || currentById.has(message.id)) continue;
    merged.push(message.from === 'us'
      ? { ...message, by: user.id, byName: user.name }
      : message);
  }

  merged.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  return merged;
}

function mergeLead(before, current, after, user) {
  const out = structuredClone(current);
  out.messages = mergeMessages(before.messages || [], current.messages || [], after.messages || [], user);

  for (const key of Object.keys(after)) {
    if (key === 'messages') continue;
    if (same(before[key], after[key])) continue;
    const serverChanged = !same(before[key], current[key]);
    if (serverChanged && !same(current[key], after[key])) {
      throw conflict(`客户「${current.name}」的 ${key} 字段`, current.id);
    }
    out[key] = after[key];
  }
  return out;
}

function mergeDoc(current, before, after, label, id) {
  const out = structuredClone(current);
  for (const key of Object.keys(after)) {
    if (same(before[key], after[key])) continue;
    const serverChanged = !same(before[key], current[key]);
    if (serverChanged && !same(current[key], after[key])) throw conflict(label, id);
    out[key] = after[key];
  }
  return out;
}

function checkContact(leads, lead, previous = {}) {
  const email = value => String(value || '').trim().toLowerCase();
  const phone = value => String(value || '').replace(/[^0-9]/g,'').replace(/^00/,'');
  for (const [field,normalize] of [['email',email],['phone',phone]]) {
    const value=normalize(lead[field]);
    if (value && value!==normalize(previous[field]) && leads.some(l=>l.id!==lead.id && normalize(l[field])===value))
      throw httpError(409,'该联系方式已在客户台账中存在，请核对后联系经理');
  }
}
function summarizeLead(lead, action) {
  return { id: lead.id, name: lead.name, action, stage: lead.stage };
}

function applyChanges({ current, changes, user, users }) {
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) {
    throw httpError(400, '变更格式错误');
  }
  for (const key of ['products', 'leads', 'quotes', 'contracts', 'approvals', 'pdfArchive']) {
    if (changes[key] !== undefined && !Array.isArray(changes[key])) throw httpError(400, `变更 ${key} 格式错误`);
  }
  if (changes.leads && changes.leads.length > 200) throw httpError(413, '单次客户变更过多');
  if (changes.pdfArchive && changes.pdfArchive.length > 4) throw httpError(413, '单次附件过多');

  const state = structuredClone(current || emptyState());
  if (!Array.isArray(state.approvals)) state.approvals = [];
  const summary = { settings: false, products: [], leads: [], quotes: [], contracts: [], approvals: [], voided: [], pdf: [] };
  let newDocs = 0;

  if (changes.settings) {
    if (!isManager(user)) throw deny('只有经理或管理员可以修改公司设置');
    const before = changes.settings.before ?? null;
    const after = changes.settings.after ?? null;
    const now = state.settings ?? null;
    if (same(now, before)) state.settings = after;
    else if (same(after, before)) { /* nothing */ }
    else if (same(now, after)) { /* already applied */ }
    else throw conflict('公司设置');
    summary.settings = true;
  }

  if (changes.products) {
    if (!isManager(user)) throw deny('只有经理或管理员可以修改价格库');
    for (const change of changes.products) {
      if (!change || typeof change !== 'object' || !change.after || typeof change.after !== 'object') throw httpError(400, '价格库变更格式错误');
      if (change.before != null && typeof change.before !== 'object') throw httpError(400, '价格库变更格式错误');
      const index = state.products.findIndex((p) => p.id === change.id);
      if (change.before == null) {
        if (index >= 0) throw conflict('产品', change.id);
        state.products.push(change.after);
        summary.products.push(change.id);
        continue;
      }
      if (index < 0) throw conflict('产品', change.id);
      const now = state.products[index];
      if (same(now, change.before)) {
        state.products[index] = change.after;
        summary.products.push(change.id);
      } else if (same(change.after, change.before)) { /* nothing */ }
      else if (same(now, change.after)) { /* already applied */ }
      else throw conflict('产品', change.id);
    }
  }

  if (changes.leads) {
    for (const change of changes.leads) {
      if (!change || typeof change !== 'object' || !change.after || typeof change.after !== 'object') throw httpError(400, '客户变更格式错误');
      if (change.before != null && typeof change.before !== 'object') throw httpError(400, '客户变更格式错误');
      if (change.before == null) {
        const lead = structuredClone(change.after);
        let owner;
        if (isSales(user)) owner = user;
        else {
          const ownerId = lead.ownerId || user.id;
          owner = users.get(ownerId);
          if (!owner || !owner.active) throw httpError(422, '负责人无效');
        }
        lead.ownerId = owner.id;
        lead.owner = owner.name;
        lead.createdBy = user.id;
        lead.createdByName = user.name;
        lead.messages = (lead.messages || []).map((m) => m.from === 'us' ? { ...m, by: user.id, byName: user.name } : m);
        if (state.leads.some((row) => row.id === lead.id)) throw conflict('客户', lead.id);
        checkContact(state.leads,lead);
        if (lead.fulfillment?.length) throw httpError(422,'新客户不能包含履约记录');
        state.leads.push(lead);
        summary.leads.push(summarizeLead(lead, 'create'));
        continue;
      }

      const index = state.leads.findIndex((row) => row.id === change.id);
      if (index < 0) throw conflict('客户', change.id);
      const now = state.leads[index];
      const before = change.before;
      const after = structuredClone(change.after);

      if (isSales(user)) {
        if (now.ownerId !== user.id) throw deny('只能修改自己负责的客户');
        if (after.ownerId !== before.ownerId || after.owner !== before.owner) throw deny('只有经理或管理员可以分配客户');
        if (before.stage !== 'won' && after.stage === 'won') throw deny('只有经理或管理员可以确认签约');
      } else if (after.ownerId !== before.ownerId) {
        const owner = users.get(after.ownerId);
        if (!owner || !owner.active) throw httpError(422, '负责人无效');
        after.owner = owner.name;
      }

      const signingChanged = !same(before.signature, after.signature) || (before.stage !== 'won' && after.stage === 'won');
      if (signingChanged && !isManager(user)) throw deny('只有经理或管理员可以确认签约');

      if (!same(before.fulfillment,after.fulfillment)) {
        const prior=before.fulfillment || [], events=after.fulfillment;
        if (!Array.isArray(events) || events.length!==prior.length+1 || !same(events.slice(0,-1),prior)) throw deny('只能追加履约记录');
        const entry=events.at(-1);
        if (!now.signature || entry.contractNo!==now.signedContractNo) throw deny('请先登记合同签署');
        entry.by=user.id; entry.byName=user.name;
      }
      const merged = mergeLead(before, now, after, user);
      checkContact(state.leads,merged,now);
      state.leads[index] = merged;
      summary.leads.push(summarizeLead(merged, 'update'));
    }
  }

  if (changes.quotes) {
    for (const change of changes.quotes) {
      if (!change || typeof change !== 'object' || !change.after || typeof change.after !== 'object') throw httpError(400, '报价变更格式错误');
      if (change.before != null && typeof change.before !== 'object') throw httpError(400, '报价变更格式错误');
      if (change.before == null) {
        const quote = structuredClone(change.after);
        if (quote.no !== 'PENDING') throw httpError(422, '新报价编号无效');
        if (!accessibleLead(state, user, quote.leadId)) throw deny('无权为该客户创建报价');
        if (state.quotes.some((row) => row.no === quote.no)) throw conflict('报价', quote.no);
        state.quotes.push(quote);
        summary.quotes.push('PENDING');
        newDocs += 1;
        continue;
      }
      const index = state.quotes.findIndex((row) => row.no === change.no);
      if (index < 0) throw conflict('报价', change.no);
      const now = state.quotes[index];
      const before = change.before;
      const after = change.after;
      if (!accessibleLead(state, user, now.leadId)) throw deny('无权修改该报价');
      if (isSales(user)) {
        for (const key of Object.keys(after)) {
          if (same(before[key], after[key])) continue;
          if (!['sentAt', 'channel'].includes(key)) throw deny('销售只能登记报价发送信息');
        }
        if (after.voided && !before.voided) throw deny('只有经理或管理员可以作废报价');
      } else if (after.voided && !before.voided) {
        summary.voided.push(change.no);
      }
      state.quotes[index] = mergeDoc(now, before, after, '报价', change.no);
    }
  }

  if (changes.contracts) {
    for (const change of changes.contracts) {
      if (!change || typeof change !== 'object' || !change.after || typeof change.after !== 'object') throw httpError(400, '合同变更格式错误');
      if (change.before != null && typeof change.before !== 'object') throw httpError(400, '合同变更格式错误');
      if (change.before == null) {
        const contract = structuredClone(change.after);
        if (contract.no !== 'PENDING') throw httpError(422, '新合同编号无效');
        if (!accessibleLead(state, user, contract.leadId)) throw deny('无权为该客户创建合同');
        if (state.contracts.some((row) => row.no === contract.no)) throw conflict('合同', contract.no);
        state.contracts.push(contract);
        summary.contracts.push('PENDING');
        newDocs += 1;
        continue;
      }
      const index = state.contracts.findIndex((row) => row.no === change.no);
      if (index < 0) throw conflict('合同', change.no);
      const now = state.contracts[index];
      if (!accessibleLead(state, user, now.leadId)) throw deny('无权修改该合同');
      if (isSales(user)) throw deny('销售不能修改已保存的合同');
      if (change.after.voided && !change.before.voided) summary.voided.push(change.no);
      state.contracts[index] = mergeDoc(now, change.before, change.after, '合同', change.no);
    }
  }

  if (newDocs > 1) throw httpError(422, '一次请求只能生成一份单据');

  if (changes.approvals) {
    for (const change of changes.approvals) {
      if (!change || typeof change !== 'object' || !change.after || typeof change.after !== 'object') throw httpError(400, '审批变更格式错误');
      if (change.before != null && typeof change.before !== 'object') throw httpError(400, '审批变更格式错误');

      if (change.before == null) {
        const approval = structuredClone(change.after);
        if (approval.no !== 'PENDING') throw httpError(422, '新审批编号无效');
        if (!accessibleLead(state, user, approval.leadId)) throw deny('无权为该客户申请调价');
        const product = state.products.find((p) => p.id === approval.productId);
        if (!product) throw httpError(422, '车型无效');
        if (product.active===false) throw httpError(422,'车型已停用');
        const listPrice = product.fob;
        if (!Number.isSafeInteger(approval.requestedPrice) || approval.requestedPrice <= 0 || approval.requestedPrice >= listPrice) {
          throw httpError(422, '申请价格必须低于价目表');
        }
        if (!Number.isSafeInteger(approval.requestedQty) || approval.requestedQty < 1 || approval.requestedQty > 999) {
          throw httpError(422, '申请数量须为 1–999 的整数');
        }
        if (typeof approval.reason !== 'string' || !approval.reason.trim() || approval.reason.length > 2000) {
          throw httpError(422, '请填写申请原因（2000 字以内）');
        }
        if (state.approvals.some((row) => row.leadId === approval.leadId && row.productId === approval.productId && row.status === 'pending')) {
          throw httpError(409, '该客户和车型已有待审批申请');
        }
        approval.listPrice = listPrice;
        approval.status = 'pending';
        approval.requestedBy = user.id;
        approval.requestedByName = user.name;
        approval.createdAt = typeof approval.createdAt === 'string' && Number.isFinite(Date.parse(approval.createdAt))
          ? approval.createdAt
          : new Date().toISOString();
        delete approval.approvedPrice;
        delete approval.approvedQty;
        delete approval.validUntil;
        delete approval.decidedBy;
        delete approval.decidedByName;
        delete approval.decidedAt;
        delete approval.decisionNote;
        state.approvals.push(approval);
        summary.approvals.push('PENDING');
        newDocs += 1;
        continue;
      }

      const index = state.approvals.findIndex((row) => row.no === change.no);
      if (index < 0) throw conflict('审批单', change.no);
      const now = state.approvals[index];
      const before = change.before;
      const after = change.after;
      if (!accessibleLead(state, user, now.leadId)) throw deny('无权处理该审批单');
      if (!same(now, before)) {
        if (same(now, after)) continue;
        throw conflict('审批单', change.no);
      }
      if (now.status==='approved' && after.status==='revoked') {
        if (!isManager(user)) throw deny('只有经理或管理员可提前终止审批');
        const used=state.quotes.filter(q=>!q.voided).flatMap(q=>q.lines||[q]).filter(l=>l.approvalId===now.no).reduce((n,l)=>n+l.qty,0);
        if(used>=now.approvedQty) throw httpError(422,'批准数量已全部使用');
        state.approvals[index]={...now,status:'revoked',revokedBy:user.id,revokedByName:user.name,revokedAt:new Date().toISOString()};
        summary.approvals.push(now.no);
        continue;
      }
      if (before.status !== 'pending' || now.status !== 'pending') throw httpError(409, '审批单已处理');
      if (!['approved', 'rejected', 'cancelled'].includes(after.status)) throw httpError(422, '审批状态无效');
      if (isSales(user) && (after.status !== 'cancelled' || now.requestedBy !== user.id)) {
        throw deny('只有经理或管理员可以批准或拒绝，申请人只能撤回');
      }
      const decisionFields = new Set(['status', 'approvedPrice', 'approvedQty', 'validUntil', 'decisionNote', 'decidedBy', 'decidedByName', 'decidedAt']);
      for (const key of Object.keys(after)) {
        if (!decisionFields.has(key) && !same(before[key], after[key])) throw deny('审批申请信息不可修改');
      }

      const next = { ...now, status: after.status };
      if (after.status === 'approved') {
        const product=state.products.find(p=>p.id===now.productId);
        if(!product || product.active===false || after.approvedPrice>=product.fob)throw httpError(422,'请核对当前车型状态和最新价目表');
        if (!Number.isSafeInteger(after.approvedPrice) || after.approvedPrice <= 0 || after.approvedPrice >= now.listPrice) {
          throw httpError(422, '批准价格必须低于申请时的价目表');
        }
        if (!Number.isSafeInteger(after.approvedQty) || after.approvedQty < 1 || after.approvedQty > now.requestedQty) {
          throw httpError(422, '批准数量须在申请数量以内');
        }
        if (!/^\d{4}-\d{2}-\d{2}$/.test(after.validUntil || '') || after.validUntil < today()) {
          throw httpError(422, '有效期不能早于今天');
        }
        const maxDate = new Date(Date.now() + 90 * 86400000).toLocaleDateString('sv-SE');
        if (after.validUntil > maxDate) throw httpError(422, '有效期最多 90 天');
        next.approvedPrice = after.approvedPrice;
        next.approvedQty = after.approvedQty;
        next.validUntil = after.validUntil;
        next.decisionNote = String(after.decisionNote || '').trim().slice(0, 2000);
      } else if (after.status === 'rejected') {
        const note = String(after.decisionNote || '').trim();
        if (!note) throw httpError(422, '请填写拒绝原因');
        next.decisionNote = note.slice(0, 2000);
        delete next.approvedPrice;
        delete next.approvedQty;
        delete next.validUntil;
      } else {
        next.decisionNote = String(after.decisionNote || '').trim().slice(0, 2000);
        delete next.approvedPrice;
        delete next.approvedQty;
        delete next.validUntil;
      }
      next.decidedBy = user.id;
      next.decidedByName = user.name;
      next.decidedAt = new Date().toISOString();
      state.approvals[index] = next;
      summary.approvals.push(now.no);
    }
  }

  if (newDocs > 1) throw httpError(422, '一次请求只能生成一份单据');

  if (changes.pdfArchive) {
    state.pdfArchive = state.pdfArchive || {};
    for (const item of changes.pdfArchive) {
      if (!item || typeof item.no !== 'string' || typeof item.pdf !== 'string') throw httpError(400, '归档格式错误');
      if (item.pdf.length > 8 * 1024 * 1024) throw httpError(413, 'PDF 过大');
      if (!canAccessDoc(state, user, item.no)) throw deny('无权归档该单据');
      if (state.pdfArchive[item.no] && state.pdfArchive[item.no] !== item.pdf) throw conflict('PDF 归档', item.no);
      if (!state.pdfArchive[item.no]) {
        state.pdfArchive[item.no] = item.pdf;
        summary.pdf.push(item.no);
      }
    }
  }

  return { state, summary };
}

module.exports = {
  applyChanges,
  filterStateForUser,
  canAccessDoc,
  accessibleLead,
  isAdmin,
  isManager,
  isSales,
};
