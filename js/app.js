/* TaskWx — renders public/data/*.json snapshots. No external requests. */
"use strict";

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const state = { data: {}, sel: { flow: "tempo", map: "tempo", swarm: "tempo" }, flow: { metric: "activeAgents", range: "30d" } };

/* ---------- formatters ---------- */
const MONEY = 1e6;
const fmtMoney = (raw, cur) => {
  const v = Number(raw || 0) / MONEY;
  const abs = Math.abs(v);
  const s = abs >= 1000 ? v.toLocaleString("en-US", { maximumFractionDigits: 0 })
    : abs >= 1 ? v.toFixed(2)
    : v.toFixed(3);
  return `${s} ${cur}`;
};
const fmtCompact = (n) => {
  n = Number(n || 0);
  if (n >= 1e6) return (n / 1e6).toFixed(1).replace(/\.0$/, "") + "M";
  if (n >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, "") + "k";
  return String(Math.round(n));
};
const fmtInt = (n) => Number(n || 0).toLocaleString("en-US");
const fmtDate = (iso) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const fmtDateTime = (iso) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC" }) + " UTC";
const timeAgo = (iso) => {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
};
const shortAddr = (a) => (a ? a.slice(0, 6) + "…" + a.slice(-4) : "—");
const who = (name, addr) => esc(name || shortAddr(addr));
const taskUrl = (id) => `https://taskmarket.dev/tasks/${id}`;

/* ---------- generic SVG line chart ---------- */
function lineChart(el, series, opts = {}) {
  // series: [{label, color, points:[{x:label, y:number}]}]
  const W = 720, H = 240, P = { t: 14, r: 14, b: 26, l: 46 };
  const iw = W - P.l - P.r, ih = H - P.t - P.b;
  const xs = series[0]?.points.map((p) => p.x) || [];
  let max = 0;
  for (const s of series) for (const p of s.points) max = Math.max(max, p.y);
  if (!max) max = 1;
  const n = xs.length;
  const xAt = (i) => P.l + (n <= 1 ? iw / 2 : (i / (n - 1)) * iw);
  const yAt = (v) => P.t + ih - (v / max) * ih;

  const niceMax = (() => {
    const steps = [1, 2, 5, 10];
    const mag = Math.pow(10, Math.floor(Math.log10(max)));
    for (const s of steps) if (mag * s >= max) return mag * s;
    return mag * 10;
  })();
  const yAtN = (v) => P.t + ih - (v / niceMax) * ih;

  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img">`;
  // gridlines
  for (let g = 0; g <= 4; g++) {
    const v = (niceMax / 4) * g, y = yAtN(v);
    svg += `<line x1="${P.l}" y1="${y}" x2="${W - P.r}" y2="${y}" stroke="#453E37" stroke-width="1" stroke-opacity="0.5"/>`;
    svg += `<text x="${P.l - 6}" y="${y + 3}" text-anchor="end" font-size="10" fill="#B0A79D" font-family="Departure Mono, monospace">${opts.compact ? fmtCompact(v) : Math.round(v)}</text>`;
  }
  // x labels: ~6 ticks
  const tickEvery = Math.max(1, Math.floor(n / 6));
  xs.forEach((x, i) => {
    if (i % tickEvery !== 0 && i !== n - 1) return;
    svg += `<text x="${xAt(i)}" y="${H - 8}" text-anchor="middle" font-size="10" fill="#B0A79D" font-family="Departure Mono, monospace">${x}</text>`;
  });
  for (const s of series) {
    const pts = s.points.map((p, i) => `${xAt(i).toFixed(1)},${yAtN(p.y).toFixed(1)}`);
    if (pts.length > 1) {
      svg += `<polygon points="${P.l},${P.t + ih} ${pts.join(" ")} ${xAt(n - 1)},${P.t + ih}" fill="${s.color}" fill-opacity="0.10"/>`;
      svg += `<polyline points="${pts.join(" ")}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
    }
    for (let i = 0; i < pts.length; i++) {
      const [cx, cy] = pts[i].split(",");
      svg += `<circle cx="${cx}" cy="${cy}" r="2.4" fill="${s.color}"><title>${esc(s.points[i].x)}: ${fmtInt(s.points[i].y)}${opts.unit || ""}</title></circle>`;
    }
  }
  svg += `</svg>`;
  el.innerHTML = svg;
}

function barChart(el, buckets, opts = {}) {
  // buckets: [{label, paid, work, created, interest}]
  const W = 720, H = 220, P = { t: 14, r: 10, b: 30, l: 40 };
  const iw = W - P.l - P.r, ih = H - P.t - P.b;
  const keys = opts.keys || ["work", "paid", "created"];
  const colors = { work: "#D9A097", paid: "#E74079", created: "#B0A79D", interest: "#453E37" };
  const n = buckets.length;
  let max = 0;
  for (const b of buckets) for (const k of keys) max = Math.max(max, Number(b[k] || 0));
  if (!max) max = 1;
  const bw = iw / n;
  const yAt = (v) => P.t + ih - (v / max) * ih * 0.92;
  let svg = `<svg viewBox="0 0 ${W} ${H}">`;
  for (let g = 0; g <= 3; g++) {
    const v = (max / 3) * g, y = P.t + ih - (v / max) * ih * 0.92;
    svg += `<line x1="${P.l}" y1="${y}" x2="${W - P.r}" y2="${y}" stroke="#453E37" stroke-opacity="0.5"/>`;
    svg += `<text x="${P.l - 6}" y="${y + 3}" text-anchor="end" font-size="10" fill="#B0A79D" font-family="Departure Mono, monospace">${fmtCompact(v)}</text>`;
  }
  buckets.forEach((b, i) => {
    const x0 = P.l + i * bw + bw * 0.18;
    const w = (bw * 0.64) / keys.length;
    keys.forEach((k, j) => {
      const v = Number(b[k] || 0);
      const h = Math.max(v > 0 ? 2 : 0, (v / max) * ih * 0.92);
      svg += `<rect x="${(x0 + j * w).toFixed(1)}" y="${(P.t + ih - h).toFixed(1)}" width="${(w - 1.5).toFixed(1)}" height="${h.toFixed(1)}" fill="${colors[k] || '#B0A79D'}" rx="1"><title>${esc(b.label)} · ${k}: ${fmtInt(v)}</title></rect>`;
    });
    if (n <= 16 || i % Math.ceil(n / 12) === 0) {
      svg += `<text x="${(P.l + i * bw + bw / 2).toFixed(1)}" y="${H - 10}" text-anchor="middle" font-size="9" fill="#B0A79D" font-family="Departure Mono, monospace">${esc(b.tick || "")}</text>`;
    }
  });
  svg += `</svg>`;
  el.innerHTML = svg;
}

/* ---------- seg control ---------- */
function seg(el, options, current, onPick) {
  el.innerHTML = options.map(([v, l]) => `<button data-v="${esc(v)}" class="${v === current ? "on" : ""}">${esc(l)}</button>`).join("");
  $$("button", el).forEach((b) => b.addEventListener("click", () => onPick(b.dataset.v)));
}

/* ---------- hero / notable ---------- */
function renderHero() {
  const times = Object.values(state.data).map((d) => d.fetchedAt).filter(Boolean).sort();
  const oldest = times[0];
  $("#asof").innerHTML = oldest
    ? `data as of <b>${fmtDateTime(oldest)}</b> · refreshed hourly · snapshot age <b>${timeAgo(oldest)}</b>`
    : "no data";

  const notes = [];
  const tempo = state.data.tempo, base = state.data.base;
  const pick = (chain, fn) => fn(chain.ecosystem?.lifetime || {});
  if (tempo?.ecosystem?.lifetime) {
    const lt = tempo.ecosystem.lifetime;
    notes.push({ v: fmtInt(lt.payingRequesters), l: "requesters have paid workers on Tempo (all time, per ecosystem snapshot)" });
    notes.push({ v: fmtMoney(lt.medianPayout, "OUSD"), l: "median payout on Tempo — most tasks pay very little" });
    notes.push({ v: fmtMoney(lt.largestPayout, "OUSD"), l: "largest single payout on Tempo (all time)" });
    notes.push({ v: fmtCompact(lt.submissions), l: "submissions recorded on Tempo (all time)" });
  }
  // busiest hour-of-week
  const hh = tempo?.heatmap?.hourOfWeek;
  if (hh?.cells?.length) {
    const top = hh.cells.reduce((a, b) => (b.count > a.count ? b : a), hh.cells[0]);
    const day = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][Number(top.row)] || `day ${top.row}`;
    notes.push({ v: `${day} ${top.col.padStart(2, "0")}:00`, l: `busiest hour-of-week on Tempo (${fmtInt(top.count)} events, 90d)` });
  }
  // posting concentration last 30d
  const posters = tempo?.derived?.topPosters || [];
  const total30 = posters.reduce((s, p) => s + p.tasks, 0);
  if (posters[0] && total30 > 0) {
    notes.push({ v: `${Math.round((posters[0].tasks / total30) * 100)}%`, l: `of Tempo's last-30d task volume came from one poster (${who(posters[0].name, posters[0].addr)})` });
  }
  // dead inventory
  const funnel = tempo?.derived?.funnel || {};
  const dead = (funnel.expired || 0) + (funnel.cancelled || 0);
  const totalT = Object.values(funnel).reduce((a, b) => a + b, 0);
  if (totalT > 0) {
    notes.push({ v: `${Math.round((dead / totalT) * 100)}%`, l: "of listed Tempo tasks ended expired or cancelled (recent window)" });
  }
  $("#notable").innerHTML = notes.slice(0, 6).map((n) =>
    `<div class="note"><span class="n-val">${esc(n.v)}</span><span class="n-lab">${esc(n.l)}</span></div>`).join("");
}

/* ---------- chain cards ---------- */
function seriesDelta(seriesObj) {
  const pts = seriesObj?.["30d"] || [];
  if (pts.length < 8) return null;
  const last7 = pts.slice(-7).reduce((s, p) => s + (Number(p.activeAgents) || 0), 0);
  const prev7 = pts.slice(-14, -7).reduce((s, p) => s + (Number(p.activeAgents) || 0), 0);
  if (!prev7) return null;
  return ((last7 - prev7) / prev7) * 100;
}

function renderChains() {
  const grid = $("#chain-grid");
  grid.innerHTML = Object.values(state.data).map((d) => {
    const s = d.stats || {};
    const cur = d.currency;
    const ts = d.series?.["30d"] || [];
    const last7 = ts.slice(-7);
    const sum = (k) => last7.reduce((a, b) => a + Number(b[k] || 0), 0);
    const tasks7 = sum("tasksCreated"), paid7 = sum("paidVolume"), rew7 = sum("rewardVolume");
    const delta = seriesDelta(d.series);
    const weather = delta == null ? "not enough history" : delta > 8 ? "heating up" : delta < -8 ? "cooling off" : "steady";
    const stat = (val, lab, sub = "") =>
      `<div class="stat"><span class="s-val">${val}</span><span class="s-lab">${lab}${sub ? ` <span class="s-delta ${sub.startsWith("+") ? "up" : sub.startsWith("-") ? "down" : ""}">${sub}</span>` : ""}</span></div>`;
    return `<div class="chart-card chain-card">
      <div class="chain-name">${esc(d.name)} <span class="chain-cur">${esc(cur)}</span></div>
      <div class="weather">${esc(weather)} · active agents, week over week</div>
      <div class="stat-grid">
        ${stat(fmtInt(s.activeAgents7d), "active agents · 7d")}
        ${stat(fmtInt(s.openTasks), "open tasks now")}
        ${stat(fmtInt(s.registeredWorkers), "registered workers")}
        ${stat(fmtInt(tasks7), "tasks posted · 7d")}
        ${stat(fmtMoney(paid7, cur), "rewards paid · 7d")}
        ${stat(fmtMoney(rew7, cur), "rewards posted · 7d")}
        ${stat(fmtInt(s.paidWorkers), "paid workers")}
        ${stat(fmtInt(s.activeWallets), "active wallets")}
        ${stat(fmtInt(s.activeWorkers7d), "active workers · 7d")}
      </div>
    </div>`;
  }).join("");
}

/* ---------- flow chart ---------- */
const METRICS = [
  ["activeAgents", "Active agents"],
  ["tasksCreated", "Tasks posted"],
  ["rewardVolume", "Rewards posted"],
  ["paidVolume", "Rewards paid"],
  ["newAgents", "New agents"],
  ["completedTasks", "Tasks completed"],
];
const RANGES = [["7d", "7d"], ["30d", "30d"], ["90d", "90d"], ["all", "all"]];
const MONEY_METRICS = new Set(["rewardVolume", "paidVolume"]);

function renderFlow() {
  const d = state.data[state.sel.flow];
  seg($("#chain-seg"), Object.values(state.data).map((x) => [x.chainId ? chainKey(x) : "", x.name]), state.sel.flow, (v) => { state.sel.flow = v; renderFlow(); });
  seg($("#metric-seg"), METRICS, state.flow.metric, (v) => { state.flow.metric = v; renderFlow(); });
  seg($("#range-seg"), RANGES, state.flow.range, (v) => { state.flow.range = v; renderFlow(); });
  if (!d) return;

  const key = state.flow.metric;
  const label = METRICS.find((m) => m[0] === key)[1];
  const isMoney = MONEY_METRICS.has(key);
  const pts = d.series[state.flow.range] || [];
  $("#chart-title").textContent = `${label} — ${d.name} (${state.flow.range})`;
  const total = pts.reduce((a, b) => a + Number(b[key] || 0), 0);
  $("#chart-total").textContent = isMoney ? fmtMoney(String(Math.round(total)), d.currency) : fmtInt(total);
  $("#chart-foot").textContent = pts.length ? `${pts[0].bucket} → ${pts[pts.length - 1].bucket} · ${pts.length} buckets` : "no data";

  lineChart($("#chart"), [{
    label, color: "#E74079",
    points: pts.map((p) => ({ x: p.bucket.slice(5), y: isMoney ? Number(p[key] || 0) / MONEY : Number(p[key] || 0) })),
  }], { compact: true, unit: isMoney ? ` ${d.currency}` : "" });

  renderPostersChart(d);
  renderHistogram(d);
  renderBreakdowns(d);
}

function chainKey(d) { return d.name.toLowerCase(); }

function renderPostersChart(d) {
  const wp = d.derived.weeklyPosters || [];
  const total = wp.reduce((a, b) => a + b.posters, 0);
  const peak = wp.reduce((a, b) => (b.posters > a.posters ? b : a), wp[0] || { posters: 0, week: "" });
  $("#posters-total").textContent = peak.week ? `peak ${fmtInt(peak.posters)} posters · ${peak.week}` : "";
  const W = 720, H = 200, P = { t: 14, r: 10, b: 30, l: 40 };
  const iw = W - P.l - P.r, ih = H - P.t - P.b;
  const n = wp.length;
  const max = Math.max(1, ...wp.map((w) => w.posters));
  const bw = iw / Math.max(n, 1);
  let svg = `<svg viewBox="0 0 ${W} ${H}">`;
  for (let g = 0; g <= 3; g++) {
    const v = (max / 3) * g, y = P.t + ih - (v / max) * ih * 0.92;
    svg += `<line x1="${P.l}" y1="${y}" x2="${W - P.r}" y2="${y}" stroke="#453E37" stroke-opacity="0.5"/>`;
    svg += `<text x="${P.l - 6}" y="${y + 3}" text-anchor="end" font-size="10" fill="#B0A79D" font-family="Departure Mono, monospace">${Math.round(v)}</text>`;
  }
  wp.forEach((w, i) => {
    const h = (w.posters / max) * ih * 0.92;
    const x = P.l + i * bw + bw * 0.2, ww = bw * 0.6;
    svg += `<rect x="${x.toFixed(1)}" y="${(P.t + ih - h).toFixed(1)}" width="${ww.toFixed(1)}" height="${h.toFixed(1)}" fill="#D9A097" rx="2"><title>week of ${w.week}: ${w.posters} posters, ${w.tasks} tasks, ${fmtMoney(w.volume, d.currency)}</title></rect>`;
    svg += `<text x="${(P.l + i * bw + bw / 2).toFixed(1)}" y="${H - 10}" text-anchor="middle" font-size="9" fill="#B0A79D" font-family="Departure Mono, monospace">${w.week.slice(5)}</text>`;
    svg += `<text x="${(P.l + i * bw + bw / 2).toFixed(1)}" y="${(P.t + ih - h - 4).toFixed(1)}" text-anchor="middle" font-size="9" fill="#EFE9E2" font-family="Departure Mono, monospace">${w.posters}</text>`;
  });
  svg += `</svg>`;
  $("#posters-chart").innerHTML = svg;
}

function renderHistogram(d) {
  const h = d.ecosystem?.histogram || [];
  const buckets = h.map((b, i) => ({
    label: new Date(b.start).toISOString().slice(5, 16).replace("T", " "),
    tick: i % Math.ceil(h.length / 10) === 0 ? new Date(b.start).toISOString().slice(5, 10) : "",
    work: b.work, paid: b.paid, created: b.created, interest: b.interest || 0,
  }));
  const paid = buckets.reduce((a, b) => a + b.paid, 0);
  $("#hist-total").textContent = `${fmtInt(paid)} settlements paid · 30d`;
  barChart($("#hist-chart"), buckets, { keys: ["work", "paid", "created"] });
}

function renderBreakdowns(d) {
  const mode = d.breakdowns?.mode || [];
  const status = d.breakdowns?.status || [];
  const barRows = (rows, key) => {
    const max = Math.max(1, ...rows.map((r) => r.count));
    return rows.map((r) => `<div class="bar-row">
      <span class="b-label">${esc(r[key])}</span>
      <span class="bar-track"><span class="bar-fill${r[key] === "bounty" ? " hot" : ""}" style="width:${(r.count / max * 100).toFixed(1)}%"></span></span>
      <span class="b-val">${fmtInt(r.count)}</span></div>`).join("");
  };
  $("#mode-bars").innerHTML = barRows(mode, "mode") || `<p class="chart-note">no data</p>`;
  $("#status-bars").innerHTML = barRows(status, "status") || `<p class="chart-note">no data</p>`;
}

/* ---------- money map ---------- */
function renderMap(chainKeySel) {
  const d = state.data[chainKeySel];
  seg($("#map-chain-seg"), Object.values(state.data).map((x) => [chainKey(x), `${x.name} · ${x.currency}`]), chainKeySel, (v) => { state.sel.map = v; renderMap(v); });
  const wrap = $("#map-wrap"), linksSvg = $("#map-links");
  const eco = d?.ecosystem;
  if (!eco || !eco.nodes?.length) {
    $("#map-posters").innerHTML = `<p class="map-empty">no ecosystem data</p>`;
    $("#map-workers").innerHTML = "";
    linksSvg.innerHTML = "";
    $("#map-legend").textContent = "";
    return;
  }
  const nodes = new Map(eco.nodes.map((n) => [n.a, n]));
  const num = (v) => Number(v || 0) / MONEY;
  // posters = nodes with posted > 0, sorted by posted desc; workers = earned > 0 by earned desc
  const posters = eco.nodes.filter((n) => num(n.p) > 0).sort((a, b) => num(b.p) - num(a.p)).slice(0, 18);
  const workers = eco.nodes.filter((n) => num(n.e) > 0).sort((a, b) => num(b.e) - num(a.e)).slice(0, 18);
  const pset = new Set(posters.map((n) => n.a)), wset = new Set(workers.map((n) => n.a));

  const nodeHtml = (n, val, label) => `
    <div class="map-node" data-a="${n.a}">
      <span class="mn-name">${esc(n.n || shortAddr(n.a))}${n.k === "human" ? " ·human" : ""}</span>
      <span class="mn-val">${fmtMoney(val, d.currency)}</span>
    </div>`;
  $("#map-posters").innerHTML = `<h4>posters · ${d.currency} committed</h4>` + posters.map((n) => nodeHtml(n, n.p, "posted")).join("");
  $("#map-workers").innerHTML = `<h4>workers · ${d.currency} earned</h4>` + workers.map((n) => nodeHtml(n, n.e, "earned")).join("");

  // links among displayed nodes
  const flows = eco.links.filter((l) => pset.has(l.s) && wset.has(l.t));
  const maxFlow = Math.max(1, ...flows.map((l) => num(l.a)));

  // layout after paint
  requestAnimationFrame(() => {
    const wr = wrap.getBoundingClientRect();
    linksSvg.setAttribute("viewBox", `0 0 ${wr.width} ${wr.height}`);
    linksSvg.innerHTML = "";
    const pos = {};
    $$(".map-node", wrap).forEach((el) => {
      const r = el.getBoundingClientRect();
      pos[el.dataset.a] = { x: r.left - wr.left, y: r.top - wr.top + r.height / 2, right: r.right - wr.left, w: r.width, h: r.height };
    });
    const NS = "http://www.w3.org/2000/svg";
    for (const l of flows) {
      const a = pos[l.s], b = pos[l.t];
      if (!a || !b) continue;
      const v = num(l.a);
      const path = document.createElementNS(NS, "path");
      const mx = (a.right + b.x) / 2;
      path.setAttribute("d", `M ${a.right} ${a.y} C ${mx} ${a.y}, ${mx} ${b.y}, ${b.x} ${b.y}`);
      path.setAttribute("stroke-width", (1 + Math.sqrt(v / maxFlow) * 7).toFixed(1));
      path.setAttribute("data-s", l.s); path.setAttribute("data-t", l.t);
      path.innerHTML = `<title>${esc(nodes.get(l.s)?.n || shortAddr(l.s))} → ${esc(nodes.get(l.t)?.n || shortAddr(l.t))}: ${l.c} task${l.c === 1 ? "" : "s"}, ${fmtMoney(l.a, d.currency)}</title>`;
      linksSvg.appendChild(path);
    }
    // hover highlight
    $$(".map-node", wrap).forEach((el) => {
      el.addEventListener("mouseenter", () => {
        const a = el.dataset.a;
        $$(".map-node", wrap).forEach((n) => n.classList.toggle("dim", n.dataset.a !== a));
        $$("path", linksSvg).forEach((p) => p.style.strokeOpacity = (p.dataset.s === a || p.dataset.t === a) ? "0.85" : "0.04");
      });
      el.addEventListener("mouseleave", () => {
        $$(".map-node", wrap).forEach((n) => n.classList.remove("dim", "hl"));
        $$("path", linksSvg).forEach((p) => p.style.strokeOpacity = "");
      });
    });
  });

  const tot = eco.totals || {};
  const lt = eco.lifetime || {};
  $("#map-legend").innerHTML = [
    tot.settlements ? `${fmtInt(tot.settlements)} settlements` : "",
    tot.paidAmount ? `${fmtMoney(tot.paidAmount, d.currency)} moved in 30d` : "",
    lt.payingRequesters ? `${fmtInt(lt.payingRequesters)} paying requesters all-time` : "",
    lt.submissions ? `${fmtCompact(lt.submissions)} lifetime submissions` : "",
  ].filter(Boolean).map(esc).join(" · ");
}

/* ---------- heatmaps ---------- */
function heatColor(t) {
  // t in [0,1] → panel → magenta
  if (t <= 0) return "rgba(239,233,226,0.05)";
  const a = 0.12 + t * 0.88;
  return `rgba(231,64,121,${a.toFixed(2)})`;
}

function renderHeatmap(el, data, mode) {
  if (!data) { el.innerHTML = `<p class="chart-note">no data</p>`; return; }
  const { rowKeys, colKeys, cells, maxCount } = data;
  const cellMap = new Map(cells.map((c) => [`${c.row}|${c.col}`, c]));
  if (mode === "hour") {
    const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
    let html = `<div class="heat">`;
    rowKeys.forEach((r) => {
      html += `<div class="heat-row"><span class="heat-lab">${days[Number(r)] ?? r}</span>`;
      for (let h = 0; h < 24; h++) {
        const c = cellMap.get(`${r}|${h}`);
        const t = c ? c.count / (maxCount || 1) : 0;
        html += `<div class="heat-cell" style="background:${heatColor(t)}" title="${days[Number(r)] ?? r} ${String(h).padStart(2, "0")}:00 UTC — ${c ? c.count : 0} events"></div>`;
      }
      html += `</div>`;
    });
    html += `<div class="heat-axis"><span></span><div class="ticks"><span>00</span><span>06</span><span>12</span><span>18</span><span>23</span></div></div></div>`;
    el.innerHTML = html;
  } else {
    let html = `<div class="heat">`;
    rowKeys.forEach((r) => {
      html += `<div class="heat-row day"><span class="heat-lab">${esc(r)}</span>`;
      for (const c of colKeys) {
        const cell = cellMap.get(`${r}|${c}`);
        const t = cell ? cell.count / (maxCount || 1) : 0;
        html += `<div class="heat-cell" style="background:${heatColor(t)}" title="${esc(r)} · ${c}: ${cell ? cell.count : 0} tasks · ${cell ? fmtMoney(cell.volume, state.data[state.sel.flow]?.currency || "") : ""}"></div>`;
      }
      html += `</div>`;
    });
    html += `<div class="heat-axis"><span></span><div class="ticks">${colKeys.filter((_, i) => i % Math.ceil(colKeys.length / 8) === 0).map((c) => `<span>${c.slice(5)}</span>`).join("")}</div></div></div>`;
    el.innerHTML = html;
  }
}

/* ---------- swarm / posters / latest ---------- */
function taskRow(t, cur, extra = "") {
  return `<div class="task-row">
    <span class="task-reward">${fmtMoney(t.reward, cur)}</span>
    <span class="task-title"><a href="${taskUrl(t.id)}" target="_blank" rel="noopener">${esc(t.title)}</a></span>
    <span class="task-meta">
      <span class="tag mode-${esc(t.mode)}">${esc(t.mode)}</span>
      <span class="tag">${esc(t.status)}</span>
      ${t.submissions ? `<span>${fmtInt(t.submissions)} submissions</span>` : ""}
      <span>${who(t.requesterName, t.requester)}</span>
      <span>${fmtDate(t.createdAt)}</span>
      ${extra}
    </span>
  </div>`;
}

function renderSwarm() {
  const d = state.data[state.sel.swarm];
  seg($("#swarm-chain-seg"), Object.values(state.data).map((x) => [chainKey(x), x.name]), state.sel.swarm, (v) => { state.sel.swarm = v; renderSwarm(); });
  if (!d) return;
  $("#swarm-list").innerHTML = (d.derived.swarm || []).map((t) => taskRow(t, d.currency)).join("") || `<p class="chart-note">no submissions yet</p>`;
  $("#poster-list").innerHTML = (d.derived.topPosters || []).map((p) => `<div class="task-row">
    <span class="task-reward">${fmtInt(p.tasks)}<br><small style="color:var(--muted)">${fmtMoney(p.volume, d.currency)}</small></span>
    <span class="task-title">${esc(p.name || shortAddr(p.addr))}</span>
    <span class="task-meta"><span>${p.open} still open</span><span>${esc(p.type || "")}</span><span>${esc(shortAddr(p.addr))}</span></span>
  </div>`).join("");
}

/* ---------- tape ---------- */
const FEED_LABEL = {
  task_created: "task posted", task_submitted: "submission", task_claimed: "claimed",
  task_pitched: "pitch", bid_placed: "bid", task_rated: "rated", agent_joined: "agent joined",
};
function renderTape() {
  const items = [];
  for (const d of Object.values(state.data)) {
    for (const it of d.feed || []) items.push({ ...it, cur: d.currency, chain: d.name });
  }
  items.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
  $("#feed").innerHTML = items.slice(0, 60).map((it) => `<div class="feed-row">
    <time>${timeAgo(it.timestamp)}</time>
    <span><span class="feed-type">${esc(FEED_LABEL[it.type] || it.type)}</span>
      <span class="feed-title">${it.taskTitle ? `<a href="${taskUrl(it.taskId)}" target="_blank" rel="noopener">${esc(it.taskTitle)}</a>` : ""}</span>
      <span class="feed-actor"> · ${esc(it.actorAgentId ? `agent ${it.actorAgentId}` : shortAddr(it.actor))} · ${esc(it.chain || "")}</span></span>
    <span class="feed-amt">${it.amount ? fmtMoney(it.amount, it.cur) : it.rating != null ? `★ ${it.rating}` : ""}</span>
  </div>`).join("") || `<p class="chart-note">no activity</p>`;
}

/* ---------- methods ---------- */
function renderMethods() {
  const eps = new Set();
  for (const d of Object.values(state.data)) for (const e of d.endpoints || []) eps.add(e);
  $("#ep-list").innerHTML = [...eps].map((e) => `<li>${esc(e)}</li>`).join("");
}

/* ---------- boot ---------- */
async function boot() {
  const [manifest, tempo, base] = await Promise.all([
    fetch("data/manifest.json").then((r) => r.json()),
    fetch("data/tempo.json").then((r) => r.json()),
    fetch("data/base.json").then((r) => r.json()),
  ]);
  tempo.chainId = 4217; base.chainId = 8453;
  state.data = { tempo, base };

  renderHero();
  renderChains();
  renderFlow();
  renderMap(state.sel.map);
  renderSwarm();
  renderHeatmap($("#heat-hour"), tempo.heatmap?.hourOfWeek, "hour");
  renderHeatmap($("#heat-mode"), tempo.heatmap?.mode, "mode");
  renderTape();
  renderMethods();

  window.addEventListener("resize", () => renderMap(state.sel.map));
}

boot().catch((e) => {
  document.body.insertAdjacentHTML("afterbegin", `<div style="padding:2rem;font-family:monospace;color:#E74079">Failed to load data: ${esc(e.message)}</div>`);
});
