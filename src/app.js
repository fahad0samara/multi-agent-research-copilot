import { runPipeline } from "./pipeline.js";

const $ = (id) => document.getElementById(id);

/* Sample data — illustrative profile, labelled as sample in the UI. */
const SAMPLE_JD = `AI Engineer — Arabic NLP (Remote)

We are hiring an AI Engineer to build evaluation tooling for Arabic LLMs.

Must have strong experience with Python and machine learning.
Experience with NLP / LLMs, RAG pipelines and prompt engineering is required.
React and REST API development experience is required for our internal tools.
Data analysis with SQL is essential.
Arabic speaker preferred — you will review dialect data (Levantine, Egyptian, Gulf).
Nice to have: GIS / GeoAI or remote sensing experience.
Nice to have: Docker and Kubernetes.
Git and code review are part of our daily workflow.`;

const SAMPLE_PITCH =
  "I am a world-class expert in Arabic NLP with 15+ years of experience. " +
  "I built an Arabic LLM evaluation toolkit and shipped React dashboards " +
  "backed by Django REST APIs. Perfect fit — guaranteed results.";

const SAMPLE_EVIDENCE = [
  { id: "p1", kind: "project", title: "Arabic LLM evaluation & dialect detector",
    text: "Python toolkit scoring Levantine, Egyptian, Gulf and Maghrebi dialect markers; flags unsupported numbers and entities in LLM outputs. Arabic NLP, RAG evaluation." },
  { id: "p2", kind: "project", title: "GeoAI dashboard (Arabic GIS)",
    text: "ArcGIS-style GIS dashboard in Arabic with satellite imagery layers, built with React and data visualisation." },
  { id: "r1", kind: "role", title: "Full Stack Developer",
    text: "Shipped React and Next.js frontends, Django REST APIs and PostgreSQL backends; SQL data analysis for product metrics; Git code review daily." },
  { id: "r2", kind: "role", title: "Data Scientist / AI Engineer",
    text: "Machine learning models with scikit-learn and PyTorch; LLM fine-tuning experiments and benchmarking." },
  { id: "c1", kind: "certification", title: "AI Agent Developer Specialisation",
    text: "Multi-agent systems, prompt engineering and LLM application development." },
  { id: "c2", kind: "certification", title: "Meta Front-End Developer",
    text: "React, JavaScript, HTML, CSS and responsive design." },
  { id: "s1", kind: "skill", title: "Skills list",
    text: "Arabic, Docker, Vercel, Figma" },
];

let current = null; // last pipeline result
let revealTimer = null;
let stepState = null; // {revealed, total} while stepping through the log
let renderedAuditCount = 0; // audit entries currently in the DOM

const prefersReducedMotion = () =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Reveal one audit item: visible AND exposed to assistive tech. */
function revealItem(item) {
  item.classList.remove("pending-reveal");
  item.removeAttribute("aria-hidden");
  item.scrollIntoView({
    block: "nearest",
    behavior: prefersReducedMotion() ? "auto" : "smooth",
  });
}
function hideItem(item) {
  item.classList.add("pending-reveal");
  // Pending items must not be readable by screen readers before reveal.
  item.setAttribute("aria-hidden", "true");
}
function auditItemElement(entry, { hidden = false } = {}) {
  const item = document.createElement("li");
  item.className = `role-${entry.role}`;
  if (hidden) hideItem(item);
  const time = document.createElement("span");
  time.className = "audit-time";
  time.textContent = new Date(entry.at).toLocaleTimeString([], { hour12: false });
  const role = document.createElement("span");
  role.className = "audit-role";
  role.textContent = entry.role;
  const detail = document.createElement("span");
  detail.textContent = entry.detail;
  item.append(time, role, detail);
  return item;
}
/** Append audit entries added after render (gate decisions) to the DOM. */
function appendNewAuditEntries() {
  if (!current) return;
  const log = $("audit-log");
  while (renderedAuditCount < current.auditLog.length) {
    log.append(auditItemElement(current.auditLog[renderedAuditCount]));
    renderedAuditCount += 1;
  }
}

function renderEvidenceList() {
  const list = $("evidence-list");
  list.replaceChildren();
  for (const entry of SAMPLE_EVIDENCE) {
    const li = document.createElement("li");
    const kind = document.createElement("span");
    kind.className = `kind ${entry.kind}`;
    kind.textContent = entry.kind;
    const title = document.createElement("strong");
    title.textContent = entry.title;
    li.append(kind, title);
    list.append(li);
  }
}

function loadSamples() {
  $("jd-input").value = SAMPLE_JD;
  $("pitch-input").value = SAMPLE_PITCH;
  renderEvidenceList();
}

function setGateUI() {
  const state = current.gate.state;
  $("gate-state").textContent = state;
  const gateBox = document.querySelector(".gate");
  gateBox.className = `gate${state !== "pending" ? ` ${state}` : ""}`;
  $("approve-btn").disabled = state !== "pending";
  $("reject-btn").disabled = state !== "pending";
}

function renderResults(result, { animate = false } = {}) {
  // Reduced motion: never animate the reveal, whatever the caller asked.
  if (prefersReducedMotion()) animate = false;
  current = result;
  $("results").hidden = false;

  // Gauge: semicircle arc length ≈ π×55 ≈ 173.
  const score = result.verdict.fitScore;
  $("gauge-value").textContent = `${score}`;
  $("gauge").setAttribute("aria-label", `Weighted fit score ${score} out of 100`);
  const arc = $("gauge-arc");
  arc.style.stroke = score >= 70 ? "#067647" : score >= 50 ? "#b54708" : "#b91c1c";
  // Force reflow so the transition animates from the previous value.
  requestAnimationFrame(() => {
    arc.style.strokeDashoffset = String(173 - (173 * score) / 100);
  });

  const labels = {
    "apply": "✅ Recommendation: apply",
    "apply-with-caveats": "⚠️ Recommendation: apply, with caveats",
    "skip": "⛔ Recommendation: skip this one",
    "insufficient-data": "❓ Recommendation: insufficient data",
  };
  $("verdict-text").textContent = labels[result.verdict.recommendation] ?? result.verdict.recommendation;
  $("verdict-rationale").textContent = result.verdict.rationale;

  // Evidence board
  const board = $("evidence-board");
  board.replaceChildren();
  for (const m of result.fit.matches) {
    const card = document.createElement("article");
    const cls = m.strength >= 0.7 ? "strong" : m.strength > 0 ? "partial" : "gap";
    card.className = `board-card ${cls}`;
    const h = document.createElement("h4");
    h.textContent = m.skill;
    const meta = document.createElement("p");
    meta.textContent = `JD weight ${m.weight} · evidence strength ${m.strength}`;
    const bar = document.createElement("div");
    bar.className = "strength-bar";
    bar.setAttribute("role", "img");
    bar.setAttribute("aria-label", `${m.skill} evidence strength ${Math.round(m.strength * 100)} percent`);
    const fill = document.createElement("div");
    fill.className = "strength-fill";
    fill.style.width = `${Math.round(m.strength * 100)}%`;
    bar.append(fill);
    const ev = document.createElement("p");
    ev.textContent = m.evidence.length
      ? m.evidence.map((e) => `${e.title} (${e.kind})`).join(" · ")
      : "No evidence — gap. Do not claim this skill.";
    card.append(h, meta, bar, ev);
    board.append(card);
  }
  if (!result.fit.matches.length) {
    board.textContent = "No recognisable skill requirements found in the job description.";
  }

  // Blue strengths / Red objections
  const strengths = $("strengths");
  strengths.replaceChildren();
  if (!result.strengths.length) strengths.append(li("No strongly-evidenced skills for this JD."));
  for (const s of result.strengths) {
    strengths.append(li(`${s.skill} (${s.strength}) — ${s.evidenceTitles.join("; ")}`));
  }
  const objections = $("objections");
  objections.replaceChildren();
  if (!result.objections.length) objections.append(li("No objections. Rare and beautiful."));
  for (const o of result.objections) {
    const item = document.createElement("li");
    const sev = document.createElement("span");
    sev.className = `severity ${o.severity}`;
    sev.textContent = `${o.severity} · ${o.type} — `;
    item.append(sev, document.createTextNode(o.detail));
    objections.append(item);
  }

  // Audit log
  const log = $("audit-log");
  log.replaceChildren();
  const items = result.auditLog.map((entry) => {
    const item = auditItemElement(entry, { hidden: animate });
    log.append(item);
    return item;
  });
  renderedAuditCount = result.auditLog.length;

  clearInterval(revealTimer);
  if (animate) {
    let i = 0;
    revealTimer = setInterval(() => {
      if (i >= items.length) { clearInterval(revealTimer); return; }
      revealItem(items[i]);
      i += 1;
    }, 420);
  }

  $("gate-message").textContent = "";
  setGateUI();
  $("run-status").textContent =
    `Pipeline complete: fit ${score}/100, ${result.objections.length} objection(s), gate pending.`;
}

function li(text) {
  const item = document.createElement("li");
  item.textContent = text;
  return item;
}

function run(animate) {
  const result = runPipeline({
    jdText: $("jd-input").value,
    evidence: SAMPLE_EVIDENCE,
    pitch: $("pitch-input").value,
  });
  renderResults(result, { animate });
}

$("run-btn").addEventListener("click", () => {
  stepState = null;
  run(!prefersReducedMotion());
});
$("step-btn").addEventListener("click", () => {
  // Step-through state machine: first click runs fresh with the whole
  // log hidden (0 of N revealed); each further click reveals exactly
  // one entry; a click after completion starts a fresh run.
  clearInterval(revealTimer);
  if (!stepState || stepState.revealed >= stepState.total) {
    const result = runPipeline({
      jdText: $("jd-input").value, evidence: SAMPLE_EVIDENCE, pitch: $("pitch-input").value,
    });
    renderResults(result, { animate: false });
    const items = [...document.querySelectorAll("#audit-log li")];
    items.forEach(hideItem);
    stepState = { revealed: 0, total: items.length };
    $("run-status").textContent =
      `Step-through: 0 of ${stepState.total} audit entries revealed — click again for the next agent.`;
    return;
  }
  const items = [...document.querySelectorAll("#audit-log li")];
  revealItem(items[stepState.revealed]);
  stepState.revealed += 1;
  $("run-status").textContent = stepState.revealed >= stepState.total
    ? `Step-through complete — all ${stepState.total} audit entries revealed. Click again to restart.`
    : `Step-through: ${stepState.revealed} of ${stepState.total} audit entries revealed.`;
});
$("reset-btn").addEventListener("click", () => { stepState = null; loadSamples(); run(false); });
$("approve-btn").addEventListener("click", () => {
  if (!current) return;
  current.gate.approve("Approved in demo UI");
  appendNewAuditEntries();
  $("gate-message").textContent =
    "✅ Approved by human. In production this would release the application for submission — in this demo, nothing is sent anywhere.";
  setGateUI();
});
$("reject-btn").addEventListener("click", () => {
  if (!current) return;
  current.gate.reject("Rejected in demo UI");
  appendNewAuditEntries();
  $("gate-message").textContent =
    "⛔ Rejected by human. The audit log above shows why; fix the objections or pick a better target.";
  setGateUI();
});

loadSamples();
run(false);
