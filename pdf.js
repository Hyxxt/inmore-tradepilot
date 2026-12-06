'use strict';

const fs = require('node:fs');
const path = require('node:path');

let queue=Promise.resolve();
let jobs=0;
let stopping=false;
let active;
function renderPdf(...args) {
  if(stopping || jobs>=8)throw Object.assign(Error('PDF 队列已满或服务正在退出'),{status:503});
  jobs++;
  const job=queue.then(async()=>{
    if(stopping)throw Error('服务正在退出');
    const controller=new AbortController(); active=controller;
    const timeout=setTimeout(()=>controller.abort(),30000);
    try{return await generate(...args,controller.signal);}
    finally{clearTimeout(timeout);active=null;}
  }).finally(()=>{jobs--;});
  queue=job.catch(()=>{});
  return job;
}
function stopPdf(){stopping=true;active?.abort();return queue;}
async function generate(port, kind, no, sessionToken, signal) {
  if (!sessionToken) throw Error('缺少登录会话');
  const chrome = [
    process.env.TRADEPILOT_BROWSER,
    path.join(process.env.ProgramFiles || '', 'Google/Chrome/Application/chrome.exe'),
    path.join(process.env['ProgramFiles(x86)'] || '', 'Microsoft/Edge/Application/msedge.exe')
  ].find(p=>p && fs.existsSync(p));
  if(!chrome) throw Error('找不到可用的 Chrome 或 Edge');
  const browser = await require('puppeteer-core').launch({executablePath:chrome,headless:true,signal,timeout:30000,protocolTimeout:30000});
  const kill=()=>browser.process()?.kill();
  signal.addEventListener('abort',kill,{once:true});
  try {
    if(signal.aborted){kill();throw Error('PDF 生成超时');}
    const page=await browser.newPage();
    const origin='http://127.0.0.1:'+port;
    await page.setCookie({name:'tp_sid', value:sessionToken, url:origin, httpOnly:true, sameSite:'Strict'});
    await page.setRequestInterception(true);
    page.on('request',request=>{
      if(request.url().startsWith(origin+'/')) request.continue(); else request.abort();
    });
    await page.goto(origin+'/');
    await page.waitForFunction(()=>document.querySelector('.app')?.inert === false);
    await page.evaluate(({kind,no})=>{
      const target = kind==='quotes' ? state.quotes.find(q=>q.no===no) : state.contracts.find(c=>c.no===no);
      if(!target)throw Error('找不到单据');
      const area=document.createElement('main');
      if(kind==='quotes'){
        area.innerHTML=quoteDocHTML(target,target.buyerSnapshot||leadById(target.leadId),target.productSnapshot||productById(target.productId));
      }else{
        if(!target.snapshot)throw Error('旧合同只有摘要');
        area.innerHTML=contractDocHTML(target.snapshot,{});
      }
      document.body.replaceChildren(area);
    },{kind,no});
    await page.addStyleTag({content:'@media print{body,main,.doc{height:auto!important;overflow:visible!important;position:static!important}.doc{padding:0!important}.doc-table tr,.sign-grid{break-inside:avoid}.doc-clauses h3{break-after:avoid}}'});
    return Buffer.from(await page.pdf({format:'A4',printBackground:true,margin:{top:'12mm',bottom:'12mm',left:'12mm',right:'12mm'}})).toString('base64');
  } finally {signal.removeEventListener('abort',kill);await browser.close();}
}
module.exports={renderPdf,stopPdf};
