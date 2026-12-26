import { test } from "node:test";
import assert from "node:assert/strict";
import { runPipeline, HumanGate } from "../src/pipeline.js";

const FIXED = () => new Date("2026-01-01T09:00:00.000Z");

const JD = `
Must have strong experience with Python and machine learning.
React experience is required.
Nice to have: Kubernetes.
`;
const EVIDENCE = [
  { id: "p1", title: "ML service", kind: "project", text: "Python machine learning service in production." },
  { id: "r1", title: "Frontend role", kind: "role", text: "Built React applications for clients." },
];

test("pipeline produces an ordered audit log with all roles", () => {
  const { auditLog } = runPipeline({ jdText: JD, evidence: EVIDENCE, now: FIXED });
  const roles = [...new Set(auditLog.map((e) => e.role))];
  assert.deepEqual(roles, ["Scout", "Blue", "Red", "Arbiter", "Human"]);
  const seqs = auditLog.map((e) => e.seq);
  assert.deepEqual(seqs, [...seqs].sort((a, b) => a - b));
  for (const entry of auditLog) assert.ok(!Number.isNaN(Date.parse(entry.at)));
});

test("pipeline is deterministic for fixed inputs and clock", () => {
  const a = runPipeline({ jdText: JD, evidence: EVIDENCE, pitch: "I am an expert.", now: FIXED });
  const b = runPipeline({ jdText: JD, evidence: EVIDENCE, pitch: "I am an expert.", now: FIXED });
  assert.deepEqual(a.auditLog, b.auditLog);
  assert.deepEqual(a.verdict, b.verdict);
  assert.deepEqual(a.objections, b.objections);
});

test("red team flags missing evidence as an objection", () => {
  const { objections } = runPipeline({ jdText: JD, evidence: EVIDENCE, now: FIXED });
  assert.ok(objections.some((o) => o.type === "missing-evidence" && o.skill === "Cloud / DevOps"));
});

test("red team flags overstated pitch claims without evidence", () => {
  const { objections } = runPipeline({
    jdText: JD, evidence: EVIDENCE,
    pitch: "I am a world-class expert with 15+ years of experience and a PhD.",
    now: FIXED,
  });
  const overstated = objections.filter((o) => o.type === "overstated-claim");
  assert.ok(overstated.length >= 2);
  assert.ok(overstated.every((o) => o.severity === "high"));
});

test("honest pitch produces no overstated-claim objections", () => {
  const { objections } = runPipeline({
    jdText: JD, evidence: EVIDENCE,
    pitch: "I built a Python machine learning service and React applications.",
    now: FIXED,
  });
  assert.equal(objections.filter((o) => o.type === "overstated-claim").length, 0);
});

test("strong fit with no high objections recommends apply", () => {
  const { verdict } = runPipeline({
    jdText: "Must have Python. React required.",
    evidence: EVIDENCE, now: FIXED,
  });
  assert.equal(verdict.recommendation, "apply");
  assert.ok(verdict.fitScore >= 70);
});

test("weak fit recommends skip", () => {
  const { verdict } = runPipeline({
    jdText: "Must have Kubernetes. Must have Swift and iOS. Must have Figma UX design.",
    evidence: EVIDENCE, now: FIXED,
  });
  assert.equal(verdict.recommendation, "skip");
});

test("empty JD yields insufficient-data verdict, not a crash", () => {
  const { verdict, auditLog } = runPipeline({ jdText: "", evidence: [], now: FIXED });
  assert.equal(verdict.recommendation, "insufficient-data");
  assert.ok(auditLog.length > 0);
});

test("human gate starts pending and approves once", () => {
  const gate = new HumanGate();
  assert.equal(gate.state, "pending");
  gate.approve("Looks good", "2026-01-01T10:00:00.000Z");
  assert.equal(gate.state, "approved");
  assert.throws(() => gate.reject(), /already approved/);
  assert.throws(() => gate.approve(), /already approved/);
});

test("human gate can reject and reset for a new decision", () => {
  const gate = new HumanGate();
  gate.reject("Gaps too large");
  assert.equal(gate.state, "rejected");
  gate.reset();
  assert.equal(gate.state, "pending");
  gate.approve();
  assert.equal(gate.state, "approved");
});

test("pipeline gate is pending after a run (nothing auto-submitted)", () => {
  const { gate } = runPipeline({ jdText: JD, evidence: EVIDENCE, now: FIXED });
  assert.equal(gate.state, "pending");
});

/* ---- Regression tests: critic round 2 ---- */

test("unassessed requirement is a high objection and caps the verdict", () => {
  const { objections, verdict } = runPipeline({
    jdText: "Must have Python and COBOL. React required.",
    evidence: EVIDENCE, now: FIXED,
  });
  const unassessed = objections.find((o) => o.type === "unassessed-requirement");
  assert.ok(unassessed);
  assert.equal(unassessed.severity, "high");
  assert.equal(unassessed.skill, "COBOL");
  assert.notEqual(verdict.recommendation, "apply");
});

test("high missing must-have forces skip even at a workable fit score", () => {
  const { verdict } = runPipeline({
    jdText: "Must have Python. Must have Kubernetes. React required. Machine learning required.",
    evidence: EVIDENCE, now: FIXED,
  });
  assert.ok(verdict.fitScore >= 65, `fit ${verdict.fitScore}`);
  assert.equal(verdict.recommendation, "skip");
});

test("apply-with-caveats only at fit >= 65", () => {
  const { verdict } = runPipeline({
    jdText: "Must have Python. Nice to have: Kubernetes. Nice to have: Figma UX design. Nice to have: GIS.",
    evidence: EVIDENCE, now: FIXED,
  });
  assert.ok(verdict.fitScore < 65, `fit ${verdict.fitScore}`);
  assert.equal(verdict.recommendation, "skip");
});

test("overstatement: 10 years (no plus) and every pattern occurrence caught", () => {
  const { objections } = runPipeline({
    jdText: "Must have Python.", evidence: EVIDENCE,
    pitch: "I have 10 years of experience. I am an expert and a guru, 100% perfect.",
    now: FIXED,
  });
  const details = objections.filter((o) => o.type === "overstated-claim").map((o) => o.detail);
  assert.ok(details.some((d) => d.includes('"10 years"')), details.join(" | "));
  assert.ok(details.some((d) => d.includes('"expert"')));
  assert.ok(details.some((d) => d.includes('"guru"')));
  assert.ok(details.some((d) => d.includes('"100%"')));
  assert.ok(details.some((d) => d.includes("an absolute claim"))); // a/an grammar
});

test("overstatement support check is token-boundary (expertise != expert)", () => {
  const { objections } = runPipeline({
    jdText: "Must have Python.",
    evidence: [{ id: "p", title: "Service", kind: "project", text: "Python expertise in production." }],
    pitch: "I am an expert.",
    now: FIXED,
  });
  assert.ok(objections.some((o) => o.type === "overstated-claim"));
});

test("HumanGate state/history are private; reset appends, never wipes", () => {
  const gate = new HumanGate();
  assert.deepEqual(Object.keys(gate), []);
  assert.throws(() => { gate.state = "approved"; }, TypeError);
  assert.equal(gate.state, "pending");
  gate.reject("no", "2026-01-01T10:00:00.000Z");
  gate.reset("retry", "2026-01-01T11:00:00.000Z");
  assert.equal(gate.state, "pending");
  assert.equal(gate.history.length, 2);
  assert.equal(gate.history[0].state, "rejected");
  assert.equal(gate.history[1].state, "pending");
  // Mutating the returned history copy does not rewrite the gate.
  gate.history.length = 0;
  assert.equal(gate.history.length, 2);
});

test("gate decisions and resets append to the pipeline audit log", () => {
  const { auditLog, gate } = runPipeline({
    jdText: "Must have Python.", evidence: EVIDENCE, now: FIXED,
  });
  const before = auditLog.length;
  gate.approve("Looks good", "2026-01-01T10:00:00.000Z");
  assert.equal(auditLog.length, before + 1);
  assert.equal(auditLog.at(-1).action, "gate-approved");
  assert.equal(auditLog.at(-1).role, "Human");
  gate.reset("Reconsider", "2026-01-01T11:00:00.000Z");
  assert.equal(auditLog.length, before + 2);
  assert.equal(auditLog.at(-1).action, "gate-reset");
  assert.deepEqual(auditLog.map((e) => e.seq),
    auditLog.map((_, i) => i + 1));
});

test("one run timestamp for all run entries; seq carries ordering", () => {
  const { auditLog } = runPipeline({ jdText: JD, evidence: EVIDENCE, now: FIXED });
  const stamps = [...new Set(auditLog.map((e) => e.at))];
  assert.deepEqual(stamps, ["2026-01-01T09:00:00.000Z"]);
});

/* ---- Regression tests: critic round 3 ---- */

test("audit log is enforced append-only: external mutation throws, gate appends work", () => {
  const { auditLog, gate } = runPipeline({
    jdText: "Must have Python.", evidence: EVIDENCE, now: FIXED,
  });
  const before = auditLog.length;
  assert.throws(() => auditLog.push({ seq: 999, role: "Human", action: "fake", detail: "x" }), TypeError);
  assert.throws(() => { auditLog[0] = { seq: 1, role: "Human", action: "fake", detail: "x" }; }, TypeError);
  assert.throws(() => auditLog.splice(0, 1), TypeError);
  assert.throws(() => { delete auditLog[0]; }, TypeError);
  // Entries themselves are frozen.
  assert.ok(Object.isFrozen(auditLog[0]));
  assert.throws(() => { auditLog[0].detail = "rewritten"; }, TypeError);
  assert.equal(auditLog.length, before);
  // Internal appends (gate decisions) still extend the same log.
  gate.approve("ok", "2026-01-01T10:00:00.000Z");
  assert.equal(auditLog.length, before + 1);
  assert.equal(auditLog.at(-1).action, "gate-approved");
  // Reading via copy is unaffected.
  const copy = [...auditLog];
  copy.length = 0;
  assert.equal(auditLog.length, before + 1);
});

test("arbiter: unknown requirement blocks apply but is not a proven gap", () => {
  // Strong known fit + one unassessed nice-to-have: apply-with-caveats,
  // with rationale explaining unknown != known missing must-have.
  const { verdict, objections } = runPipeline({
    jdText: "Must have Python. React required. Machine learning required. Nice to have: COBOL.",
    evidence: EVIDENCE, now: FIXED,
  });
  assert.ok(objections.some((o) => o.type === "unassessed-requirement" && o.skill === "COBOL"));
  assert.ok(verdict.fitScore >= 65, `fit ${verdict.fitScore}`);
  assert.equal(verdict.recommendation, "apply-with-caveats");
  assert.match(verdict.rationale, /dictionary gap, not a proven candidate gap/);
  assert.match(verdict.rationale, /verify them manually/);
});

test("arbiter: known missing must-have still forces skip (contrast with unknown)", () => {
  const { verdict } = runPipeline({
    jdText: "Must have Python. Must have Kubernetes. React required. Machine learning required.",
    evidence: EVIDENCE, now: FIXED,
  });
  assert.equal(verdict.recommendation, "skip");
  assert.match(verdict.rationale, /must-have requirement has no evidence/);
});

test("realistic JD with boilerplate words recommends apply, not skip", () => {
  const jd = `Senior AI Engineer — Berlin or London (Remote, Europe)
We are a fast-growing Startup building B2B SaaS Products for customers across the EU and MENA, with a team based in Cyprus and stakeholders in Berlin and London.
You will work with Designers and Leadership, with great Attention to detail, shipping Quarterly releases. MacBook Pro provided. Overlap with EST and CET hours required. GitHub Actions in our workflow.
Must have:
- Python
- Machine learning
- React
- SQL
Experience with Hugging Face, embeddings and vector databases is required. AI experience essential.
Nice to have:
- Docker
A/B testing and E-commerce experience is a plus. R&D mindset welcome.`;
  const evidence = [
    { id: "p1", title: "Arabic LLM toolkit", kind: "project",
      text: "Python machine learning with Hugging Face embeddings and vector databases for AI evaluation." },
    { id: "r1", title: "Full Stack Developer", kind: "role",
      text: "React frontends, SQL data analysis, GitHub Actions CI." },
    { id: "s1", title: "Skills", kind: "skill", text: "Docker, A/B testing" },
  ];
  const { verdict, objections } = runPipeline({ jdText: jd, evidence, now: FIXED });
  assert.ok(verdict.fitScore >= 90, `fit ${verdict.fitScore}`);
  assert.equal(verdict.recommendation, "apply");
  assert.ok(!objections.some((o) => o.type === "unassessed-requirement"));
});
