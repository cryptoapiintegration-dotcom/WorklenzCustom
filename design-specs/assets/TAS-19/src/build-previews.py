#!/usr/bin/env python3
"""Generates self-contained HTML previews for the TAS-19 Details delta spec."""
import sys, pathlib
out = pathlib.Path(sys.argv[1]); out.mkdir(parents=True, exist_ok=True)

TOKENS = """
:root{
 --wl-fill-hover:rgba(0,0,0,.04);--wl-fill-active:rgba(0,0,0,.07);--wl-fill-selected:rgba(24,144,255,.08);
 --wl-text:rgba(0,0,0,.88);--wl-text-secondary:rgba(0,0,0,.65);--wl-icon:rgba(0,0,0,.55);
 --wl-selected-text:#0958d9;--wl-focus-ring:#0958d9;--wl-surface:#ffffff;--wl-page:#f5f5f5;--wl-divider:#e8e8e8;
 --wl-chip-bg:rgba(0,0,0,.04);--wl-chip-bg-hover:rgba(0,0,0,.07);--wl-chip-bg-open:rgba(24,144,255,.08);
 --wl-chip-border:rgba(0,0,0,.12);--wl-chip-border-hover:rgba(0,0,0,.2);--wl-chip-border-open:#0958d9;
 --wl-axis:#d4380d;--wl-prio-high:#cf1322;--wl-switch-on:#1677ff;--wl-switch-off:rgba(0,0,0,.25);
}
.dark{
 --wl-fill-hover:rgba(255,255,255,.06);--wl-fill-active:rgba(255,255,255,.10);--wl-fill-selected:rgba(23,125,220,.16);
 --wl-text:rgba(255,255,255,.85);--wl-text-secondary:rgba(255,255,255,.65);--wl-icon:rgba(255,255,255,.55);
 --wl-selected-text:#69b1ff;--wl-focus-ring:#69b1ff;--wl-surface:#1f1f1f;--wl-page:#141414;--wl-divider:#303030;
 --wl-chip-bg:rgba(255,255,255,.06);--wl-chip-bg-hover:rgba(255,255,255,.10);--wl-chip-bg-open:rgba(23,125,220,.16);
 --wl-chip-border:rgba(255,255,255,.14);--wl-chip-border-hover:rgba(255,255,255,.24);--wl-chip-border-open:#69b1ff;
 --wl-axis:#ff9c6e;--wl-prio-high:#ff7875;--wl-switch-on:#177ddc;--wl-switch-off:rgba(255,255,255,.3);
}
"""

CSS = TOKENS + """
*{box-sizing:border-box}
body{margin:0;padding:24px;font-family:"DejaVu Sans",Inter,system-ui,sans-serif;background:var(--wl-page);color:var(--wl-text);-webkit-font-smoothing:antialiased}
.sheet{display:flex;gap:24px;align-items:flex-start}
.col{display:flex;flex-direction:column;gap:8px}
.cap{font-size:12px;font-weight:700;color:var(--wl-text);letter-spacing:.02em}
.cap small{display:block;font-weight:400;color:var(--wl-text-secondary);font-size:11px;margin-top:2px}
.drawer{background:var(--wl-surface);border:1px solid var(--wl-divider);border-radius:8px;overflow:hidden;position:relative;font-size:13px;height:var(--h,640px)}
.dhead{padding:12px 16px 10px;border-bottom:1px solid var(--wl-divider)}
.dhead .k{font-size:11px;color:var(--wl-text-secondary)}
.dhead .t{font-size:16px;font-weight:600;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.body{padding:4px 16px}
.sec-h{display:flex;align-items:center;gap:8px;height:36px;font-weight:700;font-size:13px}
.sec-h svg{width:10px;height:10px;transition:none;color:var(--wl-icon)}
.sec-h.open svg{transform:rotate(90deg)}
.txt{color:var(--wl-text-secondary);line-height:20px;padding:0 0 8px}
.txt i{display:block;height:8px;border-radius:4px;background:var(--wl-fill-active);margin:8px 0;width:92%}
.txt i:nth-child(2){width:78%}.txt i:nth-child(3){width:60%}
.sub{display:flex;align-items:center;gap:8px;height:36px;padding:0 8px;border-radius:8px;font-weight:500}
.sub:hover{background:var(--wl-fill-hover)}
.sub .dot{width:12px;height:12px;border-radius:50%;border:1.5px solid var(--wl-icon)}
.sub .av{font-size:9px}
.sub .dot.done{background:#52c41a;border-color:#52c41a}
.sub .n{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.av{display:inline-flex;align-items:center;justify-content:center;width:var(--s,14px);height:var(--s,14px);border-radius:50%;font-size:0;overflow:hidden;color:#fff;font-weight:700;border:1.5px solid var(--wl-surface);margin-inline-start:-4px;flex:none}
.av:first-child{margin-inline-start:0}
.avs{display:inline-flex;align-items:center}
.ico{width:14px;height:14px;flex:none;stroke:currentColor;fill:none;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}
.ico.sm{width:12px;height:12px}
/* ---------- BEFORE: expanded, values float next to labels ---------- */
.rows{display:flex;flex-direction:column;gap:4px;position:relative}
.row{display:flex;align-items:center;min-height:28px}
.row .lab{flex:0 0 112px;width:112px;color:var(--wl-text-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.row .val{flex:1 1 0;min-width:0;display:flex;align-items:center;gap:8px}
.after .row .val{justify-content:flex-end;margin-inline-end:0;flex-wrap:wrap;row-gap:0}
.lchip{min-width:0;overflow:hidden;white-space:nowrap}
.prop{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 10px 0 6px;border-radius:8px;font-weight:500;white-space:nowrap;color:var(--wl-text);min-width:0;max-width:100%}
.after .prop{margin-inline-end:-10px}                /* content edge on the axis, hover fill bleeds */
.after .prop.icon{width:28px;padding:0;justify-content:center;margin-inline-end:-7px;color:var(--wl-icon)}
.prop.icon{width:28px;padding:0;justify-content:center;color:var(--wl-icon)}
.prop.hov{background:var(--wl-fill-hover)}
.prop.link{color:var(--wl-selected-text);font-weight:500}
.prop.muted{color:var(--wl-text-secondary)}
.lchip{display:inline-flex;align-items:center;gap:6px;height:20px;padding:0 6px;border-radius:6px;font-size:12px;font-weight:500;background:color-mix(in srgb,var(--c) 14%,transparent);max-width:140px}
.lchip::before{content:"";width:8px;height:8px;border-radius:50%;background:var(--c);flex:none}
.tag{display:inline-flex;align-items:center;height:22px;padding:0 8px;border:1px solid var(--wl-divider);border-radius:6px;font-size:12px;background:var(--wl-fill-hover)}
.sw{width:28px;height:16px;border-radius:8px;background:var(--wl-switch-off);position:relative;flex:none}
.sw::after{content:"";position:absolute;top:2px;left:2px;width:12px;height:12px;border-radius:50%;background:#fff}
.sw.on{background:var(--wl-switch-on)}.sw.on::after{left:14px}
.sub-l{color:var(--wl-text-secondary);font-size:12px}
.num{display:inline-flex;align-items:center;gap:4px}
.num b{font-weight:500;min-width:18px;text-align:end;padding:0 2px}
.axis{position:absolute;top:-6px;bottom:-6px;right:0;border-right:1px dashed var(--wl-axis);pointer-events:none}
.axis-lab{position:absolute;right:0;top:-18px;font-size:10px;color:var(--wl-axis);font-weight:700;transform:translateX(0);white-space:nowrap}
.fold{position:absolute;left:0;right:0;bottom:0;height:56px;background:linear-gradient(to bottom,transparent,var(--wl-surface) 80%);display:flex;align-items:flex-end;justify-content:center;padding-bottom:6px;font-size:11px;color:var(--wl-axis);font-weight:700}
/* ---------- AFTER: collapsed chip bar ---------- */
.bar{display:flex;flex-wrap:nowrap;align-items:center;gap:6px;height:24px;padding:3px;margin:-3px -3px 6px;overflow:hidden;min-width:0}
.chip{display:inline-flex;align-items:center;gap:4px;height:24px;padding:0 8px 0 6px;border-radius:12px;border:1px solid var(--wl-chip-border);background:var(--wl-chip-bg);color:var(--wl-text);font-size:12px;font-weight:500;line-height:16px;white-space:nowrap;min-width:0;max-width:180px;flex:0 1 auto;font-family:inherit}
.chip .t{overflow:hidden;text-overflow:ellipsis;min-width:0}
.chip .ico{color:var(--wl-icon)}
.chip.hov{background:var(--wl-chip-bg-hover);border-color:var(--wl-chip-border-hover)}
.chip.act{background:var(--wl-fill-active);border-color:var(--wl-chip-border-hover);transform:none}
.chip.open{background:var(--wl-chip-bg-open);border-color:var(--wl-chip-border-open);color:var(--wl-selected-text)}
.chip.open .ico{color:var(--wl-selected-text)}
.chip.foc{outline:2px solid var(--wl-focus-ring);outline-offset:1px}
.chip.dis{cursor:default}
.chip.ic{width:24px;padding:0;justify-content:center;flex:none}
.chip .avs{--s:16px}
.chip.av-chip{padding:0 8px 0 4px}
.chip.ghost{border-style:dashed;background:transparent;color:var(--wl-text-secondary)}
.chip .dotc{width:8px;height:8px;border-radius:50%;background:var(--c);flex:none}
.chip .num2{display:inline-flex;align-items:center;gap:2px}
.chip .num2 b{font-weight:500}
.chip .plusn{color:var(--wl-text-secondary);font-weight:500}
.empty{color:var(--wl-text-secondary);font-size:12px}
.pop{position:absolute;z-index:3;background:var(--wl-surface);border:1px solid var(--wl-divider);border-radius:8px;box-shadow:0 6px 16px 0 rgba(0,0,0,.12),0 3px 6px -4px rgba(0,0,0,.12);padding:6px;font-size:12px;width:200px}
.dark .pop{box-shadow:0 6px 16px 0 rgba(0,0,0,.4)}
.pop .it{display:flex;align-items:center;gap:8px;height:28px;padding:0 8px;border-radius:6px}
.pop .it.sel{background:var(--wl-fill-selected)}
.ann{position:absolute;font-size:10px;font-weight:700;color:var(--wl-axis);white-space:nowrap}
"""

def ico(name, cls="ico"):
    P = {
     "chev":'<path d="M3.5 1.5 7.5 5l-4 3.5"/>',
     "flag":'<path d="M3 14V2.5M3 3h8.5l-1.8 3 1.8 3H3"/>',
     "cal":'<rect x="2" y="3" width="12" height="11" rx="2"/><path d="M2 6.5h12M5.5 1.5v3M10.5 1.5v3"/>',
     "clock":'<circle cx="8" cy="8" r="6"/><path d="M8 4.5V8l2.3 1.4"/>',
     "hour":'<path d="M4 2h8M4 14h8M5 2c0 3.5 6 4 6 6s-6 2.5-6 6M11 2c0 3.5-6 4-6 6"/>',
     "dollar":'<circle cx="8" cy="8" r="6"/><path d="M9.6 6.2C9.2 5.5 8.6 5.2 8 5.2c-1 0-1.7.5-1.7 1.3 0 1.9 3.5.9 3.5 2.9 0 .8-.8 1.4-1.8 1.4-.8 0-1.5-.4-1.9-1.1M8 4v1.2M8 10.8V12"/>',
     "repeat":'<path d="M3 7V6a2 2 0 0 1 2-2h7.5M10.5 1.8 12.7 4l-2.2 2.2M13 9v1a2 2 0 0 1-2 2H3.5M5.5 14.2 3.3 12l2.2-2.2"/>',
     "plus":'<path d="M8 3v10M3 8h10"/>',
     "user":'<circle cx="8" cy="5.5" r="2.5"/><path d="M3 14c0-2.8 2.2-4.5 5-4.5s5 1.7 5 4.5"/>',
     "high":'<path d="M3.5 12 8 7.5l4.5 4.5M3.5 7 8 2.5 12.5 7"/>',
     "tag":'<path d="M2 8.5V3a1 1 0 0 1 1-1h5.5L14 7.5 8.5 14 2 8.5Z"/><circle cx="5.5" cy="5.5" r="1"/>',
    }
    return f'<svg class="{cls}" viewBox="0 0 16 16">{P[name]}</svg>'

def avs(n=2, s=14):
    cols=["#1677ff","#722ed1","#13a8a8"]; ini=["AK","MR","JS"]
    return '<span class="avs" style="--s:%dpx">'%s + "".join(f'<span class="av" style="background:{cols[i]}">{ini[i]}</span>' for i in range(n)) + '</span>'

def prio(cls="ico"):
    return f'<span style="color:var(--wl-prio-high);display:inline-flex">{ico("high",cls)}</span>'

LAB='<span class="lchip" style="--c:#fa8c16">Bug</span><span class="lchip" style="--c:#2f54eb">UI</span><span class="lchip" style="--c:#13c2c2">Q4</span>'

def chrome(inner, theme, w, h=640, extra=""):
    return f'<div class="drawer {extra}" style="width:{w}px;--h:{h}px"><div class="dhead"><div class="k">WLZ-142 &middot; Onboarding</div><div class="t">Design onboarding checklist for new workspace members</div></div><div class="body">{inner}</div></div>'

DESC='<div class="sec-h open">'+ico("chev")+'Description</div><div class="txt"><i></i><i></i><i></i></div>'
SUBS=('<div class="sec-h open">'+ico("chev")+'Sub Tasks <span style="font-weight:400;color:var(--wl-text-secondary)">3</span></div>'
 '<div class="sub"><span class="dot done"></span><span class="n">Draft checklist copy</span>'+avs(1,18)+'</div>'
 '<div class="sub"><span class="dot"></span><span class="n">Review with support team</span>'+avs(1,18)+'</div>'
 '<div class="sub"><span class="dot"></span><span class="n">Ship empty-state illustration for the onboarding checklist and the tour</span></div>')

def row(lab, val, hov_idx=None):
    return f'<div class="row"><span class="lab">{lab}</span><span class="val">{val}</span></div>'

def sw(on): return f'<span class="sw{" on" if on else ""}"></span>'

def rows(after, narrow=False):
    P=lambda inner, extra="": f'<span class="prop {extra}">{inner}</span>'
    r=[]
    r.append(row("Task Key", '<span class="tag">WLZ-142</span>'))
    r.append(row("Phase", P("Sprint 12")))
    r.append(row("Assignees", P(avs(2,14)+'<span>Alex, Maria</span>' if not narrow else avs(2,14))))
    due_val = (P("Show Start Date","link")+P("Dec 24, 2026")) if after else (P("Dec 24, 2026")+P("Show Start Date","link"))
    r.append(row("Due Date", due_val))
    r.append(row("Due Time", P("17:30")))
    est = '<span class="num"><b>2</b><span class="sub-l">h</span></span><span class="num"><b>30</b><span class="sub-l">m</span></span>' if after else '<span class="num"><span class="sub-l">Hours</span><b>2</b></span><span class="num"><span class="sub-l">Minutes</span><b>30</b></span>'
    r.append(row("Time Estimation", est))
    r.append(row("Priority", P(prio()+"<span>High</span>")))
    lab = LAB if not narrow else '<span class="lchip" style="--c:#fa8c16">Bug</span><span class="lchip" style="--c:#2f54eb">UI</span><span class="lchip" style="--c:#13c2c2;max-width:34px">+1</span>'
    r.append(row("Labels", f'<span style="display:inline-flex;gap:4px;align-items:center;min-width:0">{lab}{P(ico("plus"),"icon")}</span>'))
    r.append(row("Billable", sw(True)))
    rec = (P("Configure","link muted")+sw(False)) if after else (sw(False))
    r.append(row("Recurring", rec))
    r.append(row("Notify", f'<span class="prop icon" style="width:28px">{ico("plus")}</span>' if False else (avs(1,14)+P(ico("plus"),"icon"))))
    axis = '<div class="axis"></div><div class="axis-lab">right axis</div>' if after else ''
    return f'<div class="rows">{"".join(r)}{axis}</div>'

def details_header(open_):
    return f'<div class="sec-h {"open" if open_ else ""}">{ico("chev")}Details</div>'

def chip(inner, cls="", c=None):
    st = f' style="--c:{c}"' if c else ""
    return f'<span class="chip {cls}"{st}>{inner}</span>'

def bar(level=0, state=None, empty=False, static=False):
    """level 0 full; 1 = recurring/billable/est/time icon-only ... see spec."""
    state = state or {}
    if empty:
        return '<div class="bar"><span class="chip ghost">'+ico("plus","ico sm")+'<span class="t">Add details</span></span></div>'
    S=lambda k:state.get(k,"")
    ch=[]
    ch.append(chip(prio("ico sm")+('' if level>=4 else '<span class="t">High</span>'), ("ic " if level>=4 else "")+S("prio")))
    if level>=4:
        ch.append(chip(avs(1,16),"ic "+S("assign")))
    else:
        ch.append(chip(avs(2,16),"av-chip "+S("assign")))
    ch.append(chip('<span class="dotc"></span>'+('' if level>=2 else '<span class="t">Bug</span><span class="plusn">+2</span>'), ("ic " if level>=2 else "")+S("labels"), c="#fa8c16"))
    ch.append(chip(ico("flag","ico sm")+('' if level>=2 else '<span class="t">Sprint 12</span>'), ("ic " if level>=2 else "")+S("phase")))
    ch.append(chip(ico("cal","ico sm")+('' if level>=3 else '<span class="t">Dec 24</span>'), ("ic " if level>=3 else "")+S("due")))
    ch.append(chip(ico("clock","ico sm")+('' if level>=1 else '<span class="t">17:30</span>'), ("ic " if level>=1 else "")+S("time")))
    ch.append(chip(ico("hour","ico sm")+('' if level>=1 else '<span class="num2"><b>2</b>h<b>30</b>m</span>'), ("ic " if level>=1 else "")+S("est")))
    ch.append(chip(ico("dollar","ico sm")+('' if level>=1 else '<span class="t">Billable</span>'), ("ic " if level>=1 else "")+S("bill")))
    return '<div class="bar">'+"".join(ch)+'</div>'

def after_collapsed(w, level=0, **kw):
    return chrome(details_header(False)+bar(level,**kw)+DESC+SUBS, None, w, **({} if 'h' not in kw else {}))

def before_expanded(w,h=640):
    inner = details_header(True)+rows(False,narrow=w<400)+DESC+SUBS
    return chrome(inner,None,w,h)+'' 

def with_fold(drawer_html, label):
    return drawer_html.replace('</div></div></div>','</div></div><div class="fold">'+label+'</div></div>',1) if False else drawer_html

def col(cap, sub, html):
    return f'<div class="col"><div class="cap">{cap}<small>{sub}</small></div>{html}</div>'

def page(theme, body, w=None):
    return f'<!doctype html><html class="{theme}"><head><meta charset="utf-8"><style>{CSS}</style></head><body><div class="sheet">{body}</div></body></html>'

W=680
def fold_wrap(html):
    return html.replace('</div></div>', '</div></div>', 1)

def before_panel(theme):
    d = chrome(details_header(True)+rows(False)+DESC+SUBS, theme, W, 640)
    d = d[:-6] + '<div class="fold">Description &amp; Sub Tasks are pushed below the fold &#x25BC;</div></div>'
    return col("BEFORE &mdash; Details expanded (PR #50)","Values float next to the label column; Details open by default",
               d.replace('class="drawer "','class="drawer before"'))

def after_collapsed_panel(theme):
    d = chrome(details_header(False)+bar(0)+DESC+SUBS, theme, W, 640)
    d = d.replace('class="drawer "','class="drawer after"')
    return col("AFTER (a) &mdash; Details collapsed (default)","Only non-default fields, each chip is its picker; Description + Sub Tasks visible","%s"%d)

def after_expanded_panel(theme):
    d = chrome(details_header(True)+rows(True)+DESC+SUBS, theme, W, 640)
    d = d[:-6] + '<div class="fold">Sub Tasks scroll below &#x25BC;</div></div>'
    d = d.replace('class="drawer "','class="drawer after"')
    return col("AFTER (b) &mdash; Details expanded","Keys left, every value ends on one right axis (dashed)",d)

def write(name, html): (out/name).write_text(html)

for theme in ("light","dark"):
    write(f"before-after-{theme}.html", page(theme, before_panel(theme)+after_collapsed_panel(theme)+after_expanded_panel(theme)))

# ---------- chip states ----------
def states(theme):
    def one(lbl, cls):
        return f'<div style="display:flex;align-items:center;gap:12px;height:34px"><span style="width:96px;font-size:11px;color:var(--wl-text-secondary)">{lbl}</span>{chip(prio("ico sm")+"<span class=t>High</span>", cls)}{chip(avs(2,16),"av-chip "+cls)}{chip("<span class=dotc></span><span class=t>Bug</span><span class=plusn>+2</span>",cls,c="#fa8c16")}{chip(ico("cal","ico sm")+"<span class=t>Dec 24</span>",cls)}</div>'
    items = "".join(one(l,c) for l,c in [("rest",""),("hover","hov"),("active (pressed)","act"),("open / aria-expanded","open"),(":focus-visible","foc"),("disabled / guest","dis")])
    body = f'<div class="col"><div class="cap">Chip states &mdash; 24px high, 6px gap<small>rest / hover / pressed / open / focus-visible / read-only</small></div><div class="drawer" style="width:560px;--h:290px;padding:12px 16px">{items}</div></div>'
    # popover demo
    body += '''<div class="col"><div class="cap">Open state<small>chip stays highlighted while its existing picker is open (anchor = the chip, bottom-start)</small></div><div class="drawer" style="width:300px;--h:290px;padding:12px 16px;position:relative"><div class="bar" style="margin-left:-3px">%s</div><div class="pop" style="top:50px;left:16px"><div class="it">%s High</div><div class="it sel">%s Medium &#10003;</div><div class="it">%s Low</div></div></div></div>''' % (
        chip(prio("ico sm")+"<span class=t>High</span>","open")+chip(avs(2,16),"av-chip"),
        prio("ico sm"), ico("high","ico sm"), ico("high","ico sm"))
    return body
for theme in ("light","dark"):
    write(f"states-{theme}.html", page(theme, states(theme)))

# ---------- narrow ----------
def narrow_set(theme):
    s=""
    s+=col("360px &mdash; collapsed","compaction level 3 (priority + assignees keep text/avatars)", chrome(details_header(False)+bar(3)+DESC+SUBS,theme,360,560).replace('class="drawer "','class="drawer after"'))
    s+=col("320px &mdash; collapsed","compaction level 4 (all 24&times;24 icon-only: 8&times;24+7&times;6 = 234px)", chrome(details_header(False)+bar(4)+DESC+SUBS,theme,320,560).replace('class="drawer "','class="drawer after"'))
    s+=col("320px &mdash; expanded","label column 96px; one right axis", (lambda d: d)(chrome(details_header(True)+rows(True,narrow=True).replace("112px","96px")+DESC+SUBS,theme,320,560).replace('class="drawer "','class="drawer after"')))
    return s
for theme in ("light","dark"):
    write(f"narrow-{theme}.html", page(theme, narrow_set(theme)))

# ---------- empty / edge ----------
def edge(theme):
    s=""
    s+=col("Empty state","no non-default fields: stable 24px row, expands Details", chrome(details_header(False)+bar(empty=True)+DESC+SUBS,theme,320,300).replace('class="drawer "','class="drawer after"'))
    many = '<div class="bar">'+chip(prio("ico sm")+'<span class=t>High</span>')+chip('<span class="avs" style="--s:16px">'+''.join(f'<span class="av" style="background:{c}">{i}</span>' for c,i in [("#1677ff","AK"),("#722ed1","MR"),("#13a8a8","JS")])+'</span><span class="plusn">+4</span>',"av-chip")+chip('<span class="dotc"></span><span class="t">Customer-facing regression</span><span class="plusn">+5</span>',"",c="#fa8c16")+chip(ico("flag","ico sm")+'<span class="t">Sprint 12 &ndash; Platform hardening and tech-debt</span>')+'</div>'
    s+=col("Many / long values","labels merge into one chip + count; names ellipsize (max 96/140px); assignees max 3 + N", chrome(details_header(False)+many+DESC+SUBS,theme,520,300).replace('class="drawer "','class="drawer after"'))
    ro = bar(0,state={k:"dis" for k in ["prio","assign","labels","phase","due","time","est","bill"]})
    s+=col("Read-only / guest","chips are static (no hover fill, default cursor); header toggle still works", chrome(details_header(False)+ro+DESC+SUBS,theme,680,300).replace('class="drawer "','class="drawer after"'))
    return s
for theme in ("light","dark"):
    write(f"edge-{theme}.html", page(theme, edge(theme)))
