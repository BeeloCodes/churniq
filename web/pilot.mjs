import {inspectHistory} from "./evidence.mjs";
import {formatMoney} from "./config.mjs";

export const pageLinks = {
  start:"Product", pricing:"Pricing", privacy:"Privacy", terms:"Terms", refunds:"Refunds", support:"Support"
};

const percentForReport = n => (100*n).toFixed(1)+"%";
const cssButton = (label,action,primary=false) =>
  `<button class="btn ${primary?"primary":""}" data-act="${action}">${label}</button>`;
export const resources = async name => {
  if (globalThis.churniqBundle) return globalThis.churniqBundle[name];
  const res=await fetch("./"+name,{cache:"no-store"});
  if (!res.ok) throw Error("Unable to load "+name);
  return name.endsWith(".json") ? res.json() : res.text();
};

export function publicPage(key, service, escape) {
  const contact = service.support ? `<a href="mailto:${escape(service.support)}">${escape(service.support)}</a>` :
    "your pilot organizer";
  const company=service.operator ? escape(service.operator) : "ChurnIQ pilot";
  const trial=service.billing!=="live";
  const pages={
    start:`<section class="hero panel"><div><div class="eyebrow">Membership retention</div>
      <h1>Who needs a check-in this week?</h1>
      <p>Find members with failed payments or a drop in activity. Build a call list and check risk estimates against past cancellations.</p>
      <div class="dialogactions">${cssButton("Try the gym demo","gym",true)}<a class="btn" href="#pricing">See pricing</a></div></div>
      <article class="proof"><div class="eyebrow">Inside the gym demo</div><b>240 members</b>
      <div><strong>36</strong> had a failed payment</div><div><strong>33</strong> inactive for 14+ days</div>
      <small>Simulated accounts · Groups may overlap</small></article></section>
      <div class="scenario"><section class="panel pad"><h2>Keep customer rows on your device</h2><p>Use anonymous IDs and your subscription export. All scoring and CSV downloads run in the browser.</p></section>
      <section class="panel pad"><h2>Measure before relying on a forecast</h2><p>Compare this synthetic model with your own historical outcomes. No sales or retention gains are guaranteed.</p></section></div>`,
    pricing:`<h1>Plans for monthly subscriptions</h1><p>${trial?"Pilot pricing. Live billing is disabled.":"Recurring US dollar subscription. Taxes, if applicable, are displayed at checkout."}</p>
      <div class="scenario"><article class="panel pad"><h2>Free</h2><div class="price">$0</div>
      <p>Local CSV analysis for up to 5,000 accounts per file, historical checks, contact lists and exports.</p>
      <div class="dialogactions">${cssButton("Try the gym demo","gym")}</div></article>
      <article class="panel pad"><h2>Pro</h2><div class="price">$19 <small>USD / month</small></div>
      <p>All Free tools plus a private account history of saved summaries. Compare different months without saving individual rows. One workspace per email address.</p>
      <div class="dialogactions">${cssButton(service.pro?"Your plan":"Buy Pro","buy",true)}</div></article></div>
      <p>Pro renews each month until cancelled. See the <a href="#terms">terms</a> and <a href="#refunds">refund information</a> before buying.</p>`,
    privacy:`<h1>Privacy</h1><p>${company} processes active and historical customer files in the browser. Use pseudonymous IDs. Leave out names, medical details and contact information. Refresh the tab to clear inputs. Downloads remain on your device.</p>
      <h2>Account data</h2><p>${service.hosted?"Signing in stores your email and creates a session cookie for up to seven days. Sign-in codes expire in ten minutes. Delivery uses the operator’s mail service. The app temporarily limits requests by email and network address. The host may also record request metadata.":"This demo does not create ChurnIQ accounts. If you use a hosted preview, the host controls access and may record request metadata."}</p>
      <p>Only an explicit save sends report dates, currency, counts, risk estimates and revenue totals to a Pro workspace. They stay there until cleared or deleted. Contact ${contact} to request account access or deletion.</p>
      <h2>Payments</h2><p>Where enabled, Paddle handles payment details and subscription management. ChurnIQ stores transaction references, plan status and signed event identifiers. Billing records may have separate retention requirements.</p>`,
    terms:`<h1>Terms of use</h1><p>${company} provides subscription analysis for businesses that have permission to process their data. You are responsible for your files, outreach permissions and account access.</p>
      <h2>Use of predictions</h2><p>The model is trained on simulated data. Verify activity and billing records before contacting anyone. Scores are estimates with no guarantee of accuracy or financial return. Do not use them to deny services or make automatic decisions about people.</p>
      <h2>Subscription</h2><p>${trial?"This is a demonstration. No live payment is available.":"Pro costs USD 19 each month plus applicable taxes. It renews until cancelled in the billing portal. You can use Pro through the paid period for a scheduled cancellation. Access stops if billing becomes past due, paused, expired or cancelled."} The Free tools remain available. See <a href="#refunds">refunds</a> and <a href="#privacy">privacy</a>.</p>
      <p>Questions or account problems can be sent to ${contact}.</p>`,
    refunds:`<h1>Refunds and cancellation</h1><p>${trial?"There are no live charges in this pilot.":"To stop future charges, open Workspace, select Manage billing and cancel the plan. You can also use the link on your receipt."}</p>
      <p>For duplicate, unexpected or incorrect charges, contact ${contact} or use the support link on the Paddle receipt. Include the order reference and the reason. Never send full card details. Refunds are reviewed under the applicable checkout terms and consumer rights. Cancellation and a refund request are separate actions.</p>`,
    support:`<h1>Support</h1><p>Contact ${contact} for import, access or billing help. Describe the issue and include the row number if relevant. Do not send customer records, passwords or payment details.</p><h2>Getting started</h2>
      <p>Open the sample gym, choose a reason to follow up and download a shortlist. Try the historical check in Workspace before using your own data.</p>
      <div class="dialogactions">${cssButton("Open gym demo","gym",true)}<a class="btn" href="#workspace">Workspace</a></div>`
  };
  return `<div class="infoPage ${key==="start"||key==="pricing"?"":"panel pad"}">${pages[key]}</div>`;
}

export function pilotPanel(state) {
  const {failed,inactive,gym,custom}=state;
  return `<section class="pilotbar"><div><strong>${gym||custom?"Who needs a check-in?":"Explore a gym with 240 members"}</strong>
    <p>${gym||custom?"Pick a group to see who might need help. Some customers appear in both.":"Explore a fictional gym with 240 members, monthly billing and EGP revenue."}</p></div>
    <div class="actions">${gym||custom?cssButton(failed+" had a failed payment","failed")+cssButton(inactive+" inactive for 14+ days","inactive"):cssButton("Open gym demo","gym",true)}
    ${cssButton("Check history","check")}</div></section>`;
}

export function evaluationPanel(result,example) {
  if(!result) return "";
  const r=result, weak=r.brier>=r.baseline, uncertain=Math.min(r.positives,r.n-r.positives)<30;
  return `<div class="evaluated">
    <div class="flex"><h3>${example?"Gym example · Synthetic":"Historical comparison"}</h3>${cssButton("Export results","validation-json")}</div>
    <p>${r.first}${r.first!==r.last?" to "+r.last:""} · ${r.positives} cancellations among ${r.n} accounts</p>
    <div class="numbers">${[["Actual churn",percentForReport(r.rate)],["Predicted",percentForReport(r.predicted)],["ROC-AUC",r.auc.toFixed(3)],["Top 10% lift",r.lift.toFixed(2)+"×"]].map(([k,v])=>`<div><small>${k}</small><b>${v}</b></div>`).join("")}</div>
    <p>We expected about ${Math.round(r.predicted*r.n)} cancellations. ${r.positives} people actually cancelled. The highest-risk 10% cancelled at ${r.lift.toFixed(1)} times the overall rate.</p>
    <details><summary>How good were the estimates?</summary>
    <p>${weak?"No. Avoid using these probabilities for budgeting.":"Yes, on these rows. Check a different month before relying on this result."} The model’s Brier score was ${r.brier.toFixed(3)} versus ${r.baseline.toFixed(3)} for giving everyone the same cancellation rate. Lower is better. ROC-AUC measures ranking, with 0.5 equal to chance and 1 a perfect ranking.</p></details>
    ${uncertain?'<p class="error">Few events in one group. Treat the comparison as exploratory.</p>':""}
    <div class="tablewrap"><table><thead><tr><th>Risk</th><th>Accounts</th><th>Estimate</th><th>Actual</th></tr></thead><tbody>
      ${r.bands.map(b=>`<tr><td>${b.name}</td><td>${b.size}</td><td>${b.size?percentForReport(b.predicted):"—"}</td><td>${b.size?percentForReport(b.observed):"—"}</td></tr>`).join("")}</tbody></table></div>
    <p>${example?"The supplied sample is simulated. ":""}No customer history was saved. Running this comparison does not retrain the model.</p></div>`;
}

export function evaluate(model,text){return inspectHistory(model,text)}

export function compareReports(reports) {
  if(!reports.length)return "<p>No summaries saved. Import a current customer file to get started.</p>";
  return `<div class="tablewrap"><table><thead><tr><th>As of</th><th>Accounts</th><th>High risk</th><th>Mean risk</th><th>Change</th><th>MRR</th><th>Estimated exposure</th></tr></thead><tbody>
    ${reports.map((r,i)=>{
      const prev=reports.slice(i+1).find(v=>v.currency===r.currency);
      return `<tr><td>${r.day}</td><td>${r.count}</td><td>${r.high}</td><td>${percentForReport(r.rate)}</td><td>${prev?((r.rate-prev.rate)*100).toFixed(1)+" pp":"—"}</td><td>${formatMoney(r.revenue,r.currency)}</td><td>${formatMoney(r.loss,r.currency)}</td></tr>`;
    }).join("")}</tbody></table></div>`;
}
