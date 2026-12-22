import json,sys,collections
rows=json.load(open(sys.argv[1]))
g=collections.OrderedDict()
for r in rows:
    k=(r['surface'] if 'surface' in r else '',r['name'].split(' #')[0])
    g.setdefault(k,[]).append(r)
print('surface | probe | n | worst|box dx|,|box dy| | worst|ink dx|,|ink dy| | missingInk')
for (s,n),rs in g.items():
    ok=[r for r in rs if not r.get('inkMissing')]
    mx=lambda f,xs: max([abs(x.get(f,0)) for x in xs] or [0])
    print(f"{s:22} {n:22} n={len(rs):3} box {mx('boxDx',rs):6.2f} {mx('boxDy',rs):5.2f} | ink {mx('inkDx',ok):6.2f} {mx('inkDy',ok):5.2f} | miss {len(rs)-len(ok)} | hostW {sorted(set(round(r['hostW']) for r in rs))[:4]}")
