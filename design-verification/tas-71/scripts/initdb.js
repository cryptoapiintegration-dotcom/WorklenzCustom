const {Client}=require('/workspace/wl/repo/worklenz-backend/node_modules/pg');
const fs=require('fs'),path=require('path');
const D='/workspace/wl/repo/worklenz-backend/database/sql';
(async()=>{
  const a=new Client({host:'127.0.0.1',user:'postgres',password:'pw',database:'postgres'});
  await a.connect(); await a.query('CREATE DATABASE worklenz_db').catch(e=>console.log(e.message)); await a.end();
  const c=new Client({host:'127.0.0.1',user:'postgres',password:'pw',database:'worklenz_db'});
  await c.connect();
  const files=['0_extensions.sql','1_tables.sql','indexes.sql','4_functions.sql','triggers.sql','3_views.sql','2_dml.sql',
    ...fs.readdirSync(D+'/migrations').filter(f=>f.endsWith('.sql')).sort().map(f=>'migrations/'+f)];
  for(const f of files){ try{ await c.query(fs.readFileSync(path.join(D,f),'utf8')); console.log('ok',f);}catch(e){console.log('FAIL',f,e.message);} }
  await c.end();
})();
