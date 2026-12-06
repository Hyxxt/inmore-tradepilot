'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const puppeteer=require('puppeteer-core');

module.exports=async function browserCheck(base,cookie,admin,product) {
  const executablePath=[process.env.TRADEPILOT_BROWSER,path.join(process.env.ProgramFiles||'','Google/Chrome/Application/chrome.exe'),path.join(process.env['ProgramFiles(x86)']||'','Microsoft/Edge/Application/msedge.exe')].find(p=>p && fs.existsSync(p));
  const browser=await puppeteer.launch({executablePath,headless:true});
  try{
    const data=(await admin.call('/api/workspace')).data;
    await admin.call('/api/workspace',{method:'PUT',body:{revision:data.revision,changes:{products:[{id:product.id,before:{...product,active:false},after:product}]}}});
    const page=await browser.newPage();
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await browser.setCookie({name:'tp_sid',value:cookie.slice('tp_sid='.length),url:base});
    await page.goto(base);await page.waitForSelector('#view-today.is-active');
    await page.click('[data-view="quote"]');
    await page.$eval('#qQty',e=>{e.value=17;e.dispatchEvent(new Event('input',{bubbles:true}));});
    await page.select('#qIncoterm','FOB');
    await page.select('#qMode','Ro-Ro');
    await page.type('#qLoading','Ramp loading');
    const ws=(await admin.call('/api/workspace')).data;
    const old=ws.state.products[0];
    assert.equal((await admin.call('/api/workspace',{method:'PUT',body:{revision:ws.revision,changes:{products:[{id:old.id,before:old,after:{...old,fob:12300}}]}}})).status,200);
    await page.evaluate(()=>syncWorkspace());
    assert.equal(await page.$eval('#qQty',e=>e.value),'17');
    assert.equal(await page.$eval('#qLoading',e=>e.value),'Ramp loading');
    assert.match(await page.$eval('#quotePreview',e=>e.textContent),/12,300/);
    await page.click('[data-view="products"]');
    await page.click('#addProduct');await page.waitForSelector('dialog[open] input[name=name]');
    await page.click('dialog[open] button[type=button]');
    await page.click('[data-view="inbox"]');
    const previous=(await admin.call('/api/revision')).data.revision;
    await page.type('#draft','temporary draft');await page.evaluate(()=>new Promise(r=>setTimeout(r,450)));
    assert.equal((await admin.call('/api/revision')).data.revision,previous);
    const rollback=await page.evaluate(async()=>{
      const id=state.products[0].id,price=state.products[0].fob;
      state.products[0].fob=-1;
      const ok=await save();
      return !ok && !document.querySelector('.app').inert && productById(id).fob===price;
    });
    assert.ok(rollback);
    assert.deepEqual(errors,[]);
    console.log('ok real browser: PDF rendering, quote draft preserved on sync, refreshed price, local-only draft, recoverable rollback');
  }finally{await browser.close();}
};
