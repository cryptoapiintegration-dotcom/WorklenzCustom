const { chromium } = require('/workspace/wl/tools/node_modules/playwright-core');
const fs=require('fs');
const MODE=process.argv[2]; // off | on
const ONLY=process.argv[3]; // optional comma list of screen-name substrings
const OUT='/workspace/wl/shots'; fs.mkdirSync(OUT,{recursive:true});
const {pid}=JSON.parse(fs.readFileSync('/workspace/wl/seed.json'));
const tasks=JSON.parse(fs.readFileSync('/workspace/wl/tasks.json'));
const TID=tasks[0].id;
const BASE='http://localhost:5173';
const state=JSON.parse(fs.readFileSync('/workspace/wl/state.json'));
const log={console:[],pageerrors:[],failed:[],notes:[]};
const want=n=>!ONLY||ONLY.split(',').some(o=>n.includes(o));
(async()=>{
  const browser=await chromium.launch({executablePath:'/usr/bin/chromium',args:['--no-sandbox','--disable-gpu']});
  for(const theme of ['light','dark']){
    const ctx=await browser.newContext({viewport:{width:1600,height:900},deviceScaleFactor:1});
    await ctx.addCookies(state.cookies.map(({name,value,path,expires,httpOnly,secure,sameSite})=>({name,value,path,domain:'localhost',httpOnly,secure,sameSite,expires})));
    await ctx.addInitScript(t=>{localStorage.setItem('theme',t);},theme);
    const page=await ctx.newPage();
    const tag=`${MODE}-${theme}`;
    page.on('console',m=>{if(m.type()==='error')log.console.push({tag,url:page.url().replace(BASE,''),text:m.text().slice(0,300)});});
    page.on('pageerror',e=>log.pageerrors.push({tag,url:page.url().replace(BASE,''),text:String(e).slice(0,300)}));
    page.on('response',r=>{if(r.status()>=400)log.failed.push({tag,status:r.status(),url:r.url().replace('http://localhost:3000','')});});
    const clean=async()=>{const b=page.locator('button:has-text("Reject")').first(); if(await b.isVisible().catch(()=>false)) await b.click().catch(()=>{});};
    const open=async(path,ready,wait=1500)=>{await page.goto(`${BASE}${path}`,{waitUntil:'domcontentloaded'}); if(ready) await page.waitForSelector(ready,{timeout:180000}).catch(()=>log.notes.push(`TIMEOUT ${tag} ${path} ${ready}`)); await page.waitForTimeout(wait); await clean(); await page.waitForTimeout(500);};
    const proj=(q,ready,wait)=>open(`/worklenz/projects/${pid}${q}`,ready,wait);
    const shot=async(name,opts={})=>{ if(!want(name))return; await page.screenshot({path:`${OUT}/${tag}-${name}.png`,...opts}); };
    const READY='text=Design landing page hero';

    await open('/worklenz/home',null,9000); await clean();
    await shot('10-home-navbar',{clip:{x:0,y:0,width:1600,height:100}});
    await shot('11-home');

    await proj('?tab=tasks-list',READY);
    await shot('01-list-header-tabs',{clip:{x:0,y:0,width:1600,height:200}});
    await shot('03-list-rows-columns');
    await page.evaluate(()=>{document.querySelectorAll('*').forEach(e=>{if(e.scrollWidth>e.clientWidth+40&&getComputedStyle(e).overflowX!=='visible'&&e.clientWidth>600)e.scrollLeft=e.scrollWidth;});});
    await page.waitForTimeout(800);
    await shot('04-list-scrolled-right');

    await proj('?tab=board',READY,3500);
    await shot('05-board');
    await proj('?tab=members','text=Design QA',3000);
    await shot('06-members');

    await proj(`?tab=tasks-list&task=${TID}`,'.ant-drawer-content',4000);
    await shot('07-drawer-info');
    const nav=page.locator('.ant-drawer .ant-tabs-nav').first();
    if(want('08-drawer-tabbar')&&await nav.isVisible().catch(()=>false)){const bb=await nav.boundingBox(); await page.screenshot({path:`${OUT}/${tag}-08-drawer-tabbar.png`,clip:{x:Math.max(0,bb.x-24),y:Math.max(0,bb.y-70),width:Math.min(bb.width+48,1600),height:bb.height+110}});}
    log.notes.push(`${tag}: drawer tabs = ${JSON.stringify(await page.locator('.ant-drawer .ant-tabs-tab').allInnerTexts())}`);
    log.notes.push(`${tag}: drawer detail labels = ${JSON.stringify(await page.locator('.ant-drawer .ant-form-item-label').allInnerTexts())}`);
    log.notes.push(`${tag}: project tabs = ${JSON.stringify(await (async()=>{await proj('?tab=tasks-list',READY,500);return page.locator('.ant-tabs-tab').allInnerTexts();})())}`);

    for(const [w,h,label] of [[1024,768,'1024'],[768,1024,'768'],[390,844,'390']]){
      await page.setViewportSize({width:w,height:h});
      await proj('?tab=tasks-list',READY,2500);
      await shot(`12-narrow-${label}-list`);
      await proj('?tab=board',READY,3000);
      await shot(`13-narrow-${label}-board`);
      await proj(`?tab=tasks-list&task=${TID}`,'.ant-drawer-content',3500);
      await shot(`14-narrow-${label}-drawer`);
    }
    await ctx.close();
    fs.writeFileSync(`${OUT}/log-${MODE}.json`,JSON.stringify(log,null,1));
  }
  await browser.close();
})();
