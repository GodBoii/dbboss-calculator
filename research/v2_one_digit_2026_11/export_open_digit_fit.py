import json
import sys
from datetime import date, timedelta
from pathlib import Path
import numpy as np
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.preprocessing import StandardScaler
from timing_one_digit import prepare, feature_rows
from one_digit_study import date_number, read_inputs, standardize, values
root=Path.cwd()
w=Path(sys.argv[1])
research=root/'research/v2_one_digit_2026_11'
events,history,_=read_inputs(root/'backtest_reports/2026-11-29/weekday-panel-source.csv.gz', research/'long-history-v2-marginals.jsonl.gz')
times=json.loads((research/'timing-study-market-minutes.json').read_text())
charts,keys,labels=prepare(history)
event=[row for row in events if row[2]=='open']
base=np.array([row[4] for row in event])
actual=np.stack([values(row[3]) for row in event])
with np.load(w/'timing-open-scores.npz') as arc:
    names=arc.files
    learners=np.stack([arc[k] for k in names],axis=1)
with np.load(w/'edge-open-scores.npz') as arc:
    edge=standardize(arc['relations']).reshape(len(base),9,10)
picks=(.75*standardize(base)[:,None,:]+.25*np.concatenate([learners,edge],axis=1)).argmax(axis=2)
delta=actual[np.arange(len(base))[:,None],picks]-actual[np.arange(len(base)),base.argmax(axis=1)][:,None]
seed={}
expected={}
for i,(iso,market,*_) in enumerate(event):
    if iso < '2026-08-01': continue
    seed.setdefault(iso,{})[market]=[*[int(v) for v in delta[i]]]
    if iso < '2026-10-01': continue
    window=(date.fromisoformat(iso)-timedelta(days=60)).isoformat()
    prior=[j for j,r in enumerate(event) if window<=r[0]<iso]
    own=[j for j in prior if event[j][1]==market]
    a=.5*delta[prior].sum(axis=0)/(len(prior)+40)+.5*delta[own].sum(axis=0)/(len(own)+30)
    weights=np.exp(32*(a-a.max())); weights/=weights.sum()
    scores=.75*standardize(base[i])+.25*(weights @ np.concatenate([learners[i],edge[i]]))
    expected[f'{market}|{iso}']=int(scores.argmax() if a.max()>0 else base[i].argmax())
cutoff=date_number('2026-10-01')
fit=np.array([key[0]<cutoff for key in keys])
models=[]
for gap in (15,45,75):
    x=feature_rows(charts,keys,times,gap,'open')[fit]
    y=labels[fit,0].ravel()
    x=x.reshape(-1,x.shape[-1])
    scale=StandardScaler().fit(x)
    lr=LogisticRegression(C=.02,max_iter=220).fit(scale.transform(x),y)
    logit=lr.coef_[0]/scale.scale_
    intercept=lr.intercept_[0]-logit@scale.mean_
    h=HistGradientBoostingClassifier(max_iter=55,learning_rate=.06,max_leaf_nodes=7,min_samples_leaf=300,l2_regularization=15,random_state=612).fit(x,y)
    trees=[[[float(n['value']),int(n['feature_idx']),float(n['num_threshold']),int(n['left']),int(n['right']),int(n['is_leaf'])] for n in tree[0].nodes] for tree in h._predictors]
    models.append({'gap':gap,'logit':logit.tolist(),'intercept':float(intercept),'initial':float(h._baseline_prediction[0,0]),'trees':trees})
out={'starts':'2026-10-01','through':'2026-11-26','markets':sorted(charts),'models':models,'history':seed}
(root/'src/lib/one-digit-open-fit.json').write_text(json.dumps(out,separators=(',',':'))+'\n')
(w/'one-digit-open-expected.json').write_text(json.dumps(expected))
