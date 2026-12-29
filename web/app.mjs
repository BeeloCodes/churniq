import {columns, fields, score, parseCSV, summary, shifts} from "./engine.mjs";
import {icons} from "./assets/icons.mjs";
import {currencies, formatMoney} from "./config.mjs";
import {publicPage,pageLinks,resources,pilotPanel,evaluationPanel,evaluate,compareReports} from "./pilot.mjs";

let service, gym=false, currentCurrency="USD", signal="All", evaluation=null, exampleEval=false;
let reportPreview=[], initialData;

const $ = s => document.querySelector(s);
const main = $("#main"), modal = $("#modal");
const icon = (name,size=18) => `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${icons[name]}</svg>`;
const num = n => n.toLocaleString("en-US");
const money = n => formatMoney(n,currentCurrency);
const pct = n => (n*100).toFixed(1)+"%";
const date = s=>new Date(s+"T12:00:00Z").toLocaleDateString("en-US",{month:"short",day:"numeric",timeZone:"UTC"});
const safe = s=>String(s).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");
const riskTypes=["High","Medium","Low"];
const routes = {
  overview:["layout-dashboard","Overview","Churn overview"],
  customers:["users","Customers","Customers"],
  predict:["scan-line","Predict churn","Predict churn"],
  report:["chart-no-axes-combined","Model","Model report"],
  workspace:["layers","Workspace","Workspace"]
};
const suggestions = {
  tenure_months:["New account","Ask how their first weeks went and offer a short introduction."],
  inactive_days:["Inactivity","Ask if anything is keeping them away. Offer a simple way to return this week."],
  active_days_30d:["Low usage","Ask about their goal and suggest one activity to try this week."],
  tickets_30d:["Support volume","Review recent tickets for recurring issues and assign one contact to follow up."],
  failed_payments_30d:["Payment issues","Check billing status first. If still unresolved, share the official billing portal."],
  annual_plan:["Monthly plan","Ask about longer-term needs before suggesting an annual plan."],
  null:["No elevated factor","Continue regular check-ins and monitor engagement."]
};
let model, demo, rows, totals, custom=false, route, weeks=16, metric="rate";
let filter="All", order="priority", query="", page=1, scenario, toastTimer;
const perPage=12;
const defaultCase = {customer_id:"Scenario",monthly_revenue:149,tenure_months:5,inactive_days:11,
                     active_days_30d:4,tickets_30d:2,failed_payments_30d:0,annual_plan:0};
function notify(msg) {
  $("#toast").textContent=msg;
  clearTimeout(toastTimer);
  toastTimer=setTimeout(()=>$("#toast").textContent="",3200);
}
function select(id,label,options,value){
  return `<div class="select"> <select id="${id}" aria-label="${label}">${options.map(([k,title])=>
    `<option value="${k}" ${k==value?"selected":""}>${title}</option>`).join("")}</select>${icon("chevron-down",15)}</div>`;
}
function button(action,label,symbol,cls=""){
  return `<button type="button" data-act="${action}" class="btn ${cls}">${symbol?icon(symbol,17):""}${label}</button>`;
}
const empty = `<div class="empty">${icon("search",26)}<h3>No matching accounts</h3>${button("clear","Clear filters")}</div>`;
function openDialog(title,body){
  modal.innerHTML=`<div class="flex"><h2 id="modal-title">${title}</h2><button aria-label="Close" class="close" data-act="close">${icon("x",21)}</button></div>${body}`;
  if(!modal.open) modal.showModal();
  modal.scrollTop=0;
}
function loadData(data, imported=false, currency="USD", isGym=false){
  const next=data.map((r,i)=>({...score(model,r),i}));
  rows=next;
  totals=summary(rows);
  custom=imported; gym=isGym; currentCurrency=currency;
  clearFilters();
  scenario=null;
}
function clearFilters(){signal="All";filter="All";order="priority";query="";page=1}
function navigate(path){
  if (modal.open) modal.close();
  if (location.hash==="#"+path) render();
  else location.hash=path;
  window.scrollTo(0,0);
}
function sidebar(){
  const waves=Array.from({length:20},(_,i)=>`<path d="M-5 ${32+i*3} Q48 ${110-i*3} 116 ${42+i*2} T235 ${-5+i*5}"/>`).join("");
  $("#rail").innerHTML=`<a class="brand" href="#overview"><img src="./assets/mark.svg" width="37" height="37" alt="">Churn<span>IQ</span></a>
    <div class="navlabel">Workspace</div><nav>${Object.entries(routes).map(([key,[symbol,label]])=>
      `<a href="#${key}" ${key===route?'aria-current="page"':""}>${icon(symbol,20)}<span>${label}</span></a>`).join("")}</nav>
    <section class="pro"><svg class="waves" viewBox="0 0 210 92" aria-hidden="true">${waves}</svg>
      <strong>${icon("zap",17)} ChurnIQ Pro</strong><p>Compare monthly reports in one place.</p>${button(service.pro?"goto-workspace":"buy",service.pro?"My subscription":"Buy Pro","")}</section>
    <button class="workspace" data-act="dataset"><span class="stack">${icon("database",19)}</span><span>${gym?"Gym demo":custom?"Imported CSV":"Demo dataset"}<small>${num(rows.length)} customers</small></span>${icon("chevron-down",16)}</button>`;
}
function render(){
  const hash=location.hash.slice(1)||((service.hosted&&!service.email)?"start":"overview");
  const info=Object.hasOwn(pageLinks,hash);
  route=Object.hasOwn(routes,hash)||info?hash:"overview";
  if(modal.open) modal.close();
  modal.replaceChildren();
  sidebar();
  const title=info?pageLinks[route]:route==="overview"?(gym?"Gym membership overview":"Subscription overview"):routes[route][2];
  document.title=title+" · ChurnIQ";
  const subtitle = {workspace:"Check historical outcomes, manage your plan and compare reports",overview:"See who may cancel in the next 30 days and who to contact first.",customers:"Open a customer to see activity, risk and a suggested next step.",
    predict:"Explore how account activity changes a 30-day estimate",report:"Technical results on simulated customers the model had never seen."};
  main.innerHTML=`<div class="mobile"><a href="#overview" class="brand"><img src="./assets/mark.svg" width="29" height="29" alt="">Churn<span>IQ</span></a>${button(service.pro?"goto-workspace":"buy",service.pro?"Pro account":"Buy Pro","zap")}</div>
    ${info?"":`<header class="flex"><div><h1>${title}</h1><p>${subtitle[route]}</p></div>
    <div class="actions">${route==="overview"||route==="customers"?
    button("export","Export","download")+button("import","Import CSV","upload","primary"):
    route==="workspace"?button("buy","Plan details","zap"):route==="report"?button("json","Model metrics","file-down"):button("reset","Reset example","rotate-ccw")}</div></header>`}
    <div id="content"></div>
    <div class="policylinks">${Object.entries(pageLinks).map(([slug,label])=>`<a href="#${slug}">${label}</a>`).join("")}</div>
    <footer>${icon("info",15)}<span>This model learned from simulated data. Check it against past cancellations before relying on its estimates.</span></footer>`;
  if(info)$("#content").innerHTML=publicPage(route,service,safe);
  else ({overview,customers,predict:predictPage,report,workspace})[route]();
  if((custom||gym)&&["overview","predict","customers"].includes(route)){
    $("#content").insertAdjacentHTML("afterbegin",`<div class="notice">${icon("info",16)} ${gym?"Fictional gym · ":""}Risk estimates come from a model trained on simulated data. Check records before outreach.</div>`);
  }
}
const cards = {
  count:["Total customers","users","blue",num],
  rate:["Predicted churn","activity","teal",pct],
  high:["High risk","triangle-alert","red",num],
  loss:["MRR at risk","wallet","purple",money]
};
function path(points){
  return points.reduce((d,[x,y],i)=>{
    if (!i) return `M${x} ${y}`;
    const [px,py]=points[i-1], mid=(x+px)/2;
    return d+` C${mid} ${py} ${mid} ${y} ${x} ${y}`;
  },"");
}
function spark(k) {
  const v=demo.history.map(x=>x[k]),lo=Math.min(...v),diff=Math.max(...v)-lo||1;
  const d=path(v.map((y,i)=>[i*6,30-26*(y-lo)/diff]));
  return `<svg class="spark" viewBox="0 0 90 36" aria-hidden="true"><defs><linearGradient id="spark${k}" x2="0" y2="1"><stop stop-color="currentColor" stop-opacity=".2"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs>
    <path fill="url(#spark${k})" d="${d} V36 H0Z"/><path d="${d}" stroke="currentColor" fill="none" stroke-width="1.8"/></svg>`;
}
function kpi(k){
  const [defaultLabel,symbol,color,fmt]=cards[k];
  const label={count:gym?"Members":"Customers",rate:"Likely to cancel",high:"High risk",loss:"Income at risk"}[k]||defaultLabel;
  const change=totals[k]-demo.history.at(-2)[k];
  const better=k==="count"?change>0:change<0;
  const delta=k==="rate"?Math.abs(change*100).toFixed(1)+" pp":fmt(Math.abs(change));
  const caption={count:"On the current list",rate:"About "+num(Math.round(totals.rate*totals.count))+" of "+num(totals.count),high:"At least 60% chance",loss:"Estimated monthly loss"};
  return `<div class="panel kpi ${color} ${custom?"imported":""}"><div class="label"><span class="tile">${icon(symbol,18)}</span>${label}</div>
    <div class="value">${fmt(totals[k])}</div>${custom?"":spark(k)}
    <div class="sub">${custom?caption[k]:`<b class="${better?"good":"bad"}">${icon(change>0?"trending-up":"trending-down",14)} ${delta}</b> vs last week`}</div></div>`;
}
function overview(){
  const priority=sorted(rows,"priority").slice(0,5);
  const guide=`<details class="guide"><summary>${icon("circle-question-mark",17)} What do these numbers mean?</summary>
    <p>We estimate that about ${num(Math.round(totals.rate*totals.count))} of the ${num(totals.count)} subscribers may cancel in 30 days. The ${totals.high} high-risk accounts each score 60% or more. Some people with lower scores may also leave.</p>
    <p>We multiply each monthly fee by the chance of cancellation and add the results. For example, a ${money(1000)} fee at 20% risk adds ${money(200)}. The total is an estimate, not money already lost.</p>
    <p>The colored ring groups people by risk. Choose a group to see the names. On the customer list, open a row to see reasons and a suggested follow-up.</p></details>`;
  const callout=pilotPanel({gym,custom,failed:rows.filter(r=>r.failed_payments_30d>0).length,
    inactive:rows.filter(r=>r.inactive_days>=14).length});
  $("#content").innerHTML=`<div class="context"><button class="tag" data-act="dataset">${icon("database",14)}${gym?"Gym demo · EGP":custom?"Imported CSV · "+currentCurrency:"Synthetic demo"}${icon("chevron-down",14)}</button><span>${gym?"240 members · Simulated":custom?"Local session":date(demo.history.at(-1).date)+", 2026"}</span></div>
    ${callout}<section class="cards">${Object.keys(cards).map(kpi).join("")}</section>${guide}
    <div class="charts"><section class="panel chart" id="history"></section>
      <section class="panel breakdown"><h2>Customers by risk</h2>${donut()}</section></div>
    <section class="panel list"><div class="flex panelhead"><div><h2>Who to review first</h2><p>Highest estimated monthly loss first. Select a customer for details.</p></div>
      ${button("all","View all","users","subtle")}</div>${table(priority)}</section>`;
  if(custom) distribution(); else trend();
}
function donut(){
  let offset=0;
  const data=riskTypes.map((k,i)=>{
    const n=rows.filter(r=>r.risk===k).length;
    return {k,n,share:n/rows.length,txt:["≥ 60%","30–59%","< 30%"][i]};
  });
  const arcs=[...data].reverse().map(({k,share})=>{
    const start=offset;offset+=share*100;
    const gap=share===1?0:Math.min(.85,share*30);
    return share?`<circle class="${k}" cx="60" cy="60" r="49" pathLength="100" stroke-dasharray="${share*100-gap} 100" stroke-dashoffset="${-start-gap/2}"/>`:"";
  }).join("");
  return `<div class="ringbody"><div class="ring"><svg viewBox="0 0 120 120" aria-label="Customer risk bands" role="img">${arcs}</svg><div><b>${num(rows.length)}</b><small>Customers</small></div></div>
    <div class="legend">${data.map(({k,n,share,txt})=>`<button data-band="${k}" title="View ${txt}"><span class="dot ${k}"></span><span>${k} risk</span><b>${num(n)}</b><span>${pct(share)}</span></button>`).join("")}</div></div>`;
}
function trend(){
  const series=demo.history.slice(-weeks), vals=series.map(d=>d[metric]);
  const fmt=cards[metric][3], tick=metric==="rate"?.05:metric==="loss"?5000:40;
  const min=Math.max(0,Math.floor(Math.min(...vals)/tick)*tick);
  const step=Math.max(tick,Math.ceil((Math.max(...vals)-min)/4/tick)*tick);
  const points=vals.map((v,i)=>[i*600/(weeks-1),160-(v-min)*40/step]);
  const d=path(points);
  const ticks=Array.from({length:5},(_,i)=>min+step*(4-i));
  $("#history").innerHTML=`<div class="flex"><h2>${cards[metric][0]} trend</h2>${select("weeks","Time period",[4,8,12,16].map(n=>[n,n+" weeks"]),weeks)}</div>
    <div class="caption"><i></i>Weekly forecast</div>
    <div class="plot"><div class="axis">${ticks.map(t=>`<div>${metric==="rate"?Math.round(t*100)+"%":metric==="loss"?"$"+Math.round(t/1000)+"k":t}</div>`).join("")}</div>
    <div class="lines">${ticks.map(()=>"<i></i>").join("")}</div>
    <svg class="area" viewBox="0 0 600 160" preserveAspectRatio="none" role="img" aria-label="${series.map(r=>date(r.date)+" "+fmt(r[metric])).join(", ")}">
    <defs><linearGradient id="area" x2="0" y2="1"><stop stop-color="#10b68a" stop-opacity=".27"/><stop offset="1" stop-color="#10b68a" stop-opacity=".01"/></linearGradient></defs>
    <path d="${d} V160 H0Z" fill="url(#area)"/><path d="${d}" fill="none" stroke="#099673" stroke-width="2.8" vector-effect="non-scaling-stroke"/></svg>
    <div class="dates">${series.map((r,i)=>`<span style="left:${100*i/(weeks-1)}%">${(i%Math.ceil(weeks/6)===0&&i<weeks-2)||i===weeks-1?date(r.date):""}</span>`).join("")}</div>
    <div class="track">${series.map((r,i)=>`<button class="point" aria-label="${date(r.date)} ${fmt(r[metric])}" style="left:${points[i][0]/6}%;--py:${points[i][1]/1.6}%;width:${100/(weeks-1)}%"><span class="${i>=weeks/2?"end":""}">${date(r.date)} · ${fmt(r[metric])}</span></button>`).join("")}</div></div>`;
  $("#weeks").onchange=e=>{weeks=+e.target.value;trend()};
}
function distribution(){
  const bins=Array(10).fill(0);
  rows.forEach(r=>bins[Math.min(9,Math.floor(r.p*10))]++);
  $("#history").innerHTML=`<h2>Cancellation risk</h2><p>Each bar shows how many people fall in that risk range.</p>
    <div class="histogram">${bins.map((v,i)=>`<div style="height:${v*100/Math.max(...bins)}%"><b>${v}</b><span>${i*10}%</span></div>`).join("")}</div>`;
}

function sorted(data,key){
  return [...data].sort((a,b)=>key==="priority"?b.loss-a.loss:key==="risk"?b.p-a.p:
    key==="mrr"?b.monthly_revenue-a.monthly_revenue:a.customer_id.localeCompare(b.customer_id));
}
function current(){
  const q=query.trim().toLowerCase();
  return sorted(rows.filter(r=>(signal==="All"||(signal==="failed"?r.failed_payments_30d>0:r.inactive_days>=14))&&(filter==="All"||filter===r.risk)&&r.customer_id.toLowerCase().includes(q)),order);
}
function table(data){
  if(!data.length) return empty;
  return `<div class="tablewrap"><table><thead><tr><th>Customer</th><th>Churn risk</th><th>Monthly revenue</th><th>Expected loss</th><th>Activity in 30 days</th><th aria-label="Details"></th></tr></thead>
  <tbody>${data.map(r=>{
    const monogram=gym?r.customer_id.slice(-2):r.customer_id.split(/\s+/).filter(Boolean).slice(0,2).map(s=>s[0]).join("").toUpperCase();
    return `<tr data-row="${r.i}"><td><button data-row="${r.i}" class="person"><span aria-hidden="true" class="initial c${r.i%5}">${monogram}</span>${safe(r.customer_id)}</button></td>
      <td><span class="pill ${r.risk}"><i class="dot ${r.risk}"></i>${pct(r.p)}<span>${r.risk}</span></span></td>
      <td>${money(r.monthly_revenue)}</td><td>${money(r.loss)}</td><td>${r.failed_payments_30d} failed · ${r.active_days_30d} active days</td><td>${icon("chevron-right",17)}</td></tr>`;
  }).join("")}</tbody></table></div>`;
}
function customers(){
  $("#content").innerHTML=`<div class="context"><button class="tag" data-act="dataset">${icon("database",14)}${gym?"Gym demo · EGP":custom?"Imported CSV · "+currentCurrency:"Synthetic demo"}${icon("chevron-down",14)}</button>${num(rows.length)} customers</div>
    ${signal!=="All"?`<div class="notice">${signal==="failed"?"At least one payment failed in the last 30 days. Check if it was resolved before calling.":"No recorded activity for 14 days or more. Ask if the customer needs help returning."}${button("clear","Clear filter")}</div>`:""}
    <section class="panel list"><div class="toolbar">
      <label class="search">${icon("search",18)}<input id="query" value="${safe(query)}" placeholder="Search customers" aria-label="Search customers" type="search"></label>
      ${select("signal","Activity filter",[["All","All activity"],["failed","Failed payment"],["inactive","Inactive 14+ days"]],signal)}
      ${select("filter","Risk band",[["All","All risk levels"],...riskTypes.map(k=>[k,k+" risk"])],filter)}
      ${select("order","Sort by",[["priority","Highest expected loss"],["risk","Highest risk"],["mrr","Highest monthly fee"],["name","Customer A–Z"]],order)}
    </div><div id="results"></div></section>`;
  $("#query").oninput=e=>{query=e.target.value;page=1;results()};
  $("#signal").onchange=e=>{signal=e.target.value;page=1;results()};
  $("#filter").onchange=e=>{filter=e.target.value;page=1;results()};
  $("#order").onchange=e=>{order=e.target.value;page=1;results()};
  results();
}
function results(){
  const data=current(), start=perPage*(page-1), end=Math.min(start+perPage,data.length);
  $("#results").innerHTML=table(data.slice(start,end))+(data.length?`<div class="flex pager"><span>${num(start+1)}–${num(end)} of ${num(data.length)}</span><div class="actions"><button class="btn" data-act="prev" ${page===1?"disabled":""}>Previous</button><button class="btn" data-act="next" ${end>=data.length?"disabled":""}>Next</button></div></div>`:"");
}
function explanation(r){
  const effects=Object.entries(r.effects).sort((a,b)=>b[1]-a[1]);
  const max=Math.max(...effects.map(([,v])=>Math.abs(v)),.01);
  return `<div class="estimate ${r.risk}"><span>30-day churn risk<b>${pct(r.p)}</b></span><span>Expected loss<b>${money(r.loss)}</b></span></div>
    <h3>Why this score?</h3><p>${r.driver?"The strongest risk signal is "+suggestions[r.driver][0].toLowerCase()+".":"No single factor raises the risk above the model’s starting point."} Similar scores should be checked against real outcomes.</p>
    <details><summary>Technical breakdown</summary><p>Each bar shows a change in log-odds from the training average. Red raises risk. Green lowers it.</p>
    <div class="effects">${effects.map(([k,v])=>`<div class="effect"><span>${fields[k][0]}</span><div><i class="${v>0?"High":"Low"}" style="width:${Math.abs(v)/max*50}%;${v>0?"left":"right"}:50%"></i></div><b>${v>0?"+":""}${v.toFixed(2)}</b></div>`).join("")}</div>
    </details><article class="note"><strong>Suggested follow-up</strong><p>${suggestions[r.driver][1]}</p></article>`;
}
function detail(i){
  const r=rows[i];
  openDialog(safe(r.customer_id),`<p>${r.annual_plan?"Annual":"Monthly"} plan · ${money(r.monthly_revenue)} / month · ${r.tenure_months} ${r.tenure_months===1?"month":"months"}</p>
    <p>${r.inactive_days} days since last activity · ${r.failed_payments_30d} failed payment${r.failed_payments_30d===1?"":"s"} · ${r.tickets_30d} support request${r.tickets_30d===1?"":"s"} in 30 days</p>
    ${explanation(r)}<div class="dialogactions">${button("simulate:"+i,"Test a scenario","flask-conical","primary")}</div>`);
}
function predictPage(){
  scenario??={...defaultCase};
  $("#content").innerHTML=`<div class="scenario"><section class="panel pad">
    <h2>${safe(scenario.customer_id)}</h2><p>Use the last 30 days of activity.</p>
    <form id="inputs">${Object.entries(fields).map(([k,[label,max]])=>`<label>${k==="monthly_revenue"?"Monthly revenue ("+currentCurrency+")":label}${k==="annual_plan"?
      select(k,label,[[0,"No · Monthly"],[1,"Yes · Annual"]],scenario[k]):
      `<input name="${k}" type="number" min="0" max="${max}" step="${k==="monthly_revenue"?"any":1}" value="${scenario[k]}" required>`}</label>`).join("")}
    <div id="formerror" class="error" role="alert"></div><button class="btn primary">${icon("scan-line")} Predict churn</button></form>
    </section><section class="panel pad" id="outcome" aria-live="polite"></section></div>`;
  function calculate(){
    const row={customer_id:scenario.customer_id};
    for(const k of Object.keys(fields)) row[k]=k==="annual_plan"?+$("#annual_plan").value:$("#inputs").elements[k].valueAsNumber;
    try{
      const r=score(model,row), diff=(r.p-score(model,scenario).p)*100;
      $("#formerror").textContent="";
      $("#outcome").innerHTML=`<h2>Prediction</h2><p>${diff===0?"Starting estimate":(diff>0?"+":"")+diff.toFixed(1)+" percentage points from the starting estimate"}</p>${explanation(r)}<p class="fine">Scenarios show model sensitivity. Changing a field does not establish cause and effect.</p>`;
    } catch(e){
      $("#formerror").textContent=e.message;
      $("#outcome").innerHTML="<h2>Prediction</h2><p>Check the highlighted input rules and try again.</p>";
    }
  }
  $("#inputs").oninput=()=>{$("#outcome").innerHTML="<h2>Prediction</h2><p>Run the prediction to update your estimate.</p>";$("#formerror").textContent=""};
  $("#inputs").onsubmit=e=>{e.preventDefault();calculate();if(innerWidth<760)$("#outcome").scrollIntoView({block:"nearest"})};
  calculate();
}
function report(){
  const m=model.metrics, names=["Train","Select","Calibrate","Test"];
  const metrics=[["ROC-AUC",m.roc_auc.toFixed(3),"Ranking quality"],["Average precision",m.average_precision.toFixed(3),"Base rate "+pct(m.prevalence)],
      ["Brier score",m.brier.toFixed(3),"Constant baseline "+model.baseline_brier.toFixed(3)],["Top 10% lift",m.top_decile_lift.toFixed(2)+"×","Relative to the test population"]];
  $("#content").innerHTML=`<div class="context"><span class="tag">${icon("layers",15)}${model.name}</span>${num(model.splits.at(-1).n)} test accounts</div>
    <div class="cards">${metrics.map(([k,v,c])=>`<section class="panel kpi"><div class="label">${k}</div><div class="value">${v}</div><p>${c}</p></section>`).join("")}</div>
    <div class="scenario"><section class="panel pad"><h2>Evaluation design</h2>
      <p>One snapshot per account, split in time order. Each label records cancellation within the next 30 days. Earlier labels must mature before the next split.</p>
      <div class="steps">${model.splits.map((s,i)=>`<div><b>${names[i]}</b><span>${s.start} – ${s.end}</span>${num(s.n)}</div>`).join("")}</div>
      <h3>Validation log loss</h3><p>Lower is better. The winner was calibrated on a separate cohort before testing.</p>
      <div class="steps">${Object.entries(model.selection).map(([k,v])=>`<div><b>${k}</b><span>${k===model.name?"Selected":""}</span>${v.toFixed(3)}</div>`).join("")}</div>
      <p>Risk bands are display rules. High starts at 60% and medium at 30%. Expected loss is monthly recurring revenue multiplied by risk, before any intervention.</p></section>
    <section class="panel pad"><h2>Calibration</h2><p>Compare estimated risk to the actual cancellation rate in each synthetic test group.</p>
    <div class="steps calibration"><div><b>Predicted</b><b>Observed</b><b>Accounts</b></div>
    ${m.calibration.map(b=>`<div><span>${pct(b.predicted)}</span><span>${pct(b.observed)}</span>${num(b.n)}</div>`).join("")}</div></section></div>
    <section class="panel pad drift"><h2>Feature shift</h2><p>Current ${custom?"CSV":"demo"} averages compared with training means, in training standard deviations. This diagnostic does not measure prediction accuracy.</p>
    <div class="tablewrap"><table><thead><tr><th>Feature</th><th>Training</th><th>Current</th><th>Shift</th></tr></thead><tbody>
    ${shifts(model,rows).map(({k,mean,current,shift})=>`<tr><td>${fields[k][0]}</td><td>${mean.toFixed(2)}</td><td>${current.toFixed(2)}</td><td>${shift===null?"—":shift.toFixed(2)}</td></tr>`).join("")}</tbody></table></div></section>`;
}
function download(name,content,mime="text/csv;charset=utf-8"){
  const a=document.createElement("a");
  a.download=name;
  a.href=URL.createObjectURL(new Blob([content],{type:mime}));
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),2000);
}
function csv(data,withScores=true){
  const heading=withScores?[...columns,"churn_probability","risk_band","expected_loss_"+currentCurrency.toLowerCase(),"model_source","data_source","top_factor","suggested_follow_up"]:columns;
  const quote=v=>'"'+String(v).replaceAll('"','""')+'"';
  return [heading.join(","),...data.map(r=>{
    const values=columns.map(k=>r[k]);
    if(withScores)values.push(r.p.toFixed(6),r.risk,r.loss.toFixed(2),"synthetic",gym?"gym_demo":custom?"user_import":"demo",...suggestions[r.driver]);
    return values.map(quote).join(",");
  })].join("\r\n")+"\r\n";
}
function importDialog(){
  openDialog("Import customers",`<p>Choose a UTF-8 CSV with one row per customer. Use anonymous IDs. For a gym, activity means a check-in. Enter 0 for a monthly plan.</p>
    <label class="currency">File currency ${select("currency","Currency",currencies.map(k=>[k,k]),currentCurrency)}</label>
    <div class="upload"><span>${icon("file-spreadsheet",32)}</span><b>Choose a CSV or drop it here</b><p>Up to 5,000 rows · 2 MB</p><input id="file" aria-label="Choose CSV" type="file" accept=".csv,text/csv"></div>
    <div id="importerror" class="error" role="alert"></div>
    <div class="flex">${button("template","Download template","file-down")}<small>8 columns</small></div>
    <details><summary>Column requirements</summary><p>customer_id · Unique ID, up to 64 characters.</p>${Object.entries(fields).map(([k,[t,n]])=>`<p><code>${k}</code> · ${k==="monthly_revenue"?"Monthly revenue":t} (0–${n}).</p>`).join("")}<p>Use whole numbers except for revenue. Use 1 for annual contracts and 0 for monthly. With zero active days, enter 30 or more days since last active.</p></details>
    <article class="note">${icon("shield-check")} Files are scored in this browser tab. Reloading clears your data. Imported accounts use the synthetic model.</article>`);
  $("#file").onchange=async e=>{
    const file=e.target.files[0], error=$("#importerror");
    if(!file)return;
    try{
      if(file.size>2000000)throw Error("Choose a CSV smaller than 2 MB.");
      const data=parseCSV(await file.text());
      if(!modal.open||!error.isConnected)return;
      loadData(data,true,$("#currency").value);navigate("overview");notify(num(data.length)+" customers scored");
    }catch(err){error.textContent=err.message;e.target.value=""}
  };
}

function buy(){

  openDialog("ChurnIQ Pro",`<p>Build an outreach list for the number of customers your team can contact.</p>
    <div class="price">$19 <small>USD / month</small></div>
    <article class="note"><strong>Try the outreach planner</strong><label class="capacity">Contacts this month<input id="limit" type="number" min="1" max="${rows.length}" value="${Math.min(25,rows.length)}"></label>
    <p id="coverage" aria-live="polite"></p>${button("plan","Download shortlist","download")}</article>
    <p>Pro saves aggregate reports for month-to-month comparison. The local planner above is free.</p>
    ${planAction()}<p class="fine"><a href="#pricing" data-act="close">Compare plans</a> · <a href="#terms" data-act="close">Terms</a> · <a href="#refunds" data-act="close">Refunds</a></p>
    <p role="alert" class="error" id="billing-error"></p>`);
  const data=sorted(rows,"priority");
  function update(){
    const n=$("#limit").valueAsNumber, valid=Number.isInteger(n)&&n>0&&n<=rows.length;
    $('[data-act="plan"]').disabled=!valid;
    if(!valid){$("#coverage").textContent="Choose 1 to "+num(rows.length)+" contacts.";return}
    const loss=summary(data.slice(0,n)).loss;
    $("#coverage").textContent=`The top ${n} accounts represent ${money(loss)} in estimated monthly loss${totals.loss?" ("+pct(loss/totals.loss)+" of the total)":""}. Only some of that income may be recoverable.`;
  }
  $("#limit").oninput=update;
  update();
}
function action(a){
  if (["gym","inactive","failed","check","goto-workspace","signin","logout","checkout","manage","sync","save-report","erase","confirm-erase","history-example","history-csv","validation-json","gym-csv"].includes(a)){
    pilotAction(a).catch(showProblem);return;
  }
  if (a.startsWith("simulate:")){
    const row=rows[+a.split(":")[1]];
    scenario=Object.fromEntries(columns.map(k=>[k,row[k]]));
    navigate("predict");return;
  }
  switch(a){
    case "close": modal.close();break;
    case "dataset":openDialog("Dataset",`<p>${gym?"Using 240 fictional gym members in EGP. This dataset has no real accounts.":custom?"Using an imported CSV. Switching to the demo clears these rows.":"Using 1,040 simulated customer accounts and 16 weekly forecasts. The names are fictional."}</p>
      <div class="dialogactions">${custom?button("demo","SaaS demo","rotate-ccw"):button("sample","Download demo","download")}${gym?button("gym-csv","Gym CSV","download"):button("gym","Gym demo","users")}${button("import","Import CSV","upload","primary")}</div>`);break;
    case "demo":loadData(demo.rows);navigate("overview");break;
    case "all":clearFilters();navigate("customers");break;
    case "clear":clearFilters();customers();break;
    case "prev":page--;results();window.scrollTo(0,0);break;
    case "next":page++;results();window.scrollTo(0,0);break;
    case "buy":buy();break;
    case "plan":download("outreach.csv",csv(sorted(rows,"priority").slice(0,+$("#limit").value)));break;
    case "import":importDialog();break;
    case "template":download("customers.csv",csv((gym?rows:demo.rows).slice(0,12),false));break;
    case "sample":download("demo.csv",csv(demo.rows,false));break;
    case "export":{
      const n=route==="customers"?current().length:rows.length;
      openDialog("Export report",`<p>${num(n)} customers · ${gym?"Gym demo · EGP":custom?"Imported CSV · "+currentCurrency:"Synthetic demo"}</p>
        <p>The CSV includes all matching accounts, risk probabilities, estimated loss and follow-up ideas. Print saves the current view as a PDF through your browser.</p>
        <div class="dialogactions">${button("print","Print / PDF","file-text")}${n?button("csv","Download CSV","download","primary"):""}</div>`);break;
    }
    case "csv":download("churniq-scores.csv",csv(route==="customers"?current():sorted(rows,"priority")));modal.close();break;
    case "print":modal.close();window.print();break;
    case "json":download("metrics.json",JSON.stringify(model.metrics,null,2),"application/json");break;
    case "reset":scenario={...defaultCase};predictPage();break;
  }
}
async function init(){
  [model,demo,service,initialData]=await Promise.all(["model.json","demo.json","service.json","gym-example.csv"].map(resources));
  if(globalThis.churniqBundle||location.hash==="#gym") loadData(parseCSV(initialData),true,"EGP",true);
  else loadData(demo.rows);
  window.addEventListener("hashchange",()=>window.scrollTo(0,0));
  window.addEventListener("hashchange",render);
  document.addEventListener("click",e=>{
    const target=e.target.closest("[data-act],[data-row],[data-band]");
    if(!target)return;
    const {act,row,band}=target.dataset;
    if(act)action(act);
    if(row!=null)detail(+row);
    if(band){clearFilters();filter=band;order="risk";navigate("customers")}
  });
  render();
}
init().catch(e=>{
  console.error(e);
  main.textContent="Unable to load the model. Serve the web folder over HTTP or run the FastAPI app, then refresh.";
});

function planAction(){
  if(service.billing==="off")return `<p class="preview">${icon("lock-keyhole",16)} Preview only. Payments are off.</p>`;
  if(!service.email)return button("signin","Sign in to continue","lock-keyhole","primary wide");
  if(service.subscription && service.subscription!=="canceled"){
    return button("manage","Manage billing","credit-card","primary wide");
  }
  const test=service.billing==="sandbox";
  return `<p>${test?"Test checkout only. No real charge.":"$19 USD monthly, plus applicable taxes. Renews until cancelled. Use your account email at checkout."}</p>
    ${button("checkout",test?"Open test checkout":"Buy Pro · $19/month","credit-card","primary wide")}`;
}

function showProblem(e){
  const problem=modal.open?modal.querySelector(".error"):$("#workspace-error");
  if(problem)problem.textContent=e.message;
  else notify(e.message);
}
async function api(path,data){
  if(!service.hosted) throw Error("This demo is offline. No account data was sent.");
  const response=await fetch("/api/"+path,data===undefined?{cache:"no-store"}:{
    method:"POST",headers:{"X-ChurnIQ":"1","Content-Type":"application/json"},body:JSON.stringify(data)
  });
  const body=await response.json().catch(()=>({}));
  if(!response.ok)throw Error(typeof body.detail==="string"?body.detail:"Unable to complete the request.");
  return body;
}
function signIn(){
  openDialog("Sign in or create an account",`<p>We'll email a single-use code. By continuing, you agree to the <a href="#terms" data-act="close">terms</a> and have read the <a href="#privacy" data-act="close">privacy notice</a>.</p>
    <form id="signin"><label>Email address<input type="email" autocomplete="email" required maxlength="254" name="email"></label>
    <div id="codefield"></div><p class="error" role="alert"></p><button class="btn primary">Email my code</button></form>`);
  const form=$("#signin"), submit=form.querySelector("button");
  form.onsubmit=async e=>{
    e.preventDefault();
    form.querySelector(".error").textContent="";
    submit.disabled=true;
    try{
      const email=form.elements.email.value.trim();
      if(!form.elements.code){
        await api("auth/start",{email});
        if(!form.isConnected)return;
        form.elements.email.readOnly=true;
        $("#codefield").innerHTML=`<label>8-digit code<input name="code" inputmode="numeric" pattern="[0-9]{8}" maxlength="8" autocomplete="one-time-code" required></label>
          <small>Valid for 10 minutes. Check your spam folder.</small>${button("signin","Start over","","subtle")}`;
        form.elements.code.focus();submit.textContent="Verify and sign in";
      }else{
        await api("auth/verify",{email,code:form.elements.code.value});
        service=await resources("service.json");
        navigate("workspace");
      }
    }catch(err){showProblem(err)}
    finally{submit.disabled=false}
  };
}

function workspace(){
  const signed=Boolean(service.email), tester=!service.hosted;
  $("#content").innerHTML=`<div class="workspace-grid">
    <section class="panel pad validation"><h2>Would this model work for us?</h2>
    <p>Use a past snapshot of active subscribers. For each row, enter 1 if they cancelled in the next 30 days, otherwise 0. Only use completed follow-up windows.</p>
    <div class="dialogactions">${button("history-example","Run gym example","flask-conical","primary")}
    ${button("history-csv","History template","download")}</div>
    <div class="upload">${icon("file-spreadsheet",25)}<b> Check your historical CSV</b>
      <p>Eight account columns plus snapshot_date and churn_30d · 5,000 rows max</p>
      <input id="past" aria-label="Historical CSV" type="file" accept=".csv,text/csv"></div>
    <div class="error" role="alert" id="past-error"></div>
    <div id="metrics" aria-live="polite">${evaluationPanel(evaluation,exampleEval)}</div></section>
    <section class="panel pad account"><h2>${tester?"Pilot workspace":signed?"Account":"Create your workspace"}</h2>
      <p>${tester?"No account required. All changes stay in this tab until you reload.":signed?safe(service.email):"Use your email to sign in or create an account. No password required."}</p>
      ${signed?`<p><b>${service.pro?"Pro":"Free"}</b> · ${safe(service.subscription||"No subscription")}</p>`:""}
      <div class="dialogactions">${tester?button("gym","Open gym demo","users"):signed?button("sync","Refresh plan","rotate-ccw")+button("logout","Sign out"):button("signin","Sign in","lock-keyhole","primary")}</div>
      ${signed?planAction():""}
      <article class="note"><strong>First pilot</strong><p>Choose a few accounts with a failed payment or 14 inactive days. Confirm the facts before contacting anyone. Record renewals 30 days later.</p></article>
      <div class="dialogactions">${button("gym-csv","Gym sample CSV","file-down")}${button("import","Import current CSV","upload")}</div>
      <div id="workspace-error" class="error" role="alert"></div>
    </section></div>
    <section class="panel pad reports"><h2>Monthly summaries</h2>
    <p>${tester?"Preview with in-memory summaries. Reloading clears them.":service.pro?"Only totals and counts are saved, never individual customer rows.":"Pro keeps summary history in your account across sessions."} Changes compare the previous entry in the same currency.</p>
    ${tester||service.pro?`<div class="dialogactions">${button("save-report","Save current summary","layers","primary")}${button("erase","Clear history")}</div>`:
      `<div class="dialogactions">${button("buy","View Pro","zap")}${signed?button("erase","Clear saved history"):""}</div>`}
    <div id="summaries"></div></section>`;
  $("#past").onchange=async e=>{
    const file=e.target.files[0], err=$("#past-error");
    if(!file)return;
    evaluation=null;$("#metrics").innerHTML="";err.textContent="";
    try{
      if(file.size>2000000)throw Error("Choose a file smaller than 2 MB.");
      const data=await file.text();
      if(!err.isConnected)return;
      evaluation=evaluate(model,data);exampleEval=false;
      $("#metrics").innerHTML=evaluationPanel(evaluation,false);
    }catch(error){err.textContent=error.message}
    e.target.value="";
  };
  if(tester||service.pro){
    const div=$("#summaries");
    (tester?Promise.resolve(reportPreview):api("history"))
      .then(list=>{div.innerHTML=compareReports(list)})
      .catch(e=>{div.textContent=e.message});
  }
}
function saveReport(){
  if(!custom||(service.hosted&&gym)){
    notify("Import your own current CSV to save a report.");return;
  }
  const today=new Date().toISOString().slice(0,10);
  openDialog("Save monthly summary",`<p>${num(totals.count)} accounts · ${currentCurrency} · ${pct(totals.rate)} estimated mean risk</p>
    <p>${service.hosted?"Save date, currency, counts, revenue, mean risk and total exposure to your account.":"This preview stays in the tab."} Saving again replaces that date and currency.</p>
    <form id="saveform"><label>Snapshot date<input type="date" name="day" max="${today}" value="${today}" required></label>
    <p class="error" role="alert"></p><button class="btn primary">Save summary</button></form>`);
  $("#saveform").onsubmit=async e=>{
    e.preventDefault();
    const summaryRow={...totals,currency:currentCurrency,day:e.target.elements.day.value};
    try{
      if(service.hosted)await api("history",summaryRow);
      else{
        reportPreview=reportPreview.filter(x=>x.day!==summaryRow.day||x.currency!==summaryRow.currency);
        reportPreview.push(summaryRow);reportPreview.sort((a,b)=>b.day.localeCompare(a.day));
      }
      modal.close();workspace();notify("Summary saved");
    }catch(err){showProblem(err)}
  };
}
async function pilotAction(a){
  switch(a){
    case "gym":if(custom&&!gym&&!confirm("Replace your imported list with the sample gym?"))return;loadData(parseCSV(initialData),true,"EGP",true);navigate("overview");break;
    case "gym-csv":download("gym-members.csv",initialData);break;
    case "check":case "goto-workspace":navigate("workspace");break;
    case "failed":case "inactive":clearFilters();signal=a;order="mrr";navigate("customers");break;
    case "signin":signIn();break;
    case "sync":service=await resources("service.json");render();break;
    case "logout":await api("auth/logout",{});location.reload();break;
    case "checkout":case "manage":{
      const out=await api(a==="manage"?"portal":"checkout",{});
      location.assign(out.url);break;
    }
    case "save-report":saveReport();break;
    case "erase":openDialog("Clear all saved summaries?",`<p>This permanently removes your saved aggregate reports. The current CSV stays in this tab.</p>
      <p class="error"></p><div class="dialogactions">${button("close","Cancel")}${button("confirm-erase","Delete summaries")}</div>`);break;
    case "confirm-erase":
      if(service.hosted)await api("history/clear",{});
      reportPreview=[];modal.close();workspace();notify("History cleared");break;
    case "history-example":{
      evaluation=evaluate(model,await resources("history-example.csv"));exampleEval=true;
      if(route==="workspace"){workspace();$("#metrics").scrollIntoView({block:"nearest"})}
      break;
    }
    case "history-csv":download("churniq-history.csv",await resources("history-example.csv"));break;
    case "validation-json":download("comparison.json",JSON.stringify({source:exampleEval?"synthetic example":"user-provided",model:"synthetic",...evaluation},null,2),"application/json");break;
  }
}
