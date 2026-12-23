const { request } = require('/workspace/wl/tools/node_modules/playwright-core');
const {Client}=require('/workspace/wl/repo/worklenz-backend/node_modules/pg');
const fs=require('fs');
const API='http://localhost:3000';
(async()=>{
  const ctx = await request.newContext({baseURL:API, extraHTTPHeaders:{Origin:'http://localhost:5173','Content-Type':'application/json'}});
  const tok=async()=>{const r=await ctx.get('/csrf-token'); const j=await r.json().catch(()=>({})); return j.token||r.headers()['x-csrf-token'];};
  let t=await tok();
  const call=async(m,u,b)=>{const r=await ctx[m](u,{data:b,headers:{'X-CSRF-Token':t}});const tx=await r.text();if(!r.ok()||tx.includes('"done":false'))console.log(m,u,r.status(),tx.slice(0,300));try{return JSON.parse(tx);}catch{return {}}};
  await call('post','/secure/signup',{name:'Design QA',email:'qa@example.com',password:'Passw0rd!Qa1',team_name:'QA Team'});
  t=await tok();
  await ctx.storageState({path:'/workspace/wl/state.json'});
  const db=new Client({host:'127.0.0.1',user:'postgres',password:'pw',database:'worklenz_db'}); await db.connect();
  await db.query('update users set setup_completed=true');
  const st=(await db.query("select id from sys_project_statuses order by name limit 1")).rows[0].id;
  const he=(await db.query("select id from sys_project_healths limit 1")).rows[0].id;
  const p=await call('post','/api/v1/projects',{name:'Website Redesign',key:'WEB',color_code:'#70a6f3',status_id:st,health_id:he,project_type:'general',notes:'Demo project'});
  const pid=p.body?.id; console.log('project',pid);
  const sts=(await call('get','/api/v1/statuses?project='+pid)).body;
  const pri=(await db.query("select id,name from task_priorities order by value")).rows;
  const names=[['Design landing page hero',2,3],['Write onboarding copy',1,0],['Set up analytics dashboard',0,5],['Fix navbar overflow on mobile',2,2],['Prepare QA checklist',1,0],['Review brand colors',0,1],['Integrate payment provider',2,8],['Update footer links',0,0]];
  for(const [i,[n,p_,h]] of names.entries()){
    await call('post','/api/v1/tasks',{name:n,project_id:pid,priority_id:pri[p_].id,status_id:sts[i%sts.length].id,total_hours:h,total_minutes:0,end_date:new Date(Date.now()+86400000*(i+1)).toISOString()});
  }
  const tasks=(await db.query('select id,name from tasks order by created_at')).rows;
  fs.writeFileSync('/workspace/wl/seed.json',JSON.stringify({pid}));
  fs.writeFileSync('/workspace/wl/tasks.json',JSON.stringify(tasks));
  console.log('seeded',pid,tasks.length);
  await db.end();
})();
