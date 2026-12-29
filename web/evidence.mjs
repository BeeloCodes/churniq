import {parseCSV, score} from "./engine.mjs";

// Evaluate a fixed model on a fully observed, historical cohort. Revenue,
// identifiers, dates and outcomes never enter the scoring function.
export function inspectHistory(model,text,today=new Date()) {
  const rows=parseCSV(text,true);
  const latest=today.getTime()-30*86400000;
  const cases=rows.map(({snapshot_date,churn_30d,...fields})=>{
    if(Date.parse(snapshot_date+"T00:00:00Z")>latest)
      throw Error("Each snapshot needs at least 30 days of follow-up. Remove more recent dates.");
    return {p:score(model,fields).p,y:churn_30d};
  });
  const dates=rows.map(r=>r.snapshot_date).sort();
  return {first:dates[0],last:dates.at(-1),...measure(cases)};
}

export function measure(cases) {
  const data=[...cases].sort((a,b)=>b.p-a.p);
  const n=data.length, positives=data.reduce((s,r)=>s+r.y,0);
  if(!positives||positives===n)throw Error("Include both cancellations and retained accounts to compare risks.");
  const rate=positives/n, top=Math.ceil(n/10);
  const baseline=rate*(1-rate);
  const predicted=data.reduce((s,r)=>s+r.p,0)/n;
  const brier=data.reduce((s,r)=>s+(r.y-r.p)**2,0)/n;
  // Count correctly ordered pairs with half credit for ties. At the
  // shortlist boundary use the expected number of positives under random ties.
  let wins=0, hits=0, above=0;
  for(let i=0;i<n;){
    let j=i, group=0;
    while(j<n && data[j].p===data[i].p) group+=data[j++].y;
    wins+=above*(j-i-group)+group*(j-i-group)/2;
    hits+=group*Math.min(1,Math.max(0,top-i)/(j-i));
    above+=group;
    i=j;
  }
  const bands=[[0,.3,"Low"],[.3,.6,"Medium"],[.6,1.01,"High"]].map(([lo,hi,name])=>{
    const group=data.filter(r=>r.p>=lo&&r.p<hi);
    const size=group.length;
    const mean=k=>size?group.reduce((s,r)=>s+r[k],0)/size:null;
    return {name,size,predicted:mean("p"),observed:mean("y")};
  });
  return {n,positives,predicted,rate,baseline,brier,top,lift:hits/top/rate,
          auc:wins/(positives*(n-positives)),bands};
}

