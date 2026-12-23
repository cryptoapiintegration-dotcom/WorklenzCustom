const { chromium } = require('/workspace/wl/tools/node_modules/playwright-core');
const fs=require('fs');
const MODE=process.argv[2];
const HIDS=(process.argv[3]||'roadmap,backlog,finance,workload,updates').split(',');
const OUT='/workspace/wl/shots';
const {pid}=JSON.parse(fs.readFileSync('/workspace/wl/seed.json'));
const BASE='http://localhost:5173';
const state=JSON.parse(fs.readFileSync('/workspace/wl/state.json'));
const res=[];
(async()=>{
  const browser=await chromium.launch({executablePath:'/usr/bin/chromium',args:['--no-sandbox','--disable-gpu']});
  for(const theme of ['light','dark']){
    const ctx=await browser.newContext({viewport:{width:1600,height:900}});
    await ctx.addCookies(state.cookies.map(({name,value,path,expires,httpOnly,secure,sameSite})=>({name,value,path,domain:'localhost',httpOnly,secure,sameSite,expires})));
    await ctx.addInitScript(t=>{localStorage.setItem('theme',t);},theme);
    const page=await ctx.newPage();
    const errs=[]; page.on('console',m=>{if(m.type()==='error')errs.push(m.text().slice(0,200));}); page.on('pageerror',e=>errs.push('PAGEERROR '+e));
    const reqs=[]; page.on('request',r=>{const u=r.url(); if(/roadmap|backlog|finance|sprints|releases/i.test(u)&&u.includes('3000'))reqs.push(u.replace('http://localhost:3000',''));});
    for(const hid of HIDS){
      reqs.length=0; errs.length=0;
      await page.goto(`${BASE}/worklenz/projects/${pid}?tab=${hid}`,{waitUntil:'domcontentloaded'});
      await page.waitForSelector('text=Design landing page hero',{timeout:200000}).catch(()=>{});
      await page.waitForTimeout(2500);
      const active=await page.locator('.ant-tabs-tab-active').allInnerTexts();
      res.push({mode:MODE,theme,hid,finalUrl:page.url().replace(BASE,''),active,listVisible:await page.locator('text=Design landing page hero').first().isVisible().catch(()=>false),hiddenTabRequests:[...reqs],consoleErrors:[...errs]});
      if(hid==='roadmap') await page.screenshot({path:`${OUT}/${MODE}-${theme}-09-hidden-tab-roadmap-redirect.png`});
      fs.writeFileSync(`${OUT}/redirect-${MODE}.json`,JSON.stringify(res,null,1));
    }
    await ctx.close();
  }
  await browser.close();
})();
