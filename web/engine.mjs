// Browser equivalent of churniq/predict.py. No network or storage.
export const fields = {
  monthly_revenue: ["Monthly revenue ($)", 10000000],
  tenure_months: ["Tenure (months)", 1200],
  inactive_days: ["Days since last active", 3650],
  active_days_30d: ["Active days in 30 days", 30],
  tickets_30d: ["Support tickets in 30 days", 1000],
  failed_payments_30d: ["Failed payments in 30 days", 100],
  annual_plan: ["Annual plan", 1]
};
export const columns = ["customer_id", ...Object.keys(fields)];

export function validate(row) {
  if (!/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,63}$/.test(row.customer_id ?? "")) {
    throw Error("Use an ID of 1–64 characters starting with a letter or digit. Only letters, digits, spaces, dots, hyphens and underscores are allowed.");
  }
  for (const [name,[title,limit]] of Object.entries(fields)) {
    const v = row[name];
    if (!Number.isFinite(v) || v < 0 || v > limit || (name !== "monthly_revenue" && !Number.isInteger(v))) {
      throw Error(`${title} must be ${name === "monthly_revenue" ? "a number" : "an integer"} from 0 to ${limit}.`);
    }
  }
  if (row.active_days_30d > Math.max(0,30-row.inactive_days)) throw Error("Active days overlap the inactive period.");
  if (row.active_days_30d === 0 && row.inactive_days < 30) throw Error("Zero active days requires at least 30 days since last active.");
  return row;
}

export function score(model, row) {
  validate(row);
  const effects = {};
  let z = model.intercept;
  for (const [name,term] of Object.entries(model.terms)) {
    let effect = term.weight * row[name] - term.center;
    for (const [cut,l,r] of term.steps) effect += row[name] <= cut ? l : r;
    effects[name] = effect;
    z += effect;
  }
  const p = 1/(1+Math.exp(-z));
  const driver = Object.keys(effects).sort((a,b)=>effects[b]-effects[a])[0];
  return {...row, effects, p, driver: effects[driver] > 0 ? driver : null,
          loss: p*row.monthly_revenue, risk:p >= .6 ? "High" : p >= .3 ? "Medium" : "Low"};
}

// Single-line records only. IDs cannot contain commas, quotes or line breaks.
export function parseCSV(text, historical=false) {
  const lines = text.replace(/^\uFEFF/,"").trim().split(/\r\n?|\n/);
  const cells = line => line.split(",").map(cell=>{
    const s = cell.trim();
    return s.length >= 2 && s.startsWith('"') && s.endsWith('"') ? s.slice(1,-1).trim() : s;
  });
  const header = cells(lines.shift());
  const required=historical?[...columns,"snapshot_date","churn_30d"]:columns;
  if (header.length !== required.length || required.some(k=>!header.includes(k))) {
    throw Error(historical ? "Use the history template including snapshot_date and churn_30d." : "Use the eight columns from the template, with no extra fields.");
  }
  if (!lines.length || lines.length > 5000) throw Error("Choose a CSV with 1–5,000 accounts.");
  const ids = new Set();
  return lines.map((line, i)=>{
    const values = cells(line);
    const row = {};
    try {
      if (values.length !== header.length) throw Error("Wrong number of columns.");
      header.forEach((key,j)=>{
        if(key==="snapshot_date"){
          const d=values[j], parsed=Date.parse(d+"T00:00:00Z");
          if(!/^\d{4}-\d{2}-\d{2}$/.test(d)||!Number.isFinite(parsed)||new Date(parsed).toISOString().slice(0,10)!==d)
            throw Error("Use a valid YYYY-MM-DD snapshot date.");
          row[key]=d;
          return;
        }
        if(key==="churn_30d"&&!["0","1"].includes(values[j]))throw Error("Use 0 for retained or 1 for cancelled.");
        if (key !== "customer_id" && !/^\d+(\.\d+)?$/.test(values[j])) throw Error(`Invalid ${key}.`);
        row[key] = key === "customer_id" ? values[j] : Number(values[j]);
      });
      validate(row);
      if (ids.has(row.customer_id)) throw Error("Duplicate customer ID.");
      ids.add(row.customer_id);
      return row;
    } catch(e) { throw Error(`Row ${i+2} · ${e.message}`); }
  });
}

export function summary(rows) {
  const sum = k=>rows.reduce((n,r)=>n+r[k],0);
  return {count:rows.length, rate:sum("p")/rows.length, high:rows.filter(r=>r.risk==="High").length,
          loss:sum("loss"), revenue:sum("monthly_revenue")};
}

export function shifts(model, rows) {
  return Object.entries(model.reference).map(([k,[mean,sd]])=>{
    const current = rows.reduce((n,r)=>n+r[k],0)/rows.length;
    return {k,mean,current,shift:sd ? (current-mean)/sd : null};
  });
}
