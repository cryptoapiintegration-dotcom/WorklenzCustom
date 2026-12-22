import json,sys
rows=json.load(open(sys.argv[1]))
tol=float(sys.argv[2]) if len(sys.argv)>2 else 0.5
bad=[]
for r in rows:
    skipx = r['name']=='details-toggle-chevron'
    vals=[r.get('boxDy',0), r.get('inkDy',0)]+([] if skipx else [r.get('boxDx',0), r.get('inkDx',0)])
    if r.get('inkMissing') or max(abs(v) for v in vals)>tol: bad.append(r)
print(len(rows),'rows;',len(bad),'beyond',tol)
for r in bad: print(r['theme'],r['vw'],r['name'],r['hostW'],'box',r.get('boxDx'),r.get('boxDy'),'ink',r.get('inkDx'),r.get('inkDy'),'cen',r.get('cenDx'),r.get('cenDy'))
print('max |ink| icon-only chips (w<=24.5):', max(max(abs(r['inkDx']),abs(r['inkDy'])) for r in rows if r['hostW']<=24.5 and not r.get('inkMissing')))
