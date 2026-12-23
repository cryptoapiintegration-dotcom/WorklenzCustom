const fs=require('fs');const {svg}=require('./icons.cjs');
const T={
light:{bg:'#ffffff',layout:'#f5f5f5',elev:'#ffffff',text:'rgba(0,0,0,0.88)',text2:'rgba(0,0,0,0.65)',text3:'rgba(0,0,0,0.45)',text4:'rgba(0,0,0,0.25)',border:'#d9d9d9',border2:'#f0f0f0',fill2:'rgba(0,0,0,0.06)',fill3:'rgba(0,0,0,0.04)',primary:'#1890ff',primaryBg:'#e6f7ff',primaryBorder:'#91d5ff',primaryHover:'#40a9ff',success:'#52c41a',successBg:'#f6ffed',successBorder:'#b7eb8f',error:'#ff4d4f',errorT:'#d9363e',errorBg:'#fff2f0',
 bubble:'#f0f2f5',bubbleBorder:'#e6e6e6',own:'#e1f3ff',mention:'#f0f2f5',mentionC:'#1890ff',mentionB:'#e6e6e6',react:'#f5f5f5',reactB:'#d9d9d9',reactC:'#595959',reacted:'#e6f4ff',reactedB:'#91caff',reactedC:'#0958d9',hover:'#ffffff',hoverB:'#e6e6e6',shadow:'0 6px 16px 0 rgba(0,0,0,.08),0 3px 6px -4px rgba(0,0,0,.12),0 9px 28px 8px rgba(0,0,0,.05)',body:'#333'},
dark:{bg:'#1f1f1f',layout:'#141414',elev:'#1f1f1f',text:'rgba(255,255,255,0.85)',text2:'rgba(255,255,255,0.65)',text3:'rgba(255,255,255,0.45)',text4:'rgba(255,255,255,0.25)',border:'#424242',border2:'#303030',fill2:'rgba(255,255,255,0.06)',fill3:'rgba(255,255,255,0.04)',primary:'#176dbe',primaryBg:'#153450',primaryBorder:'#153450',primaryHover:'#388ed3',success:'#49aa19',successBg:'#162312',successBorder:'#274916',error:'#dc4446',errorT:'#e86e6b',errorBg:'#2c1618',
 bubble:'#2a2a2a',bubbleBorder:'#333',own:'#1e3a5f',mention:'#2a3a4a',mentionC:'#40a9ff',mentionB:'#2a4a6d',react:'#262626',reactB:'#434343',reactC:'#d1d0d3',reacted:'#1e3a5f',reactedB:'#2a4a6d',reactedC:'#69b1ff',hover:'#2a2a2a',hoverB:'#3a3a3a',shadow:'0 6px 16px 0 rgba(0,0,0,.08),0 3px 6px -4px rgba(0,0,0,.12),0 9px 28px 8px rgba(0,0,0,.05)',body:'#d1d0d3'}};
const I=(n,s=12)=>svg(n,s);
const EMO={'👍':['LikeFilled','#faad14'],'❤️':['HeartFilled','#f5222d'],'😄':['SmileFilled','#faad14'],'🎉':['StarFilled','#fa8c16']};
const emo=(e,s=12)=>`<span style="color:${EMO[e][1]};display:inline-flex">${svg(EMO[e][0],s)}</span>`;
const PEOPLE={maya:['Maya Chen','#f56a00'],alex:['Alex Rivera','#7265e6'],priya:['Priya Raghunathan-Whitfield','#00a2ae'],sam:['Sam Okafor','#1890ff'],lee:['Lee Park','#87d068']};
const av=(k,s=28)=>`<span class="av" style="width:${s}px;height:${s}px;background:${PEOPLE[k][1]};font-size:${Math.round(s*.46)}px">${PEOPLE[k][0][0]}</span>`;
let ANN=true;
let SEEN=new Set();const ann=n=>{if(!ANN||SEEN.has(n))return '';SEEN.add(n);return `<i class="ann">${n}</i>`};
const chip=(k,o={})=>{const me=k==='sam';const ro=o.readonly;return `<span class="chip${me?' me':''}${ro?' ro':''}" ${o.hl?'data-hl':''}>${av(k,18)}<span class="chip-name">${PEOPLE[k][0]}</span>${ro?'':`<span class="chip-x" role="button" aria-label="Remove assignee">${I('CloseOutlined',8)}</span>`}${ann(o.a||5)}</span>`};
const assignBtn=()=>`<button class="abtn">${I('UserAddOutlined')}<span>Assign</span>${ann(5)}</button>`;
const mention=n=>`<span class="mentions">@${n}</span>`;
const react=(e,c,r)=>`<span class="reaction${r?' reacted':''}">${emo(e,12)} ${c}</span>`;
const bubble=(txt,o={})=>`<div class="bubble${o.own?' own':''}${o.deleted?' deleted':''}">${txt}${o.att?`<div class="atts"><span class="att">${I('PaperClipOutlined',12)}<span>wireframe-v2.png</span></span><span class="att">${I('PaperClipOutlined',12)}<span>error-log.txt</span></span>${ann(16)}</div>`:''}${o.react?`<div class="reacts">${o.react}</div>`:''}</div>`;
const meta=(k,t,small)=>`<div class="meta"><span class="author" ${small?'style="font-size:12px"':''}>${PEOPLE[k][0]}</span><span class="time">${t}</span></div>`;
const hoverBar=(own)=>`<div class="hbar ${own?'r':''}"><span class="qe">${emo('👍',16)}</span><span class="qe">${emo('❤️',16)}</span><span class="qe">${emo('😄',16)}</span><span class="hdiv"></span><span class="hbtn">${I('UserAddOutlined',14)}</span><span class="hbtn">${I('LinkOutlined',14)}</span><span class="hbtn">${I('EditOutlined',14)}</span><span class="hbtn">${I('DeleteOutlined',14)}</span></div>`;

function root(k,t,txt,o={}){
  const own=k==='sam';
  return `<div class="c ${own?'own-row':''}" ${o.hl?'':''}>${av(k)}<div class="cb">${meta(k,t)}<div class="bw">${o.hover?hoverBar(own):''}${bubble(txt,o)}${ann(1)}</div></div></div>`;
}
function actions(o){
  // o: resolved, assignee, replyHidden, loading, error, focus, hoverReply
  let h='';
  if(!o.noReply) h+=`<button class="abtn${o.hoverReply?' hov':''}${o.focusReply?' foc':''}">${I('RollbackOutlined')}<span>Reply</span>${ann(3)}</button>`;
  if(!o.noResolve){
    if(o.loading) h+=`<button class="abtn" aria-busy="true" disabled><span class="spin">${I('LoadingOutlined')}</span><span>Resolving…</span>${ann(15)}</button>`;
    else if(o.resolved) h+=`<button class="abtn">${I('UndoOutlined')}<span>Reopen</span>${ann(4)}</button>`;
    else h+=`<button class="abtn${o.focusResolve?' foc':''}">${I('CheckCircleOutlined')}<span>Resolve</span>${ann(4)}</button>`;
  }
  if(o.assignee) h+=chip(o.assignee,{readonly:o.resolved});
  else if(!o.noAssign) h+=assignBtn();
  if(o.error) h+=`<span class="err">${I('ExclamationCircleFilled')}<span>Couldn’t resolve thread.</span><button class="link">Retry</button>${ann(15)}</span>`;
  return `<div class="actions">${h}${ann(2)}</div>`;
}
function reply(k,t,txt,o={}){
  const own=k==='sam';
  return `<div class="rp ${own?'own-row':''} ${o.last?'last':''}">${av(k,24)}<div class="cb">${meta(k,t,true)}<div class="bw">${o.hover?hoverBar(own):''}${bubble(txt,{...o,own})}${o.a7?ann(7):''}</div>${o.assignee?`<div class="actions" style="margin-top:2px">${chip(o.assignee,{a:5})}</div>`:''}</div></div>`;
}
function replyComposer(o={}){
  return `<div class="rp last composer-row"><div class="rc" ${''}>${ann(8)}
   <div class="rc-top"><span>Replying to <b>${o.to||'Maya Chen'}</b></span><span class="x">${I('CloseOutlined',10)}</span></div>
   <div class="editor">${o.text||'Agreed — I’ll update the endpoint docs. '+mention('Alex Rivera')+' can you review?'}${o.empty?'<span class="ph">Write a reply…</span>':''}</div>
   ${o.err?`<div class="err block" role="alert">${I('ExclamationCircleFilled')}<span>Failed to send reply. Try again.</span></div>`:''}
   <div class="rc-foot">${o.assignee?chip(o.assignee):assignBtn()}<span class="hint">Ctrl+Enter to send</span><button class="btn sm">Cancel</button><button class="btn sm primary ${o.loading?'loading':''}">${o.loading?`<span class="spin">${I('LoadingOutlined')}</span>`:''}Reply</button></div></div></div>`;
}
const replies=(inner)=>`<div class="replies">${ann(6)}${inner}</div>`;
const toolbar=(n,on)=>`<div class="toolbar"><span class="sw ${on?'on':''}" role="switch" aria-checked="${on}"><i></i></span><span class="tl">Show resolved (${n})</span>${ann(12)}</div>`;
const showEarlier=n=>`<div class="rp more"><button class="link">${I('DownOutlined',10)}<span>Show ${n} earlier replies</span></button>${ann(10)}</div>`;
const picker=(o={})=>`<div class="picker ${o.up?'up':''}" style="${o.style||''}">${ann(9)}<div class="psearch">${o.q?o.q:'<span class="ph">Search members</span>'}</div><div class="plist">${(o.list||['sam','maya','alex','priya','lee']).map(k=>`<div class="prow ${o.sel===k?'sel':''} ${o.hov===k?'hov':''}">${av(k,24)}<span class="pn"><b>${PEOPLE[k][0]}${k==='sam'?' (you)':''}</b><em>${k}@acme.co</em></span>${o.sel===k?I('CheckOutlined',12):''}</div>`).join('')}</div><div class="pfoot"><button class="abtn" ${o.sel?'':'disabled'}>Clear assignee</button></div></div>`;
const resolvedSummary=(o)=>`<div class="rs" ${''}>${ann(11)}<span class="rs-ic">${I('CheckCircleFilled',16)}</span><div class="rs-t"><div class="rs-q"><b>${PEOPLE[o.root][0]}:</b> ${o.snip}</div><div class="rs-m">Resolved by <b>${PEOPLE[o.by][0]}</b> · ${o.when} · ${o.count} comments</div></div>${o.assignee?chip(o.assignee,{readonly:true,a:5}):''}<button class="abtn"><span class="rs-reopen">${I('UndoOutlined')}<span class="lbl">Reopen</span></span></button><button class="abtn icon" aria-label="${o.open?'Collapse':'Expand'} thread" aria-expanded="${!!o.open}">${I(o.open?'UpOutlined':'DownOutlined',12)}</button></div>`;
const orphan=()=>`<div class="ph-wrap"><div class="orph">${I('LockOutlined')}<span>Original comment is hidden by the 90-day history limit</span>${ann(14)}</div></div>`;
const thread=(inner,cls='')=>`<div class="thread ${cls}">${inner}</div>`;
const sep=t=>`<div class="sep"><span>${t}</span></div>`;

const R1="Can we confirm the API returns <code>parent_comment_id</code> for imported comments before we ship?";
const scenarios={
thread:()=>toolbar(2,false)+sep('Today')+
 thread(root('maya','2h ago',R1)+actions({assignee:'sam'})+replies(
  reply('alex','1h ago','Confirmed on staging. '+mention('Maya Chen')+' it also returns <code>assignee</code>. See the attached capture.',{att:true,react:react('👍',2,true)+react('🎉',1,false),a7:true,last:false})+
  reply('sam','35m ago','Great, closing the loop with QA.',{last:true,react:react('👍',1,false)}))) +
 thread(root('alex','50m ago','Draft copy for the empty state is ready for review.')+actions({}))+
 thread(root('priya','12m ago','Please double-check the retention wording with legal before we publish the release notes.')+actions({assignee:'priya'})),
'reply-composer':()=>sep('Today')+thread(root('maya','2h ago',R1)+actions({assignee:'sam'})+replies(
  reply('alex','1h ago','Confirmed on staging, returns the new fields.',{})+replyComposer({assignee:'alex'}))),
'assignee-picker':()=>sep('Today')+`<div style="position:relative">`+thread(root('maya','2h ago',R1)+actions({})+`<div style="position:relative">${picker({sel:'maya',hov:'alex',style:'left:36px;top:-2px'})}</div>`)+`<div style="height:236px"></div></div>`,
'long-thread':()=>sep('Today')+thread(root('maya','Yesterday','Release checklist: who owns the migration rollback plan?')+actions({assignee:'alex'})+replies(
  showEarlier(4)+reply('lee','3h ago','I wrote the rollback notes — linking them in the PR.',{})+reply('sam','1h ago','Thanks! Marking as handled once the PR is merged.',{last:true}))),
'resolved-hidden':()=>toolbar(2,false)+sep('Today')+thread(root('alex','50m ago','Draft copy for the empty state is ready for review.')+actions({})+replies(reply('maya','20m ago','Looks good to me, small tweak on the CTA.',{last:true}))),
'resolved-shown':()=>toolbar(2,true)+sep('Yesterday')+
 thread(resolvedSummary({root:'maya',snip:'Can we confirm the API returns the new fields before we ship?',by:'sam',when:'2h ago',count:3,assignee:'alex'}),'resolved')+
 thread(resolvedSummary({root:'lee',snip:'Release checklist: who owns the rollback plan?',by:'maya',when:'Yesterday',count:4,open:true}) +
   `<div class="exp">`+root('lee','Yesterday','Release checklist: who owns the rollback plan?')+actions({resolved:true,noAssign:true,noReply:true})+replies(reply('sam','Yesterday','I do — notes are linked in the PR.',{last:true}))+`</div>`,'resolved open')+
 sep('Today')+thread(root('alex','50m ago','Draft copy for the empty state is ready for review.')+actions({assignee:'sam'})),
'deleted-orphan':()=>sep('Today')+
 thread(`<div class="c">${av('maya')}<div class="cb">${meta('maya','Yesterday')}<div class="bw">${bubble('This message was deleted',{deleted:true})}${ann(13)}</div></div></div>`+replies(reply('alex','Yesterday','Replying here so we keep the context.',{})+reply('sam','5h ago','Noted. Thanks for flagging.',{last:true})))+
 `<div style="height:16px"></div>`+thread(orphan()+replies(reply('lee','3h ago','Following up on the older discussion: this is now live.',{last:true,assignee:'sam'}))),
'action-states':()=>sep('Today')+
 thread(root('maya','2h ago','Resolving… (request in flight)')+actions({loading:true,assignee:'alex'}))+
 thread(root('alex','50m ago','Resolve failed — inline error with retry.')+actions({error:true}))+
 thread(root('lee','20m ago','Hover bar is shown on pointer hover; keyboard focus ring on Resolve.',{hover:true})+actions({focusResolve:true,hoverReply:true}))+
 thread(replyComposer({loading:true,text:'Posting your reply…'}).replace('composer-row','composer-row solo'),'')+
 thread(replyComposer({err:true,text:'This reply failed to send; the text is preserved.',to:'Alex Rivera'}).replace('composer-row','composer-row solo')),
composer:()=>`<div style="position:relative;height:100%">`+sep('Today')+thread(root('maya','2h ago',R1)+actions({}))+`<div style="height:12px"></div><div class="footer">${ann(8)}<div class="editor big">Please review the schema change before Friday. ${mention('Alex Rivera')}</div><div class="frow"><button class="btn">${I('PaperClipOutlined',14)}<span class="lbl">Attach</span></button><span style="flex:1"></span>${chip('sam')}<button class="btn">Cancel</button><button class="btn primary">Comment</button></div>${picker({up:true,sel:'sam',style:'right:0;bottom:46px'})}</div></div>`,
};
const css=(th,w)=>{const t=T[th];const m=w<500;return `
*{box-sizing:border-box}html,body{margin:0}body{font:14px/1.5714 Inter,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;color:${t.text};background:${t.layout};width:${w}px}
.drawer{background:${t.bg};width:${w}px;padding:${m?16:24}px;position:relative}
.sec{display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;font-weight:600;font-size:14px}
.sec small{font-weight:400;color:${t.text2};font-size:12px}
.av{border-radius:50%;color:#fff;display:inline-flex;align-items:center;justify-content:center;flex:none;font-weight:500}
.sep{text-align:center;margin:8px 0;position:relative;font-size:11px}.sep:before{content:"";position:absolute;left:0;right:0;top:50%;height:1px;background:${th==='dark'?'#333':'#e6e6e6'}}.sep span{position:relative;padding:0 10px;background:${t.bg};color:${th==='dark'?'#d1d0d3':'#707070'}}
.thread{margin-bottom:12px;position:relative}
.c,.rp{display:flex;gap:8px;align-items:flex-start}.c .cb,.rp .cb{min-width:0;flex:1}
.own-row{flex-direction:row-reverse}.own-row .cb{display:flex;flex-direction:column;align-items:flex-end}
.meta{display:flex;gap:8px;align-items:baseline;padding:0 6px;font-size:13px}.author{font-weight:600}.time{font-size:12px;color:${t.text3}}
.bw{position:relative}.own-row .bw{display:flex;justify-content:flex-end}
.bubble{background:${t.bubble};border:1px solid ${t.bubbleBorder};border-radius:12px;padding:8px 12px;margin-top:2px;max-width:${m?'92%':'85%'};width:fit-content;font-size:13px;line-height:1.4;color:${t.body};position:relative}
.rp .bubble{padding:6px 10px;max-width:${m?'96%':'90%'}}
.bubble.own{background:${t.own};border:none}.bubble.deleted{font-style:italic;color:${t.text3}}
.bubble code{font-size:12px;background:${t.fill2};padding:0 4px;border-radius:4px}
.mentions{font-weight:500;border-radius:4px;padding:1px 4px;margin:0 1px;background:${t.mention};color:${t.mentionC};border:1px solid ${t.mentionB}}
.atts{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px;position:relative}.att{display:inline-flex;align-items:center;gap:4px;height:24px;padding:0 8px;border:1px solid ${t.border};border-radius:6px;font-size:12px;background:${t.bg};color:${t.text2}}
.reacts{position:absolute;left:12px;bottom:-12px;display:flex;gap:4px}.reaction{padding:2px 8px;border-radius:12px;font-size:12px;display:inline-flex;gap:3px;background:${t.react};border:1px solid ${t.reactB};color:${t.reactC};line-height:1.2;box-shadow:0 1px 3px rgba(0,0,0,.1)}.reaction.reacted{background:${t.reacted};border-color:${t.reactedB};color:${t.reactedC}}
.bubble:has(.reacts){margin-bottom:12px}
.actions{display:flex;align-items:center;flex-wrap:wrap;gap:4px;margin-top:4px;min-height:24px;position:relative}
.thread>.actions{margin-left:36px}.thread>.c.own-row+.actions{margin-left:0;margin-right:36px;justify-content:flex-end}
.abtn{all:unset;box-sizing:border-box;cursor:pointer;display:inline-flex;align-items:center;gap:4px;height:24px;padding:0 6px;border-radius:6px;font-size:12px;line-height:20px;color:${t.text2};position:relative}
.abtn:hover,.abtn.hov{background:${t.fill3};color:${t.text}}.abtn.foc{outline:2px solid ${t.primary};outline-offset:1px}.abtn[disabled]{color:${t.text4};cursor:not-allowed}.abtn.icon{width:24px;justify-content:center;padding:0}
.chip{display:inline-flex;align-items:center;gap:4px;height:22px;padding:0 4px 0 2px;border-radius:11px;background:${t.fill3};border:1px solid ${t.border2};font-size:12px;color:${t.text};max-width:${m?116:160}px;position:relative}
.chip-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0;padding-right:2px}.chip.me{background:${t.primaryBg};border-color:${th==='dark'?t.primary:t.primaryBorder}}.chip.ro{padding-right:8px;color:${t.text2}}.chip.ro.me{background:${t.fill3};border-color:${t.border2}}
.chip-x{display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;border-radius:50%;color:${t.text3};flex:none}
.replies{position:relative;margin-left:${m?32:36}px;margin-top:6px}
.rp{position:relative;padding-bottom:10px}.rp:before{content:"";position:absolute;left:${m?-20:-22}px;top:-8px;bottom:0;width:2px;background:${t.border};border-radius:1px}
.rp.last:before{bottom:auto;height:21px;width:${m?20:22}px;background:none;border-left:2px solid ${t.border};border-bottom:2px solid ${t.border};border-radius:0 0 0 10px;top:-8px}
.rp.last{padding-bottom:0}
.rp.more{padding-bottom:6px;align-items:center}.rp.more:before{top:-8px;bottom:0}
.rp .bw .reacts{left:10px}
.link{all:unset;cursor:pointer;display:inline-flex;align-items:center;gap:4px;font-size:12px;color:${th==='dark'?t.primaryHover:'#096dd9'};height:24px;position:relative}.link:hover{text-decoration:underline}
.err{display:inline-flex;align-items:center;gap:4px;font-size:12px;color:${t.errorT};margin-left:4px}.err.block{display:flex;margin:4px 0 0}
.spin svg{animation:s 1s linear infinite}@keyframes s{to{transform:rotate(360deg)}}
.toolbar{display:flex;justify-content:flex-end;align-items:center;gap:8px;margin-bottom:4px;font-size:12px;color:${t.text2};position:relative}
.sw{width:28px;height:16px;border-radius:8px;background:${t.text4};position:relative;display:inline-block}.sw i{position:absolute;left:2px;top:2px;width:12px;height:12px;border-radius:50%;background:#fff}.sw.on{background:${t.primary}}.sw.on i{left:14px}
.rs{display:flex;align-items:center;gap:8px;min-height:48px;padding:6px 8px 6px 12px;border:1px solid ${t.successBorder};background:${t.successBg};border-radius:8px;position:relative}
.rs-ic{color:${t.success};display:inline-flex}.rs-t{flex:1;min-width:0}.rs-q{font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:${t.text}}.rs-m{font-size:12px;color:${t.text2};white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.rs-m b,.rs-q b{font-weight:600;color:${t.text}}
.rs .chip{flex:none}${m?`.rs .chip-name{display:none}.rs .chip{padding-right:2px;max-width:none}.rs .chip.ro{padding-right:2px}.rs-reopen .lbl{display:none}`:''}
.rs-reopen{display:inline-flex;gap:4px;align-items:center}
.resolved.open .rs{border-bottom-left-radius:8px}.exp{margin-top:8px;padding-left:0}.resolved.open .rp:before,.resolved.open .rp.last:before{border-color:${t.successBorder};background-color:transparent}.resolved.open .rp:not(.last):before{background:${t.successBorder}}
.orph{display:inline-flex;align-items:center;gap:6px;padding:6px 12px;border:1px dashed ${t.border};border-radius:12px;font-size:12px;color:${t.text2};position:relative;margin-left:${m?0:36}px;max-width:100%}
.rc{flex:1;border:1px solid ${t.border};border-radius:8px;padding:8px;background:${t.bg};position:relative;min-width:0}
.composer-row.solo{margin-left:0}.composer-row.solo:before{display:none}.composer-row.solo .rc{margin:0}
.rc-top{display:flex;justify-content:space-between;font-size:12px;color:${t.text2};margin-bottom:6px}.rc-top b{color:${t.text};font-weight:600}.rc-top .x{width:20px;height:20px;display:inline-flex;align-items:center;justify-content:center;border-radius:4px;margin:-2px -2px 0 0}
.editor{min-height:60px;font-size:13px;line-height:1.4;padding:4px 6px;border-radius:6px;background:${t.bg};color:${t.text};border:1px solid ${t.primary};box-shadow:0 0 0 2px ${t.primary}33}.editor.big{min-height:76px}.ph{color:${t.text3}}
.rc-foot{display:flex;align-items:center;gap:8px;margin-top:8px;flex-wrap:wrap}.hint{margin-left:auto;font-size:11px;color:${t.text2}${m?';display:none':''}}${m?'.rc-foot .btn:first-of-type{margin-left:auto}':''}
.btn{all:unset;box-sizing:border-box;cursor:pointer;display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 15px;border:1px solid ${t.border};border-radius:6px;font-size:14px;background:${t.bg};color:${t.text}}.btn.sm{height:24px;padding:0 7px;font-size:12px}.btn.primary{background:${t.primary};border-color:${t.primary};color:#fff}.btn.loading{opacity:.7}
.footer{position:relative;border-top:1px solid ${t.border2};padding-top:12px}
.frow{display:flex;gap:8px;align-items:center;margin-top:8px}${m?'.frow .lbl{display:none}':''}
.picker{position:absolute;width:${m?'min(280px,calc(100vw - 32px))':'240px'};background:${t.elev};border-radius:8px;box-shadow:${t.shadow};padding:8px;z-index:20;${th==='dark'?'border:1px solid '+t.border2:''}}
.psearch{height:28px;border:1px solid ${t.border};border-radius:6px;padding:3px 8px;font-size:13px;margin-bottom:4px}
.prow{display:flex;align-items:center;gap:8px;height:36px;padding:0 8px;border-radius:6px;color:${t.text}}.prow.hov{background:${t.fill3}}.prow.sel{background:${t.primaryBg};color:${t.primary}}${th==='dark'?'.prow.sel{color:#fff}':''}
.pn{flex:1;min-width:0;display:flex;flex-direction:column;line-height:1.2}.pn b{font-weight:500;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.pn em{font-style:normal;font-size:11px;color:${t.text2};white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pfoot{border-top:1px solid ${t.border2};margin-top:4px;padding-top:4px}
.picker.up{}
.hbar{position:absolute;bottom:100%;left:8px;margin-bottom:4px;display:flex;gap:4px;align-items:center;padding:4px 8px;border-radius:20px;background:${t.hover};border:1px solid ${t.hoverB};box-shadow:0 2px 8px rgba(0,0,0,.15);z-index:5;white-space:nowrap}.hbar.r{left:auto;right:8px}.qe{font-size:17px;padding:0 3px}.hdiv{width:1px;height:16px;background:${t.border2};margin:0 4px}.hbtn{display:inline-flex;padding:3px 4px;color:${t.text2}}
.ann{position:absolute;right:-6px;top:-8px;width:16px;height:16px;border-radius:50%;background:#eb2f96;color:#fff;font:700 10px/16px Arial;text-align:center;font-style:normal;z-index:50;pointer-events:none}
.actions>.ann{right:auto;left:-20px;top:4px}.replies>.ann{left:-22px;top:-8px;right:auto}.rs>.ann{left:-6px;right:auto}.rc>.ann{left:-28px;right:auto;top:6px}.footer>.ann{left:-6px;top:6px}.picker>.ann{left:-8px}.abtn .ann,.chip .ann{top:-9px;right:-8px}.toolbar>.ann{right:auto;left:0;top:-6px}.orph>.ann{left:-8px;right:auto}.rp.more .ann{right:auto;left:150px;top:0}.bw>.ann{right:auto;left:-6px;top:-4px}.atts>.ann,.err>.ann{top:-10px;right:-8px}.err>.ann{right:-18px}
`};
const frameHTML=(th,w,name)=>`<!doctype html><meta charset=utf-8><style>${css(th,w)}</style><div class="drawer"><div class="sec"><span>Comments</span></div>${(SEEN=new Set(),scenarios[name]())}</div><script>document.documentElement.setAttribute('data-h',document.querySelector('.drawer').getBoundingClientRect().height)</script>`;
const out='/workspace/mock/out';fs.mkdirSync(out,{recursive:true});
const names=Object.keys(scenarios);
for(const n of names)for(const th of ['light','dark'])for(const [w,wn] of [[720,'desktop'],[375,'mobile']]){fs.writeFileSync(`${out}/${n}__${th}__${wn}.html`,frameHTML(th,w,n));}
console.log(names.join(' '));
