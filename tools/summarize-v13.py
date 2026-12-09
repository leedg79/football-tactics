import json,glob,os,statistics
from pathlib import Path
root=Path(__file__).parent
out={}
for mode in ['mixed','short']:
 files=sorted((root/'v13-results').glob(f'{mode}-*.json'))
 matches=[json.loads(f.read_text()) for f in files]; t=[x for m in matches for x in m['teams']]; n=len(t)
 if not n:continue
 def total(k):return sum(x[k] for x in t)
 def mean(k):return total(k)/n
 def row(n1,ok):return {'attempt':n1/n,'success':ok/n,'rate':100*ok/n1 if n1 else None}
 def event(k):return row(sum(x[k]['n'] for x in t),sum(x[k]['ok'] for x in t))
 passes={k:row(sum(x['counts'][k]['n'] for x in t),sum(x['counts'][k]['ok'] for x in t)) for k in t[0]['counts']}
 out[mode]=dict(matches=len(matches),team_samples=n,seeds=sorted(m['seed'] for m in matches),goals=mean('goals'),shots=mean('shots'),xg=mean('xg'),xg_per_shot=total('xg')/total('shots'),xa=mean('xa'),assisted_shots=mean('assistedShots'),xa_per_assisted_shot=total('xa')/total('assistedShots') if total('assistedShots') else None,passes=passes,missing=total('missing'),dribble=event('drib'),tackle=event('tackle'),fouls=sum(x['tackle']['foul'] for x in t)/n,interceptions=mean('intercepts'),duel=event('duel'),aerial_won=mean('aerial'),defender_tackles=mean('defenders'),stamina=mean('stamina'),ticks=[min(m['ticks'] for m in matches),max(m['ticks'] for m in matches)])
 assert all(x['counts']['all']['n']==sum(x['counts'][k]['n'] for k in ['forward','lateral','back']) for x in t)
 assert all(x['counts']['all']['n']==sum(x['counts'][k]['n'] for k in ['short','medium','long']) for x in t)
 assert all(x['counts']['all']['n']==x['counts']['cross']['n']+x['counts']['nonCross']['n'] for x in t)
print(json.dumps(out,ensure_ascii=False,indent=2))
(root/'v13-summary.json').write_text(json.dumps(out,ensure_ascii=False,indent=2))
