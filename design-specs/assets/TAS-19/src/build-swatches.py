import sys, pathlib, json
out=pathlib.Path(sys.argv[1])
def hx(h):
    h=h.lstrip('#'); return tuple(int(h[i:i+2],16) for i in (0,2,4))
def comp(fg,bg):  # fg=(r,g,b,a)
    r,g,b,a=fg; return tuple(round(a*c+(1-a)*d) for c,d in zip((r,g,b),bg))
def lum(c):
    f=lambda v:(v/255/12.92) if v/255<=.03928 else (((v/255)+.055)/1.055)**2.4
    r,g,b=[f(v) for v in c]; return .2126*r+.7152*g+.0722*b
def cr(a,b):
    la,lb=lum(a),lum(b); hi,lo=max(la,lb),min(la,lb); return (hi+.05)/(lo+.05)
T={'light':{'surface':hx('#ffffff')}, 'dark':{'surface':hx('#1f1f1f')}}
tok={
 'light':dict(text=(0,0,0,.88),sec=(0,0,0,.65),icon=(0,0,0,.55),chip_bg=(0,0,0,.04),chip_bg_hover=(0,0,0,.07),chip_bg_open=(24,144,255,.08),chip_border=(0,0,0,.12),chip_border_hover=(0,0,0,.20),sel=hx('#0958d9')+(1,),focus=hx('#0958d9')+(1,),open_border=hx('#0958d9')+(1,)),
 'dark':dict(text=(255,255,255,.85),sec=(255,255,255,.65),icon=(255,255,255,.55),chip_bg=(255,255,255,.06),chip_bg_hover=(255,255,255,.10),chip_bg_open=(23,125,220,.16),chip_border=(255,255,255,.14),chip_border_hover=(255,255,255,.24),sel=hx('#69b1ff')+(1,),focus=hx('#69b1ff')+(1,),open_border=hx('#69b1ff')+(1,)),
}
rows=[]
res={}
for th in ('light','dark'):
    S=T[th]['surface']; k=tok[th]
    def over(bgkey): return comp(k[bgkey],S)
    def txt(fgkey,bg): return comp(k[fgkey],bg) if k[fgkey][3]<1 else k[fgkey][:3]
    items=[
     ('--wl-chip-bg (rest fill)', k['chip_bg'], None, None, over('chip_bg')),
     ('--wl-chip-bg-hover', k['chip_bg_hover'], None, None, over('chip_bg_hover')),
     ('--wl-chip-bg-open', k['chip_bg_open'], None, None, over('chip_bg_open')),
     ('--wl-chip-border (rest)', k['chip_border'], 'surface', None, comp(k['chip_border'],S)),
     ('--wl-chip-border-hover', k['chip_border_hover'], 'surface', None, comp(k['chip_border_hover'],S)),
    ]
    def row(name,raw,fg,bg,note):
        return dict(name=name,raw=raw,fg=fg,bg=bg,ratio=round(cr(fg,bg),2),note=note)
    bgs={'rest':over('chip_bg'),'hover':over('chip_bg_hover'),'open':over('chip_bg_open')}
    R=[]
    R.append(row('chip text on rest fill (--wl-chip-text)', str(k['text']), comp(k['text'],bgs['rest']), bgs['rest'], 'text >=4.5'))
    R.append(row('chip text on hover fill', str(k['text']), comp(k['text'],bgs['hover']), bgs['hover'], 'text >=4.5'))
    R.append(row('chip icon on rest fill (--wl-icon)', str(k['icon']), comp(k['icon'],bgs['rest']), bgs['rest'], 'icon >=3'))
    R.append(row('muted text (+N, Add details) on rest fill', str(k['sec']), comp(k['sec'],bgs['rest']), bgs['rest'], 'text >=4.5'))
    R.append(row('open text/icon (--wl-selected-text) on open fill', '#%02x%02x%02x'%k['sel'][:3], k['sel'][:3], bgs['open'], 'text >=4.5'))
    R.append(row('chip border rest vs surface', str(k['chip_border']), comp(k['chip_border'],S), S, 'decorative (label always inside)'))
    R.append(row('open border (--wl-chip-border-open) vs surface', '#%02x%02x%02x'%k['open_border'][:3], k['open_border'][:3], S, 'UI >=3'))
    R.append(row(':focus-visible ring (--wl-focus-ring) vs surface', '#%02x%02x%02x'%k['focus'][:3], k['focus'][:3], S, 'UI >=3'))
    res[th]=dict(S=S,bgs=bgs,R=R)
json.dump({t:[(r['name'],r['raw'],r['ratio'],r['note']) for r in res[t]['R']] for t in res},open(out/'contrast.json','w'),indent=1)
rgb=lambda c:'rgb(%d,%d,%d)'%tuple(c)
html='<!doctype html><meta charset=utf-8><style>body{margin:0;padding:24px;font-family:"DejaVu Sans",sans-serif;background:#888;display:flex;gap:24px}.p{width:700px;padding:16px;border-radius:8px}h3{margin:0 0 4px;font-size:14px}.s{font-size:11px;margin-bottom:12px;opacity:.8}.r{display:flex;align-items:center;gap:10px;height:40px;font-size:11px}.sw{width:92px;height:28px;border-radius:14px;display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:600;flex:none}.n{flex:1;min-width:0}.n b{display:block;font-size:11px}.n i{font-style:normal;opacity:.75;font-size:10px}.v{width:150px;font-size:10px;opacity:.85}.c{width:74px;text-align:right;font-weight:700}.ok{color:#389e0d}.dk .ok{color:#73d13d}.bad{color:#cf1322}</style>'
for th,pcol,fgc in (('light','#ffffff','#000'),('dark','#1f1f1f','#fff')):
    d=res[th]; S=d['S']
    html+=f'<div class="p {"dk" if th=="dark" else ""}" style="background:{pcol};color:{"rgba(0,0,0,.88)" if th=="light" else "rgba(255,255,255,.85)"}"><h3>{th.title()} &mdash; drawer surface {"#ffffff" if th=="light" else "#1f1f1f"}</h3><div class="s">swatch composited over the surface &middot; ratio = WCAG 2.x contrast of the listed pair</div>'
    for r in d['R']:
        fg=r['fg']; bg=r['bg']; need=4.5 if 'text >=4.5' in r['note'] else 3.0
        dec = r['note'].startswith('decorative')
        ok = r['ratio']>=need
        tag = ('INFO' if dec else ('AA' if ok else 'FAIL'))
        cls = 'ok' if (ok or dec) else 'bad'
        sample = f'<div class="sw" style="background:{rgb(bg)};color:{rgb(fg)};border:1px solid {rgb(comp(tok[th]["chip_border"],S))}">Aa High</div>' if 'text' in r['note'] or 'icon' in r['note'] else f'<div class="sw" style="background:{rgb(S)};border:2px solid {rgb(fg)}"></div>'
        html+=f'<div class="r">{sample}<div class="n"><b>{r["name"]}</b><i>{r["note"]}</i></div><div class="v">{r["raw"]}</div><div class="c {cls}">{r["ratio"]}:1 {tag}</div></div>'
    html+='</div>'
(out/'palette-swatches.html').write_text(html)
for th in res:
    for r in res[th]['R']: print(th, r['name'], r['ratio'])
