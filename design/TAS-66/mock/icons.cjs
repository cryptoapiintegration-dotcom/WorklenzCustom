const base='/workspace/icons/x/package/lib/asn/';
function svg(name,size=12){
  const m=require(base+name+'.js').default.icon;
  const rec=n=>typeof n==='string'?n:`<${n.tag}${Object.entries(n.attrs||{}).map(([k,v])=>` ${k}="${v}"`).join('')}>${(n.children||[]).map(rec).join('')}</${n.tag}>`;
  const a=m.attrs||{};
  return `<svg viewBox="${a.viewBox||'64 64 896 896'}" width="${size}" height="${size}" fill="currentColor" focusable="false" aria-hidden="true" style="flex:none">${(m.children||[]).map(rec).join('')}</svg>`;
}
module.exports={svg};
