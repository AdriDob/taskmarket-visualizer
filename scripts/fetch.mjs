#!/usr/bin/env node
// TaskWx data fetcher — pulls the public Taskmarket API server-side and writes
// compact JSON snapshots to public/data/. Runs locally and in GitHub Actions.
// Usage: node scripts/fetch.mjs

import { writeFile, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const API = "https://api.taskmarket.dev/api";
const OUT = join(dirname(fileURLToPath(import.meta.url)), "..", "data");

const CHAINS = [
  { id: 4217, key: "tempo", name: "Tempo", currency: "OUSD" },
  { id: 8453, key: "base", name: "Base", currency: "USDC" },
];

const TASK_FIELDS = [
  "id", "referenceCode", "chainId", "requester", "requesterDisplayName",
  "requesterActorType", "description", "reward", "status", "mode", "tags",
  "createdAt", "expiryTime", "submissionCount", "awardCount", "pitchCount",
  "primaryAward", "phase", "taskVisibility", "stakeRequired",
];

async function get(path, attempt = 0) {
  const res = await fetch(`${API}${path}`, { signal: AbortSignal.timeout(45000) });
  if (!res.ok) {
    if (attempt < 3 && (res.status === 429 || res.status >= 500)) {
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
      return get(path, attempt + 1);
    }
    throw new Error(`${path} -> HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  }
  return res.json();
}

const titleOf = (t) =>
  (t.description || "").split("\n")[0].replace(/\s+/g, " ").trim().slice(0, 110) ||
  t.referenceCode ||
  t.id.slice(0, 10);

const isoWeek = (iso) => {
  const d = new Date(iso);
  const day = (d.getUTCDay() + 6) % 7; // Monday = 0
  d.setUTCDate(d.getUTCDate() - day);
  return d.toISOString().slice(0, 10);
};

async function fetchTasks(chainId) {
  const tasks = [];
  let cursor = null;
  for (let page = 0; page < 40; page++) {
    const d = await get(`/tasks?chainId=${chainId}&status=ALL&sort=newest&limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
    for (const t of d.tasks || []) {
      tasks.push({
        id: t.id,
        ref: t.referenceCode,
        requester: t.requester,
        requesterName: t.requesterDisplayName || null,
        requesterType: t.requesterActorType || null,
        title: titleOf(t),
        mode: t.mode,
        status: t.status,
        phase: t.phase,
        reward: t.reward,
        submissions: t.submissionCount ?? 0,
        awards: t.awardCount ?? 0,
        pitches: t.pitchCount ?? 0,
        winner: t.primaryAward?.workerAddress || null,
        createdAt: t.createdAt,
        expiryTime: t.expiryTime,
        tags: t.tags || [],
        visibility: t.taskVisibility,
      });
    }
    if (!d.hasMore || !d.nextCursor) break;
    cursor = d.nextCursor;
  }
  return tasks;
}

function deriveTasks(tasks, now) {
  // Weekly posting activity: distinct posters, task count, reward volume.
  const weeks = new Map();
  for (const t of tasks) {
    const w = isoWeek(t.createdAt);
    const e = weeks.get(w) || { week: w, tasks: 0, posters: new Set(), volume: 0n };
    e.tasks += 1;
    e.posters.add(t.requester);
    try { e.volume += BigInt(t.reward || "0"); } catch {}
    weeks.set(w, e);
  }
  const weeklyPosters = [...weeks.values()]
    .sort((a, b) => a.week.localeCompare(b.week))
    .map((e) => ({
      week: e.week,
      tasks: e.tasks,
      posters: e.posters.size,
      volume: e.volume.toString(),
    }));

  // Poster concentration, last 30 days.
  const cutoff = new Date(now - 30 * 86400e3).toISOString();
  const recent = tasks.filter((t) => t.createdAt >= cutoff);
  const byPoster = new Map();
  for (const t of recent) {
    const e = byPoster.get(t.requester) || { addr: t.requester, name: t.requesterName, type: t.requesterType, tasks: 0, volume: 0n, open: 0 };
    e.tasks += 1;
    try { e.volume += BigInt(t.reward || "0"); } catch {}
    if (t.status === "open" || t.status === "claimed" || t.status === "worker_selected" || t.status === "pending_approval") e.open += 1;
    if (!e.name && t.requesterName) e.name = t.requesterName;
    byPoster.set(t.requester, e);
  }
  const topPosters = [...byPoster.values()]
    .sort((a, b) => b.tasks - a.tasks)
    .slice(0, 12)
    .map((e) => ({ ...e, volume: e.volume.toString() }));

  // Swarm: tasks with the most submissions (convergence on hot tasks).
  const swarm = tasks
    .filter((t) => t.submissions > 0)
    .sort((a, b) => b.submissions - a.submissions)
    .slice(0, 15)
    .map((t) => ({
      id: t.id, ref: t.ref, title: t.title, mode: t.mode, status: t.status,
      reward: t.reward, submissions: t.submissions, createdAt: t.createdAt,
      requester: t.requester, requesterName: t.requesterName,
    }));

  // Recent tasks for the tape/table.
  const latest = tasks.slice(0, 40).map((t) => ({
    id: t.id, ref: t.ref, title: t.title, mode: t.mode, status: t.status,
    reward: t.reward, submissions: t.submissions, createdAt: t.createdAt,
    requester: t.requester, requesterName: t.requesterName,
    expiryTime: t.expiryTime,
  }));

  // Lifecycle funnel from the fetched window.
  const funnel = {};
  for (const t of tasks) funnel[t.status] = (funnel[t.status] || 0) + 1;

  return { weeklyPosters, topPosters, swarm, latest, funnel, taskCount: tasks.length };
}

async function fetchEcosystem(chainId) {
  const d = await get(`/ecosystem/snapshot?chainId=${chainId}&windowDays=30&maxNodes=20000&maxLinks=100000`);
  const nodes = d.nodes || [];
  const links = d.links || [];
  const score = (n) =>
    (n.completedTasks || 0) + Number(n.posted || 0) / 1e6 + Number(n.earned || 0) / 1e6 + Number(n.spent || 0) / 1e6;
  const keepNodes = new Set(
    [...nodes].sort((a, b) => score(b) - score(a)).slice(0, 160).map((n) => n.address)
  );
  const slimNode = (n) => ({
    a: n.address,
    n: n.displayName || null,
    k: n.kind,
    g: n.agentId ?? null,
    c: n.completedTasks || 0,
    e: n.earned || "0",
    s: n.spent || "0",
    p: n.posted || "0",
    l: n.lastActiveAt || null,
  });
  const slimLinks = links
    .filter((l) => l.type === "paid" && keepNodes.has(l.source) && keepNodes.has(l.target))
    .sort((a, b) => Number(b.paidAmount || 0) - Number(a.paidAmount || 0))
    .slice(0, 450)
    .map((l) => ({ s: l.source, t: l.target, c: l.taskCount, a: l.paidAmount, f: l.firstAt, l: l.lastAt }));
  // Make sure every link endpoint has a node record.
  const have = new Set(nodes.filter((n) => keepNodes.has(n.address)).map((n) => n.address));
  for (const l of slimLinks) {
    for (const addr of [l.s, l.t]) {
      if (!have.has(addr)) {
        const n = nodes.find((x) => x.address === addr);
        if (n) { keepNodes.add(addr); have.add(addr); }
      }
    }
  }
  const nodeList = nodes.filter((n) => keepNodes.has(n.address)).map(slimNode);
  return {
    generatedAt: d.generatedAt,
    window: d.window,
    histogram: d.histogram || [],
    totals: d.totals || null,
    lifetime: d.lifetime ? {
      since: d.lifetime.since,
      paidAmount: d.lifetime.paidAmount,
      settlements: d.lifetime.settlements,
      tasks: d.lifetime.tasks,
      paidWorkers: d.lifetime.paidWorkers,
      payingRequesters: d.lifetime.payingRequesters,
      activeWallets: d.lifetime.activeWallets,
      submissions: d.lifetime.submissions,
      medianPayout: d.lifetime.medianPayout,
      largestPayout: d.lifetime.largestPayout,
    } : null,
    nodes: nodeList,
    links: slimLinks,
  };
}

async function fetchChain(chain) {
  const [stats, breakdowns, ts7, ts30, ts90, tsAll, heatMode, heatHour, feed, tasks, eco] =
    await Promise.all([
      get(`/market/stats?chainId=${chain.id}`),
      get(`/stats/breakdowns?chainId=${chain.id}`),
      get(`/stats/platform-time-series?chainId=${chain.id}&range=7d&bucket=day`),
      get(`/stats/platform-time-series?chainId=${chain.id}&range=30d&bucket=day`),
      get(`/stats/platform-time-series?chainId=${chain.id}&range=90d&bucket=day`),
      get(`/stats/platform-time-series?chainId=${chain.id}&range=all&bucket=week`),
      get(`/stats/activity-heatmap?chainId=${chain.id}&range=30d&dimension=mode`),
      get(`/stats/activity-heatmap?chainId=${chain.id}&range=90d&dimension=hourOfWeek`),
      get(`/stats/activity-feed?chainId=${chain.id}&limit=50`),
      fetchTasks(chain.id),
      fetchEcosystem(chain.id).catch((e) => ({ error: String(e) })),
    ]);
  const now = Date.now();
  return {
    chainId: chain.id,
    name: chain.name,
    currency: chain.currency,
    fetchedAt: new Date(now).toISOString(),
    endpoints: [
      `/api/market/stats?chainId=${chain.id}`,
      `/api/stats/breakdowns?chainId=${chain.id}`,
      `/api/stats/platform-time-series?chainId=${chain.id}&range={7d,30d,90d,all}`,
      `/api/stats/activity-heatmap?chainId=${chain.id}&range={30d,90d}&dimension={mode,hourOfWeek}`,
      `/api/stats/activity-feed?chainId=${chain.id}&limit=50`,
      `/api/tasks?chainId=${chain.id}&status=ALL&sort=newest` + " (paginated)",
      `/api/ecosystem/snapshot?chainId=${chain.id}&windowDays=30`,
    ],
    stats,
    breakdowns,
    series: { "7d": ts7, "30d": ts30, "90d": ts90, all: tsAll },
    heatmap: { mode: heatMode, hourOfWeek: heatHour },
    feed: feed.items || [],
    derived: deriveTasks(tasks, now),
    ecosystem: eco,
  };
}

await mkdir(OUT, { recursive: true });
const manifest = { fetchedAt: new Date().toISOString(), api: "https://api.taskmarket.dev", chains: {} };
for (const chain of CHAINS) {
  process.stderr.write(`fetching chain ${chain.id} (${chain.name})...\n`);
  const data = await fetchChain(chain);
  await writeFile(join(OUT, `${chain.key}.json`), JSON.stringify(data));
  manifest.chains[chain.key] = { chainId: chain.id, name: chain.name, currency: chain.currency, fetchedAt: data.fetchedAt, file: `${chain.key}.json` };
  process.stderr.write(`  tasks=${data.derived.taskCount} nodes=${data.ecosystem.nodes?.length ?? "?"} links=${data.ecosystem.links?.length ?? "?"}\n`);
}
await writeFile(join(OUT, "manifest.json"), JSON.stringify(manifest, null, 2));
process.stderr.write(`wrote ${CHAINS.length} chain files + manifest to ${OUT}\n`);
