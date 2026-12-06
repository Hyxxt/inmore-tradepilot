'use strict';

const companyDefault = { seller:'佛山市玫墨贸易有限公司',address:'',bank:'',payment:'30% T/T deposit, balance against B/L copy',validDays:7 };
const company = () => ({...companyDefault,...state.settings});
const localDate = (date=new Date()) => date.toLocaleDateString('sv-SE');
const localMinute = () => new Date(Date.now()-new Date().getTimezoneOffset()*60000).toISOString().slice(0,16);
const roleLabel = (role) => ({admin:'管理员',manager:'经理',sales:'销售'}[role] || role || '');
const field = (title,input) => '<label class="field"><span>'+esc(title)+'</span>'+input+'</label>';
function input(name,value='',attrs='') {
  return '<input name="'+name+'" value="'+esc(value)+'" maxlength="512" '+attrs+'>';
}
function area(name,value='',attrs='') {
  return '<textarea name="'+name+'" rows="3" maxlength="4096" '+attrs+'>'+esc(value)+'</textarea>';
}
function options(rows,selected='') {
  return rows.map(([v,title])=>'<option value="'+esc(v)+'" '+(v===selected?'selected':'')+'>'+esc(title)+'</option>').join('');
}
function formDialog(title,fields,onSubmit,action='保存') {
  const box=document.createElement('dialog');
  box.className='work-dialog';
  box.innerHTML='<form><h2>'+esc(title)+'</h2>'+fields+'<p role="alert"></p><footer><button type="button" class="btn btn-ghost">取消</button><button class="btn btn-primary">'+esc(action)+'</button></footer></form>';
  document.body.append(box);
  box.onclose=()=>box.remove();
  box.querySelector('[type=button]').onclick=()=>box.close();
  box.querySelector('form').onsubmit=async event=>{
    event.preventDefault();
    const form=event.target;
    const submit=form.querySelector('.btn-primary');
    submit.disabled=true;
    try {await onSubmit(Object.fromEntries(new FormData(form)),form);box.close();}
    catch(error){box.querySelector('[role=alert]').textContent=error.message;}
    finally {submit.disabled=false;}
  };
  box.showModal();
}

const contacts = [['phone','电话 / WhatsApp'],['email','邮箱'],['address','买方地址'],['tax','税号'],['followDate','下次跟进'],['nextAction','下一步动作']];
function contactFields(l) {
  let html = contacts.map(([k,title])=>field(title,input(k,l[k]||'',k==='email'?'type="email"':k==='followDate'?'type="date"':''))).join('');
  if (l.id) {
    if (isManager()) {
      html = field('负责人','<select name="ownerId">'
        + options(ownerOptions.map((u)=>[u.id,u.name+' · '+roleLabel(u.role)]),l.ownerId||'')
        + '</select>') + html;
    } else {
      html = field('负责人','<input value="'+esc(l.owner||'未分配')+'" disabled>') + html;
    }
  }
  return html;
}
function editLead(l) {
  if (!l) return;
  formDialog('联系资料与跟进安排',contactFields(l),async values=>{
    Object.assign(l,values);
    if (values.ownerId) {
      const owner=ownerOptions.find((u)=>u.id===values.ownerId);
      if (owner) l.owner=owner.name;
    }
    if(!await save())return; renderAll(); renderToday(); toast('客户资料已保存');
  });
}
function renderToday() {
  const today=localDate(), active=state.leads.filter(l=>l.stage!=='won');
  const sections=[['逾期',l=>l.followDate && l.followDate<today],['今天到期',l=>l.followDate===today],['尚未安排',l=>!l.followDate],['后续安排',l=>l.followDate>today]];
  const groups=sections.map(([title,filter])=>({title,rows:active.filter(filter).sort((a,b)=>(a.followDate||'').localeCompare(b.followDate||''))}));
  const summary='<div class="today-summary">'+groups.map((g,i)=>'<span class="'+(g.rows.length?'':'is-zero')+'">'+g.title+' <b>'+g.rows.length+'</b></span>'+(i<groups.length-1?'<span class="sep">·</span>':'')).join('')+'</div>';
  const rowHTML=l=>{
    const last=lastMessage(l);
    const next=(l.nextAction||'').trim();
    return '<div class="work-row"><div><b>'+esc(l.company||l.name)+'</b><p>'+esc(l.name)+' · '+esc(l.owner||'待分配')+' · '+esc(l.followDate||'待排期')+'</p>'
      +'<div class="work-next'+(next?'':' is-empty')+'"><span>下一步</span><strong>'+esc(next||'未填写下一步动作')+'</strong></div>'
      +(last?'<p class="work-last">'+esc((last.text||'').slice(0,140))+'</p>':'')
      +'</div><div><button class="btn btn-ghost" data-edit="'+esc(l.id)+'">安排</button> <button class="btn btn-primary" data-open="'+esc(l.id)+'">会话</button></div></div>';
  };
  const cards=groups.filter(g=>g.rows.length).map(g=>'<section class="work-group"><h2>'+g.title+' <small>'+g.rows.length+'</small></h2>'+g.rows.map(rowHTML).join('')+'</section>');
  const root=$('#todayList');
  root.innerHTML=summary+(cards.length?cards.join(''):'<section class="work-group today-empty"><h2>今天没有需要跟进的客户</h2><p class="quiet">新建询盘，或去收件箱处理已有客户。</p><div class="actions"><button class="btn btn-primary" id="todayCreate" type="button">新建询盘</button><button class="btn btn-ghost" id="todayInbox" type="button">去询盘</button></div></section>');
  root.onclick=e=>{const b=e.target.closest('button');if(!b)return;if(b.dataset.edit)editLead(leadById(b.dataset.edit));else if(b.dataset.open)openLead(b.dataset.open);};
  $('#todayCreate')?.addEventListener('click',openModal);
  $('#todayInbox')?.addEventListener('click',()=>switchView('inbox'));
}

const DEMO_BUYERS = [
  ['Ahmed Al-Farsi','Al-Farsi Motors','UAE · Dubai','Jebel Ali','ahmed@example.com','+971 50 000 0000'],
  ['Carlos Mendoza','Autos del Pacífico','Mexico · Manzanillo','Manzanillo','carlos@example.com','+52 33 0000 0000'],
  ['Dmitri Volkov','TransAuto LLC','Russia · Novorossiysk','Novorossiysk','dmitri@example.com','+7 900 000 0000'],
  ['Sarah Wanjiku','Nairobi Auto Hub','Kenya · Nairobi','Mombasa','sarah@example.com','+254 700 000000'],
  ['Luis Herrera','AndesEV','Chile · Santiago','Valparaíso','luis@example.com','+56 9 0000 0000'],
  ['Fatima Bello','Lagos EV Center','Nigeria · Lagos','Lagos','fatima@example.com','+234 800 000 0000'],
  ['Omar Haddad','Gulf Auto Import','UAE · Dubai','Jebel Ali','omar@example.com','+971 50 000 0001'],
  ['Elena Petrova','Baltic Motors','Latvia · Riga','Hamburg','elena@example.com','+371 2000 0000'],
  ['Miguel Santos','Brasil EV','Brazil · São Paulo','Santos','miguel@example.com','+55 11 0000 0000'],
  ['Aisha Rahman','Karachi Auto','Pakistan · Karachi','Karachi','aisha@example.com','+92 300 0000000'],
  ['John Mensah','Accra Mobility','Ghana · Accra','Lagos','john@example.com','+233 20 000 0000'],
  ['Youssef Karim','Casablanca Motors','Morocco · Casablanca','Casablanca','youssef@example.com','+212 600 000000'],
  ['Priya Nair','Chennai Imports','India · Chennai','Karachi','priya@example.com','+91 90000 00000'],
  ['Tomás Rojas','Santiago Fleet','Chile · Santiago','San Antonio','tomas@example.com','+56 9 0000 0001'],
  ['Nurlan Sadykov','Almaty Auto','Kazakhstan · Almaty','Hamburg','nurlan@example.com','+7 700 000 0000'],
  ['Grace Mwangi','Mombasa Motors','Kenya · Mombasa','Mombasa','grace@example.com','+254 710 000000'],
  ['Ali Hassan','Djibouti Fleet','Djibouti · Djibouti','Djibouti','ali@example.com','+253 77 000000'],
  ['Sofia Rossi','Milano Auto','Italy · Milan','Hamburg','sofia@example.com','+39 02 0000 0000'],
];

function demoDate(offsetDays) {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);
  return date.toLocaleDateString('sv-SE');
}

function buildDemoLeads() {
  const now = Date.now();
  const products = state.products.length ? state.products : [{ name: 'electric SUV' }];
  const quantities = [20,10,6,8,5,12,24,4,15,30,7,18,9,3,40,11,2,25];
  const followOffsets = [-3,0,0,2,5,null,1,-1,7,null,3,0,null,4,-2,10,1,null];
  const actions = [
    `发送 FOB 参考价并确认 ${new Date().getFullYear()} 款`,'核对海运费后发 CIF 报价','确认 MOQ 与交期','安排 40HQ 混装方案',
    '','发送完整规格书','确认付款条款','跟进 3% 折扣申请','准备形式发票','',
    '确认目的港运费','安排视频验车','发送价格表','确认电池质保','','确认船期','发送合同草案','',
  ];
  return DEMO_BUYERS.map((buyer, i) => {
    const [name, company, country, port, email, phone] = buyer;
    const product = products[i % products.length];
    const qty = quantities[i];
    const first = name.split(' ')[0];
    const templates = [
      `Hi, this is ${name} from ${company}. We need ${qty} units of ${product.name}. Please send your best FOB price and lead time to ${port}.`,
      `Buenos días, ¿tienen ${product.name} disponible? Necesito ${qty} unidades CIF ${port}. ¿Cuál es el precio y el plazo de entrega?`,
      `Здравствуйте! Нам нужно ${qty} единиц ${product.name}. Подскажите цену FOB, срок производства и условия оплаты.`,
      `مرحباً، نحتاج ${qty} وحدة من ${product.name}. ما هو أفضل سعر FOB ومدة التسليم؟`,
      `Please send your latest price list for electric vehicles. We distribute in ${country} and plan monthly orders.`,
    ];
    let initial = templates[i % templates.length];
    if (i % 4 === 0 && i % 5 !== 4) {
      initial += `\n\nAlso please confirm the ${new Date().getFullYear()} model year, battery warranty and whether mixed models can share one 40HQ container.`;
    }
    const lastMinutes = 12 + i * 37;
    const items = [];
    const add = (from, text, minutesAgo, channel) => {
      if (!text) return;
      items.push({ id: 'M-demo-' + i + '-' + items.length, from, text, at: new Date(now - minutesAgo * 60000).toISOString(), ...(channel ? { channel } : {}) });
    };
    add('them', initial, lastMinutes + 55);
    if (i % 2 === 0) add('us', `Thanks ${first} — noted. I will send the FOB reference and confirm freight to ${port}.`, lastMinutes + 38, i % 4 === 0 ? '邮件' : 'WhatsApp');
    if (i % 3 === 0) add('them', ['What is the MOQ and production lead time?','Can you do 3% better if we increase the order?','Please confirm the container capacity and the next sailing schedule.','Do you support T/T 30/70 and which documents are included?'][i % 4], lastMinutes + 20);
    if (i % 4 === 1) add('us', 'Happy to help. Let me check the current allocation and come back today.', lastMinutes + 8, 'WhatsApp');
    add('them', ['Please confirm the price and availability this week.','Looking forward to your quotation.','Please include the CIF total and payment terms.','We are mainly interested in SUVs under USD 20,000 FOB.'][i % 4], lastMinutes);
    if (i % 4 === 0) {
      add('them', 'One more question: can you arrange third-party inspection before shipment?', lastMinutes - 4);
      add('us', 'Yes — SGS or BV inspection can be arranged before loading. I will add it to the PI.', lastMinutes - 6, 'WhatsApp');
      add('them', 'Perfect. Please confirm the deposit terms and the earliest sailing date as well.', lastMinutes - 9);
    } else if (i % 5 === 2) {
      add('them', 'Also please send photos of the actual unit and the loading plan.', lastMinutes - 3);
      add('us', 'Will do — photos and the 40HQ loading plan will follow tomorrow morning.', lastMinutes - 6, '邮件');
    }
    items.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    const followOffset = followOffsets[i];
    return {
      id: 'L-demo-' + i + '-' + now,
      name, company, country, port, email, phone,
      ownerId: currentUser.id, owner: currentUser.name, demo: true,
      stage: 'inquiry',
      followDate: followOffset === null ? '' : demoDate(followOffset),
      nextAction: actions[i] || '',
      createdAt: items[0].at,
      messages: items,
      lastRun: null,
    };
  });
}

async function seedDemoData() {
  if (!isAdmin()) { toast('只有管理员可以载入演示数据'); return; }
  if ((state.leads || []).some((lead) => lead.demo)) { toast('已有演示数据，请先清除'); return; }
  if (!confirm('载入 18 条演示询盘？演示数据带「演示」标记，可在设置中一键清除，不影响真实客户。')) return;
  const leads = buildDemoLeads();
  state.leads.push(...leads);
  if(!await save())return;
  ui.leadId = leads[0].id;
  renderAll();
  switchView('inbox');
  toast('已载入 18 条演示询盘 · 可在设置中清除');
}

async function clearDemoData() {
  if (!isAdmin()) { toast('只有管理员可以清除演示数据'); return; }
  const demoIds = new Set((state.leads || []).filter((lead) => lead.demo).map((lead) => lead.id));
  if (!demoIds.size) { toast('没有演示数据'); return; }
  if (!confirm('清除全部演示询盘及其报价/合同/审批？真实客户会保留。')) return;
  const removedDocs = new Set();
  state.quotes = state.quotes.filter((quote) => {
    if (!demoIds.has(quote.leadId)) return true;
    removedDocs.add(quote.no);
    return false;
  });
  state.contracts = state.contracts.filter((contract) => {
    if (!demoIds.has(contract.leadId)) return true;
    removedDocs.add(contract.no);
    return false;
  });
  state.approvals = (state.approvals || []).filter((approval) => !demoIds.has(approval.leadId));
  for (const no of removedDocs) if (state.pdfArchive) delete state.pdfArchive[no];
  state.leads = state.leads.filter((lead) => !demoIds.has(lead.id));
  if (ui.leadId && demoIds.has(ui.leadId)) ui.leadId = state.leads[0]?.id || null;
  if(!await save('restore'))return;
  renderAll();
  switchView('today');
  toast('演示数据已清除');
}
function incoming(l) {
  formDialog('登记客户来信',field('渠道','<select name="channel">'+options(['WhatsApp','邮件','电话','其他'].map(v=>[v,v]))+'</select>')+field('来信时间',input('at',localMinute(),'type="datetime-local" required'))+field('正文',area('text','','required'))+field('下次跟进',input('followDate',l.followDate||'','type="date"'))+field('下一步动作',input('nextAction',l.nextAction||'')),async v=>{
    if(!v.text.trim())throw Error('请填写来信正文');
    l.messages.push({id:uid(),from:'them',text:v.text.trim(),at:new Date(v.at).toISOString(),channel:v.channel});
    l.messages.sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
    l.followDate=v.followDate;l.nextAction=v.nextAction;l.lastRun=null;
    if(!await save())return;renderAll();
  });
}
function registerSend(q,l) {
  formDialog('登记报价发送 · '+q.no,field('发送渠道','<select name="channel">'+options(['WhatsApp','邮件','其他'].map(v=>[v,v]))+'</select>')+field('实际发送时间',input('at',localMinute(),'type="datetime-local" required')),async v=>{
    if(q.sentAt)return;
    const sentAt=new Date(v.at).toISOString();
    if(Date.parse(sentAt)>Date.now())throw Error('发送时间不能晚于当前时间');
    q.sentAt=sentAt;q.channel=v.channel;
    l.messages.push({id:uid(),from:'us',channel:v.channel,at:sentAt,text:quoteSummary(q)});
    l.messages.sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
    if(l.stage==='inquiry')l.stage='quoted';
    if(!await save())return;renderQuoteDoc(q,l,q.productSnapshot||productById(q.productId));renderChrome();renderPipeline();
    toast('报价发送已登记');
  },'确认已发送');
}
function quoteSummary(q) {
  return [q.no,q.incoterm+' '+q.port,'USD '+money(q.total),...(q.lines||[q]).map(i=>(i.productSnapshot?.name||q.productSnapshot?.name||i.productId)+' × '+i.qty+' @ USD '+money(i.unitFob)),q.companySettings?.payment||''].filter(Boolean).join(' · ');
}
function signContract(l) {
  if (!isManager()) { toast('签约需经理或管理员确认'); return; }
  const rows=state.contracts.filter(c=>c.leadId===l.id && !c.voided);
  if(!rows.length){toast('请先保存待签合同');return;}
  formDialog('登记双方签署',field('实际签回的合同','<select name="no" required><option value="">选择合同号及金额</option>'+options(rows.map(c=>[c.no,c.no+' · USD '+money(c.amount)]))+'</select>')+field('签署日期',input('date',localDate(),'type="date" max="'+localDate()+'" required'))+field('签署人',input('signer','','required'))+field('签署附件（PDF、PNG、JPEG，最大 3 MiB）','<input type="file" name="file" accept="application/pdf,image/png,image/jpeg" required>'),async v=>{
    if(!v.signer.trim()||!v.file.size||v.file.size>3*1024*1024||!['application/pdf','image/png','image/jpeg'].includes(v.file.type))throw Error('请核对签署人和附件格式、大小');
    const data=await new Promise((ok,no)=>{const r=new FileReader();r.onload=()=>ok(r.result);r.onerror=no;r.readAsDataURL(v.file);});
    l.signature={signer:v.signer.trim(),date:v.date,filename:v.file.name,attachment:data,signedBy:currentUser.id};
    l.signedContractNo=v.no;l.stage='won';
    if(!await save())return;renderAll();toast('已登记签署');
  });
}
function lineRows(q) {
  return (q.lines||[]).map((i,n)=>'<tr><td>'+(n+1)+'</td><td><b>'+esc(i.productSnapshot.name)+'</b><span>'+esc(i.productSnapshot.spec)+'</span></td><td>'+esc(i.productSnapshot.hs)+'</td><td class="num">'+i.qty+'</td><td class="num">USD '+money(i.unitFob)+'</td><td class="num">USD '+money(i.qty*i.unitFob)+'</td></tr>').join('');
}
function addLine() {
  const row=document.createElement('div');row.className='line-edit';
  row.innerHTML='<select class="line-product" aria-label="附加车型">'+options(state.products.filter(p=>p.active!==false).map(p=>[p.id,p.name]))+'</select><input aria-label="附加数量" type="number" min="1" max="999" value="1" required><select class="line-approval" aria-label="价格审批"><option value="">价目表价格</option></select><button class="btn btn-ghost" type="button">移除</button>';
  $('#extraLines').append(row);row.querySelector('button').onclick=()=>{row.remove();previewQuote();};refreshQuoteApprovals();previewQuote();
}
function counts(s){return s.leads.length+' 位客户 · '+s.quotes.length+' 份报价 · '+s.contracts.length+' 份合同 · '+(s.approvals||[]).length+' 份调价审批 · '+s.leads.filter(l=>l.signature?.attachment).length+' 份签署附件 · '+Object.keys(s.pdfArchive||{}).length+' 份归档 PDF';}

function remainingApprovedQty(approval) {
  let remaining = approval.approvedQty;
  for (const quote of state.quotes) {
    if (quote.voided) continue;
    for (const line of quote.lines || [quote]) {
      if (line.approvalId === approval.no) remaining -= line.qty;
    }
  }
  return Math.max(0, remaining);
}
function approvedFor(leadId, productId) {
  const today=localDate();
  const product=productById(productId);
  return (state.approvals||[]).filter(a=>a.status==='approved' && a.leadId===leadId && a.productId===productId && a.validUntil>=today && remainingApprovedQty(a)>0 && product && a.approvedPrice<product.fob);
}
function approvalOptions(leadId, productId, selected='') {
  return approvedFor(leadId,productId).map(a=>'<option value="'+esc(a.no)+'" '+(a.no===selected?'selected':'')+'>'+esc(a.no)+' · USD '+money(a.approvedPrice)+' · 剩余 '+remainingApprovedQty(a)+' 台 · 至 '+esc(a.validUntil)+'</option>').join('');
}
function refreshQuoteApprovals() {
  const leadId=$('#qLead')?.value;
  const first=$('#qApproval');
  if(first){
    const prev=first.value;
    first.innerHTML='<option value="">使用价目表价格</option>'+approvalOptions(leadId,$('#qProduct')?.value,prev);
    if([...first.options].some(o=>o.value===prev))first.value=prev;
  }
  $$('#extraLines .line-edit').forEach(row=>{
    const sel=row.querySelector('.line-approval');
    if(!sel)return;
    const prev=sel.value;
    sel.innerHTML='<option value="">价目表价格</option>'+approvalOptions(leadId,row.querySelector('.line-product')?.value,prev);
    if([...sel.options].some(o=>o.value===prev))sel.value=prev;
  });
}
function approvalStatus(a) {
  if(a.status==='approved' && a.validUntil<localDate())return {key:'expired',label:'已过期'};
  return {revoked:{key:'revoked',label:'已提前终止'},pending:{key:'pending',label:'待审批'},approved:{key:'approved',label:'已批准'},rejected:{key:'rejected',label:'已拒绝'},cancelled:{key:'cancelled',label:'已取消'}}[a.status]||{key:a.status,label:a.status};
}
function quoteUsage(no) {
  return (state.quotes||[]).filter(q=>!q.voided && (q.lines||[]).some(i=>i.approvalId===no));
}
function renderApprovals() {
  const pane=$('#approvalsPane'); if(!pane)return;
  const canDecide=isManager();
  const rows=(state.approvals||[]).slice().sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt));
  pane.innerHTML=`
    <section class="work-group approvals-group">
      <div class="panel-head row"><div><h2>调价审批</h2><p>低于价目表的价格须经理批准后才能报价；批准后有效期和数量受限。</p></div><button id="newApproval" class="btn btn-primary" type="button">申请调价</button></div>
      <div class="filters approvals-filters"><select id="approvalFilter" aria-label="筛选审批状态"><option value="">全部状态</option><option value="pending">待审批</option><option value="approved">已批准</option><option value="revoked">已提前终止</option><option value="rejected">已拒绝</option><option value="cancelled">已取消</option></select></div>
      <div id="approvalRows"></div>
    </section>
    <section class="work-group">
      <h2>规则</h2>
      <p class="quiet">销售为某个客户和车型申请低于价目表的价格；经理/管理员批准时设置批准价、最大数量和有效期。</p>
      <p class="quiet">报价引用审批价时，服务端校验客户、车型、价格、数量、有效期和当前价目表；审批单服务端发号，批准后不可改写。</p>
      <p class="quiet">一个审批单可生成多份报价，所有有效报价的累计数量不能超过批准数量；过期后不能再用。</p>
    </section>`;
  const renderRows=()=>{
    const filter=$('#approvalFilter').value;
    const list=rows.filter(a=>!filter || (filter==='approved' ? a.status==='approved' : approvalStatus(a).key===filter));
    const root=$('#approvalRows');
    if(!list.length){root.innerHTML='<p class="quiet">暂无审批单</p>';return;}
    root.innerHTML=list.map(a=>{
      const lead=leadById(a.leadId),product=productById(a.productId),st=approvalStatus(a),used=quoteUsage(a.no);
      const discount=Math.round((1-a.requestedPrice/a.listPrice)*1000)/10;
      const actions=[];
      if(a.status==='pending'&&canDecide)actions.push('<button class="btn btn-primary btn-sm" data-approve="'+esc(a.no)+'" type="button">批准</button>','<button class="btn btn-ghost btn-sm" data-reject="'+esc(a.no)+'" type="button">拒绝</button>');
      if(a.status==='pending'&&a.requestedBy===currentUser.id)actions.push('<button class="btn btn-ghost btn-sm" data-cancel="'+esc(a.no)+'" type="button">撤回</button>');
      if(canDecide && a.status==='approved' && remainingApprovedQty(a)>0)actions.push('<button class="btn btn-ghost btn-sm" data-revoke="'+esc(a.no)+'" type="button">提前终止</button>');
      if(a.status==='approved'&&st.key==='approved' && remainingApprovedQty(a)>0)actions.push('<button class="btn btn-ghost btn-sm" data-use="'+esc(a.no)+'" type="button">去报价</button>');
      const decision=a.status==='approved'?'批准 USD '+money(a.approvedPrice)+' · ≤'+a.approvedQty+' 台 · 至 '+esc(a.validUntil)+' · '+esc(a.decidedByName||'')
        :a.status==='revoked'?'提前终止 · '+esc(a.revokedByName)+' · '+esc(fmtDate(a.revokedAt)) :a.status==='rejected'?'拒绝：'+esc(a.decisionNote||'')+' · '+esc(a.decidedByName||'')
        :a.status==='cancelled'?'已取消 · '+esc(a.decidedByName||''):'等待经理审批';
      return '<div class="work-row approval-row"><div><b>'+esc(lead?.company||lead?.name||a.leadId)+' · '+esc(product?.name||a.productId)+'</b> <span class="chip chip-approval" data-status="'+st.key+'">'+st.label+'</span><p>'+esc(a.no)+' · '+esc(a.requestedByName||'')+' · '+esc(fmtDate(a.createdAt))+'</p><strong>价目表 USD '+money(a.listPrice)+' → 申请 USD '+money(a.requestedPrice)+'（-'+discount+'%）· '+a.requestedQty+' 台</strong><p>'+esc(a.reason)+'</p><p class="approval-decision">'+decision+(used.length?' · 已用于 '+used.map(q=>esc(q.no)).join('、'):'')+'</p></div><div class="approval-actions">'+actions.join(' ')+'</div></div>';
    }).join('');
  };
  renderRows();
  $('#approvalFilter').onchange=renderRows;
  $('#newApproval').onclick=()=>newApprovalDialog();
  $('#approvalRows').onclick=e=>{
    const b=e.target.closest('button');if(!b)return;
    const no=b.dataset.approve||b.dataset.reject||b.dataset.cancel||b.dataset.revoke||b.dataset.use;
    const a=(state.approvals||[]).find(x=>x.no===no);if(!a)return;
    if(b.dataset.revoke){if(confirm('提前终止剩余审批额度？已生成的报价将保留。')){a.status='revoked'; save().then(async ok=>{if(ok){await syncWorkspace();renderApprovals();}});}return;}
    if(b.dataset.approve)approveDialog(a);
    else if(b.dataset.reject)rejectDialog(a);
    else if(b.dataset.cancel)cancelApproval(a);
    else if(b.dataset.use)useApproval(a);
  };
}
function newApprovalDialog() {
  const leads=state.leads,products=state.products.filter(p=>p.active!==false);
  if(!leads.length){toast('请先新建客户');return;}
  if(!products.length){toast('请先维护价格库');return;}
  const fields=field('客户','<select name="leadId">'+options(leads.map(l=>[l.id,(l.company||l.name)+' · '+(l.name||'')]))+'</select>')
    +field('车型','<select name="productId">'+options(products.map(p=>[p.id,p.name+' · USD '+money(p.fob)]))+'</select>')
    +field('申请单价（USD，低于价目表）','<input name="requestedPrice" type="number" min="1" step="1" required>')
    +field('申请数量（台，1–999）','<input name="requestedQty" type="number" min="1" max="999" value="1" required>')
    +field('申请原因','<textarea name="reason" rows="3" maxlength="2000" required></textarea>');
  formDialog('申请调价',fields,async v=>{
    const lead=leadById(v.leadId),product=productById(v.productId);
    if(!lead||!product)throw Error('客户或车型无效');
    const requestedPrice=Number(v.requestedPrice),requestedQty=Number(v.requestedQty);
    if(!Number.isSafeInteger(requestedPrice)||requestedPrice<=0||requestedPrice>=product.fob)throw Error('申请价须为低于当前价目表的整数');
    if(!Number.isSafeInteger(requestedQty)||requestedQty<1||requestedQty>999)throw Error('数量须为 1–999 的整数');
    if(!v.reason.trim())throw Error('请填写申请原因');
    if((state.approvals||[]).some(a=>a.leadId===lead.id&&a.productId===product.id&&a.status==='pending'))throw Error('该客户和车型已有待审批申请');
    const approval={no:'PENDING',leadId:lead.id,productId:product.id,listPrice:product.fob,requestedPrice,requestedQty,reason:v.reason.trim(),status:'pending',requestedBy:currentUser.id,requestedByName:currentUser.name,createdAt:new Date().toISOString()};
    state.approvals.push(approval);
    if(!await save('approvals',approval))return;
    renderApprovals();renderChrome();
    toast('调价申请已提交 · '+approval.no);
  },'提交申请');
}
function approveDialog(a) {
  if(!isManager()){toast('只有经理或管理员可以审批');return;}
  const maxDate=new Date(Date.now()+90*86400000).toLocaleDateString('sv-SE');
  const defaultDate=new Date(Date.now()+7*86400000).toLocaleDateString('sv-SE');
  const fields='<p class="quiet">'+esc(a.no)+' · '+esc(a.requestedByName)+' 申请 USD '+money(a.requestedPrice)+' × '+a.requestedQty+' 台（价目表 USD '+money(a.listPrice)+'）</p>'
    +field('批准单价（USD，低于价目表）','<input name="approvedPrice" type="number" min="1" step="1" value="'+a.requestedPrice+'" required>')
    +field('批准数量上限（台）','<input name="approvedQty" type="number" min="1" max="'+a.requestedQty+'" value="'+a.requestedQty+'" required>')
    +field('有效期至','<input name="validUntil" type="date" min="'+localDate()+'" max="'+maxDate+'" value="'+defaultDate+'" required>')
    +field('备注（可选）','<textarea name="decisionNote" rows="2" maxlength="2000"></textarea>');
  formDialog('批准调价 · '+a.no,fields,async v=>{
    const after={...a,status:'approved',approvedPrice:Number(v.approvedPrice),approvedQty:Number(v.approvedQty),validUntil:v.validUntil,decisionNote:(v.decisionNote||'').trim(),decidedBy:currentUser.id,decidedByName:currentUser.name,decidedAt:new Date().toISOString()};
    if(!Number.isSafeInteger(after.approvedPrice)||after.approvedPrice<=0||after.approvedPrice>=a.listPrice)throw Error('批准价须低于申请时的价目表');
    if(!Number.isSafeInteger(after.approvedQty)||after.approvedQty<1||after.approvedQty>a.requestedQty)throw Error('批准数量须在申请数量以内');
    const idx=state.approvals.findIndex(x=>x.no===a.no);if(idx<0)throw Error('审批单不存在');
    state.approvals[idx]=after;
    if(!await save())return;
    renderApprovals();renderChrome();toast('已批准 '+a.no);
  },'确认批准');
}
function rejectDialog(a) {
  if(!isManager()){toast('只有经理或管理员可以审批');return;}
  formDialog('拒绝调价 · '+a.no,field('拒绝原因','<textarea name="decisionNote" rows="3" maxlength="2000" required></textarea>'),async v=>{
    const note=String(v.decisionNote||'').trim();
    if(!note)throw Error('请填写拒绝原因');
    const idx=state.approvals.findIndex(x=>x.no===a.no);if(idx<0)throw Error('审批单不存在');
    const after={...a,status:'rejected',decisionNote:note,decidedBy:currentUser.id,decidedByName:currentUser.name,decidedAt:new Date().toISOString()};
    delete after.approvedPrice;delete after.approvedQty;delete after.validUntil;
    state.approvals[idx]=after;
    if(!await save())return;
    renderApprovals();renderChrome();toast('已拒绝 '+a.no);
  },'确认拒绝');
}
async function cancelApproval(a) {
  if(a.status!=='pending')return;
  if(!confirm('撤回审批申请 '+a.no+'？'))return;
  const idx=state.approvals.findIndex(x=>x.no===a.no);if(idx<0)return;
  const after={...a,status:'cancelled',decisionNote:'申请人撤回',decidedBy:currentUser.id,decidedByName:currentUser.name,decidedAt:new Date().toISOString()};
  delete after.approvedPrice;delete after.approvedQty;delete after.validUntil;
  state.approvals[idx]=after;
  if(!await save())return;
  renderApprovals();renderChrome();toast('已撤回 '+a.no);
}
function useApproval(a) {
  if(!a||approvalStatus(a).key!=='approved'){toast('该审批单不可用');return;}
  if(!approvedFor(a.leadId,a.productId).some(x=>x.no===a.no)){toast('该审批单已过期、额度已用完或已不低于当前价目表');return;}
  switchView('quote');
  fillQuoteForm(a.leadId);
  $('#qProduct').value=a.productId;
  $('#qQty').value=Math.max(1,Math.min(remainingApprovedQty(a),parseInt($('#qQty').value,10)||remainingApprovedQty(a)));
  refreshQuoteApprovals();
  const sel=$('#qApproval');
  if(sel&&[...sel.options].some(o=>o.value===a.no))sel.value=a.no;
  previewQuote();
  toast('已带入审批价 '+a.no);
}

async function renderSettings(){
  const root=$('#settingsPane');
  if(!isManager()){
    root.innerHTML='<section class="work-group"><h2>设置</h2><p class="quiet">只有经理或管理员可以访问设置。</p></section>';
    return;
  }
  const c=company();
  root.innerHTML=`
    <form id="companyForm" class="work-group">
      <h2>公司与单据默认值</h2>
      ${[['seller','公司法定抬头'],['address','公司地址'],['bank','收款银行、户名、账号及 SWIFT'],['payment','付款条款'],['loadingPort','默认装运港 / 口岸']].map(([k,t])=>field(t,area(k,c[k] || (k==='loadingPort'?'Guangzhou or Shenzhen, China':''),'required'))).join('')}
      ${field('默认有效期（天）',input('validDays',c.validDays,'type="number" min="1" max="365" required'))}
      <button class="btn btn-primary">保存设置</button>
    </form>
    ${isAdmin()?`<section class="work-group"><h2>用户与权限</h2><div id="userList"><p class="quiet">载入中…</p></div><button id="addUser" class="btn btn-ghost" type="button">新增用户</button></section>`:''}
    <section class="work-group"><h2>操作审计</h2><div id="auditList"><p class="quiet">载入中…</p></div></section>
    ${isAdmin()?`<section class="work-group">
      <h2>演示数据</h2>
      <p>用于检查列表密度与长会话。演示询盘带「演示」标记，可一键清除，不影响真实客户。</p>
      <p class="quiet">当前演示询盘：${(state.leads||[]).filter(l=>l.demo).length} 条</p>
      <div class="demo-actions">
        <button id="seedDemo" class="btn btn-ghost" type="button">载入 18 条演示询盘</button>
        <button id="clearDemo" class="btn btn-ghost" type="button">清除演示数据</button>
      </div>
    </section>`:''}
    ${isAdmin()?`<section class="work-group">
      <h2>备份与恢复</h2>
      <p>工作区约 ${(new Blob([JSON.stringify(state)]).size/1048576).toFixed(1)} MiB（附件另存）</p>
      <p>导出文件包含客户、单据和签署附件。恢复前可核对记录数量，当前台账会自动留存快照。</p>
      <button id="exportAll" class="btn btn-ghost" type="button">导出完整台账</button>
      ${field('从 JSON 文件恢复','<input id="restoreFile" type="file" accept=".json">')}
      ${field('本机快照','<select id="backupList"><option>正在读取…</option></select>')}
      <button id="restoreSnap" class="btn btn-ghost" type="button" disabled>预览恢复</button>
    </section>`:''}
  `;

  $('#companyForm').onsubmit=async e=>{
    e.preventDefault();
    const v=Object.fromEntries(new FormData(e.target));
    if(Object.values(v).some(x=>!String(x).trim()))return toast('请填写完整资料');
    state.settings={...v,validDays:Number(v.validDays)};
    if(await save())toast('公司资料已保存');
  };

  if(isAdmin()){
    renderUserAdmin();
    loadBackups();
    $('#seedDemo').onclick=seedDemoData;
    $('#clearDemo').onclick=clearDemoData;
    $('#exportAll').onclick=async()=>{
      await queue;
      const r=await apiFetch('workspace?export=1');
      if(!r.ok)return toast('读取失败');
      const data=await r.json();
      if(!data.state)return toast('暂无已保存记录');
      const a=document.createElement('a');
      a.href=URL.createObjectURL(new Blob([JSON.stringify(data)],{type:'application/json'}));
      a.download='TradePilot-'+localDate()+'.json';a.click();
      setTimeout(()=>URL.revokeObjectURL(a.href),2000);
    };
    $('#restoreFile').onchange=async e=>{
      try{const f=e.target.files[0];if(f)previewRestore(JSON.parse(await f.text()),f.name);}
      catch{toast('无法读取备份');}
      e.target.value='';
    };
  }
  renderAuditSection();
}

async function loadBackups(){
  const list=$('#backupList'), button=$('#restoreSnap');
  if(!list)return;
  try{
    const r=await apiFetch('backups');
    if(!r.ok)throw Error();
    const names=await r.json();
    list.innerHTML=names.length?options(names.map(n=>[n,n])):'<option>暂无快照</option>';
    button.disabled=!names.length;
    button.onclick=async()=>{
      try{
        const r=await apiFetch('backups/'+encodeURIComponent(list.value));
        if(!r.ok)throw Error();
        previewRestore(await r.json(),list.value);
      }catch{toast('无法读取快照');}
    };
  }catch{list.innerHTML='<option>快照服务不可用</option>';button.disabled=true;}
}

async function renderUserAdmin(){
  const root=$('#userList'); if(!root)return;
  try{
    const r=await apiFetch('users');
    if(!r.ok)throw Error();
    const users=await r.json();
    root.innerHTML=users.map(u=>`
      <div class="user-row${u.active?'':' is-off'}" data-id="${esc(u.id)}">
        <div><b>${esc(u.name)}</b> <span class="role-tag" data-role="${esc(u.role)}">${roleLabel(u.role)}</span><p>@${esc(u.username)} · ${u.mustChangePassword?'待首次改密':'已启用'}</p></div>
        <select data-role-select aria-label="角色" ${u.id===currentUser.id?'disabled':''}>${options([['admin','管理员'],['manager','经理'],['sales','销售']],u.role)}</select>
        <button class="btn btn-ghost" data-reset type="button">重置密码</button>
        <button class="btn btn-ghost" data-toggle type="button" ${u.id===currentUser.id?'disabled':''}>${u.active?'停用':'启用'}</button>
      </div>`).join('');
    root.querySelectorAll('.user-row').forEach(row=>{
      const id=row.dataset.id;
      const user=users.find(x=>x.id===id);
      row.querySelector('[data-role-select]')?.addEventListener('change',async e=>{
        const res=await apiFetch('users/'+encodeURIComponent(id),{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({role:e.target.value})});
        if(!res.ok){toast((await res.json()).message||'修改失败');renderUserAdmin();return;}
        await loadOwnerOptions();toast('角色已更新');renderUserAdmin();
      });
      row.querySelector('[data-reset]')?.addEventListener('click',()=>{
        formDialog('重置密码 · '+user.name,field('新密码（至少 8 位）','<input name="password" type="password" minlength="8" required>'),async v=>{
          const res=await apiFetch('users/'+encodeURIComponent(id),{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:v.password})});
          if(!res.ok)throw Error((await res.json()).message||'重置失败');
          toast('密码已重置，该用户下次登录需修改');renderUserAdmin();
        },'确认重置');
      });
      row.querySelector('[data-toggle]')?.addEventListener('click',async()=>{
        const res=await apiFetch('users/'+encodeURIComponent(id),{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({active:!user.active})});
        if(!res.ok){toast((await res.json()).message||'操作失败');return;}
        toast(user.active?'已停用':'已启用');renderUserAdmin();
      });
    });
  }catch{root.innerHTML='<p class="quiet">无法读取用户列表</p>';return;}
  const add=$('#addUser');
  if(add)add.onclick=()=>formDialog('新增用户',
    field('用户名（登录名）','<input name="username" required pattern="[a-z0-9._-]{3,32}" maxlength="32" autocapitalize="off" spellcheck="false">')
    +field('姓名','<input name="name" required maxlength="64">')
    +field('角色','<select name="role">'+options([['sales','销售'],['manager','经理'],['admin','管理员']],'sales')+'</select>')
    +field('初始密码（至少 8 位）','<input name="password" type="password" minlength="8" required>'),
    async v=>{
      const res=await apiFetch('users',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(v)});
      if(!res.ok)throw Error((await res.json()).message||'创建失败');
      await loadOwnerOptions();toast('用户已创建，首次登录需修改密码');renderUserAdmin();
    },'创建用户');
}

async function renderAuditSection(){
  const root=$('#auditList'); if(!root)return;
  const labels={login:'登录',login_failed:'登录失败',logout:'退出',setup:'初始化',password_change:'修改密码',user_create:'新增用户',user_update:'修改用户',workspace:'台账变更',restore:'恢复备份'};
  try{
    const r=await apiFetch('audit?limit=100');
    if(!r.ok)throw Error();
    const rows=await r.json();
    root.innerHTML=rows.length
      ?'<div style="overflow:auto"><table class="audit-table"><thead><tr><th>时间</th><th>账号</th><th>操作</th><th>详情</th></tr></thead><tbody>'+rows.map(row=>`
        <tr><td class="time">${esc(fmtDate(row.at))} ${esc(fmtTime(row.at))}</td><td>${esc(row.username||'—')}${row.role?` <span class="role-tag" data-role="${esc(row.role)}">${roleLabel(row.role)}</span>`:''}</td><td>${esc(labels[row.action]||row.action)}</td><td class="detail">${esc(auditDetail(row))}</td></tr>`).join('')+'</tbody></table></div>'
      :'<p class="quiet">暂无记录</p>';
  }catch{root.innerHTML='<p class="quiet">无法读取审计日志</p>';}
}
function auditDetail(row){
  const d=row.detail||{};
  if(row.action==='workspace'){
    const s=d.summary||{}, parts=[];
    if(s.settings)parts.push('设置');
    if(s.products?.length)parts.push('价格库 '+s.products.length+' 项');
    if(s.leads?.length)parts.push('客户 '+s.leads.length);
    if(s.quotes?.length)parts.push('报价 '+s.quotes.join(','));
    if(s.contracts?.length)parts.push('合同 '+s.contracts.join(','));
    if(s.approvals?.length)parts.push('审批 '+s.approvals.join(','));
    if(s.voided?.length)parts.push('作废 '+s.voided.join(','));
    if(s.pdf?.length)parts.push('PDF '+s.pdf.join(','));
    if(d.issued)parts.push('单号 '+d.issued);
    return parts.join(' · ')||'保存';
  }
  if(row.action==='user_create'||row.action==='user_update'){
    return [d.username,roleLabel(d.role),d.active===false?'停用':''].filter(Boolean).join(' · ');
  }
  if(row.action==='login_failed')return d.username||'';
  if(row.action==='restore')return 'revision '+d.revision;
  return '';
}

function previewRestore(data,name){
  if(!isAdmin()){toast('只有管理员可以恢复备份');return;}
  if(!data.state || !['products','leads','quotes','contracts'].every(k=>Array.isArray(data.state[k])))throw Error('备份格式错误');
  formDialog('恢复前核对','<p>'+esc(name)+'</p><p>备份：'+counts(data.state)+'</p><p>当前：'+counts(state)+'</p>',async()=>{
    await queue;if(failed)throw Error('请刷新后重试');
    const r=await apiFetch('workspace?restore=1',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({revision,state:data.state,serials:data.serials,operation:'restore'})});
    if(!r.ok)throw Error(r.status===409?'台账已变化，请刷新后重试':(await r.json()).message||'恢复失败');
    location.reload();
  },'用此备份恢复');
}

function archiveButton(toolbar,kind,no) {
  const b=document.createElement('button');
  b.type='button';b.className='btn btn-ghost btn-sm';
  const exists=()=>state.pdfArchive?.[no];
  b.textContent=exists()?'下载归档 PDF':'归档 PDF';
  toolbar.append(b);
  b.onclick=async()=>{
    b.disabled=true;
    try {
      if (!exists()) {
        b.textContent='正在生成 PDF…';
        const response=await apiFetch('pdf?kind='+kind+'&no='+encodeURIComponent(no),{method:'POST'});
        if(!response.ok)throw Error('PDF 生成失败，请检查本机浏览器后重试');
        const {pdf}=await response.json();
        state.pdfArchive ??= {};
        state.pdfArchive[no]=pdf;
        if(!await save())return;
      }
      const a=document.createElement('a');a.download=no+'.pdf';a.href=apiRoot+'/file?kind=pdf&no='+encodeURIComponent(no);a.click();
    } catch(error){toast(error.message);}
    finally{b.disabled=false;b.textContent=exists()?'下载归档 PDF':'归档 PDF';}
  };
}

function voidButton(toolbar,kind,doc) {
  if(!doc || !isManager())return;
  if(doc.voided){
    const note=document.createElement('strong');note.textContent='已作废 · '+doc.voided.reason;toolbar.append(note);return;
  }
  const b=document.createElement('button');b.className='btn btn-ghost btn-sm';b.textContent='作废';toolbar.append(b);
  b.onclick=()=>formDialog('作废 '+doc.no,field('作废原因',area('reason','','required')),async values=>{
    if(!values.reason.trim())throw Error('请填写作废原因');
    if(kind==='quotes' && state.contracts.some(c=>!c.voided && c.snapshot?.q?.no===doc.no))throw Error('请先处理引用此报价的合同');
    if(kind==='contracts' && state.leads.some(l=>l.signedContractNo===doc.no))throw Error('已签署合同不可作废');
    doc.voided={at:new Date().toISOString(),reason:values.reason.trim(),by:currentUser.id,byName:currentUser.name};
    const lead=leadById(doc.leadId);
    if(lead.stage!=='won'){
      if(!state.quotes.some(q=>q.leadId===lead.id && !q.voided && q.sentAt))lead.stage='inquiry';
      else if(kind==='contracts' && lead.stage==='negotiating' && !state.contracts.some(c=>c.leadId===lead.id && !c.voided))lead.stage='quoted';
    }
    if(!await save())return;
    refreshHistory(kind==='quotes'?'quote':'contract',lead.id);
    if(kind==='quotes')renderQuoteDoc(doc,lead,doc.productSnapshot||productById(doc.productId));
    else renderContractDoc(doc.snapshot);
    renderChrome();renderPipeline();renderLeadList();
  },'确认作废');
}

function detectLanguage(text) {
  if (/[؀-ۿ]/u.test(text))return 'AR';
  if (/[Ѐ-ӿ]/u.test(text))return 'RU';
  if (/[一-龥]/u.test(text))return 'ZH';
  if (/[¿¡ñ]|\b(precio|cotizaci[oó]n|quisiera|necesito|puerto|gracias|unidades|env[ií]o)\b/i.test(text))return 'ES';
  return 'EN';
}
function priceDraft(language,lead,product,sent,ctx) {
  const phrases={
    EN:['Hi','Our previously sent quotation','Please reconfirm models, quantities and destination.','Reference FOB price per unit','Please confirm models and quantities.','Ocean freight and any discount are subject to confirmation.'],
    ZH:['您好','此前发送的报价','请确认车型、数量及目的港是否有变化。','FOB 参考单价','请提供所需车型及数量。','海运费和任何折扣均待核实。'],
    ES:['Hola','Nuestra cotización enviada anteriormente','Confirme los modelos, las cantidades y el puerto de destino.','Precio FOB de referencia por unidad','Confirme los modelos y las cantidades.','El flete marítimo y cualquier descuento están pendientes de confirmación.'],
    RU:['Здравствуйте','Наше ранее отправленное предложение','Подтвердите модели, количество и порт назначения.','Ориентировочная цена FOB за единицу','Уточните модели и количество.','Морской фрахт и возможная скидка требуют подтверждения.'],
    AR:['مرحباً','عرض السعر المرسل سابقاً','يرجى تأكيد الطرازات والكميات وميناء الوصول.','سعر FOB الاسترشادي للوحدة','يرجى تحديد الطرازات والكميات المطلوبة.','أجرة الشحن وأي خصم رهن التأكيد.']
  };
  const t=phrases[language]||phrases.EN;
  const missingFields = {
    EN:['Please confirm the following', 'model', 'quantity', 'destination port'],
    ZH:['请确认以下信息', '所需车型', '采购数量', '目的港'],
    ES:['Por favor, confirme', 'modelo', 'cantidad', 'puerto de destino'],
    RU:['Пожалуйста, уточните', 'модель', 'количество', 'порт назначения'],
    AR:['يرجى تأكيد ما يلي', 'الطراز', 'الكمية', 'ميناء الوصول'],
  };
  const [prompt,model,quantity,port] = missingFields[language] || missingFields.EN;
  const fields = [!product && model, !ctx.qtyProvided && quantity, !ctx.port && port].filter(Boolean);
  const lines = sent ? [t[1]+' · '+quoteSummary(sent), t[2]] : [
    product && t[3]+' · '+product.name+' · USD '+money(product.fob),
    fields.length && prompt+(language==='ZH' ? '：' : ': ')+fields.join(language==='ZH' ? '、' : ', ')+(language==='ZH' ? '。' : '.'),
    t[5],
  ];
  return t[0]+' '+lead.name+',\n\n'+lines.filter(Boolean).join('\n');
}

function showFulfillment(wrap, lead) {
  const root=document.createElement('section');
  root.className='work-group';
  const entries=lead.fulfillment || [];
  root.innerHTML='<h2>收款与出运记录</h2>'+entries.map(e=>'<p><b>'+esc(e.date)+' · '+esc(e.kind)+'</b> '+(e.cents?'USD '+(e.cents/100).toFixed(2)+' · ':'')+esc(e.note)+' · '+esc(e.byName)+'</p>').join('')+'<button class="btn btn-ghost" type="button">登记履约节点</button>';
  wrap.append(root);
  root.querySelector('button').onclick=()=>formDialog('登记履约节点',
    field('节点','<select name="kind">'+options(['定金','生产/备车','订舱/船期','尾款','提单归档'].map(v=>[v,v]))+'</select>')+
    field('业务日期',input('date',localDate(),'type="date" required'))+
    field('收款金额（定金、尾款必填，USD）',input('amount','','type="number" min="0.01" step="0.01"'))+
    field('水单号、船期、提单号或进度说明',area('note','','required maxlength="2000"')),async values=>{
      const entry={id:uid(),contractNo:lead.signedContractNo,date:values.date,kind:values.kind,note:values.note.trim(),by:currentUser.id,byName:currentUser.name};
      if (!entry.note || entry.note.length>2000) throw Error('请填写 1–2000 字的业务说明');
      if (['定金','尾款'].includes(entry.kind)) {
        entry.cents=Math.round(Number(values.amount)*100);
        if(!Number.isSafeInteger(entry.cents)||entry.cents<=0)throw Error('请输入实际收款金额');
      }
      (lead.fulfillment ??=[]).push(entry);
      if(!await save())return;
      root.remove();showFulfillment(wrap,lead);
    });
}

function newProduct() {
  const fields=[['name','车型'],['type','类型'],['spec','规格'],['hs','HS 编码'],['aliases','识别别名（逗号分隔）'],['fob','FOB 单价'],['moq','起订量'],['per40','每柜装载量'],['leadDays','交期（天）']];
  formDialog('新增车型',fields.map(([key,title],i)=>field(title,input(key,'',i>=5?'type="number" min="1" step="1" required':key==='aliases'?'':'required'))).join(''),async v=>{
    const p={...v,id:uid(),active:true,cn:'',brand:'',aliases:[v.name,...v.aliases.split(/[,，]/)].map(x=>x.trim()).filter(Boolean)};
    for(const key of ['fob','moq','per40','leadDays'])p[key]=Number(p[key]);
    state.products.push(p);if(await save())renderProducts();
  });
}
function exportProducts(){
  const file=new Blob([JSON.stringify(state.products,null,2)],{type:'application/json'});
  const url=URL.createObjectURL(file), a=document.createElement('a');
  a.href=url;a.download='产品价格库-'+localDate()+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
