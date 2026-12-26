/**
 * pipeline.js — Simulated multi-agent research pipeline with audit trail.
 *
 * Four deterministic "agents" review a candidate↔job fit:
 *   Scout   — parses the JD into weighted skill requirements, including
 *             unknown requirement-like terms it cannot assess.
 *   Blue    — builds the strongest honest case from profile evidence.
 *   Red     — attacks the case: missing evidence, weak (bare-claim)
 *             evidence, unassessed requirements, and overstated claims
 *             in a draft pitch.
 *   Arbiter — weighs Blue vs Red and issues a verdict + recommendation.
 * A human gate (pending → approved/rejected) sits after the Arbiter:
 * nothing is "sent" without a person approving. The gate is a small
 * explicit state machine with private state; illegal transitions throw.
 * Gate decisions and resets are appended to the same audit log — the
 * log is append-only, reset never wipes history. Append-only is
 * enforced, not just promised: entries are frozen and the returned
 * array is a proxy that throws on any external mutation (push, splice,
 * index assignment, delete); only the pipeline's internal append —
 * including later gate decisions — can extend it.
 *
 * Deterministic by design: same inputs + same clock => same audit log.
 * All entries from one run share a single run timestamp; ordering is by
 * sequence number. The clock is injectable for tests.
 */

import { analyseFit } from "./matcher.js";

export const ROLES = ["Scout", "Blue", "Red", "Arbiter", "Human"];

const OVERSTATEMENT_PATTERNS = [
  { pattern: /\b(expert|world[- ]class|guru|ninja|rockstar)\b/gi, label: "superlative self-label" },
  // "10 years" counts, not only "10+ years"; also "a decade".
  { pattern: /\b(1\d|2\d|3\d)\+?\s*(years|yrs)\b/gi, label: "very long experience claim" },
  { pattern: /\b(a|one|two|three)\s+decades?\b/gi, label: "very long experience claim" },
  { pattern: /\b(led|managed)\s+(a\s+)?(team of\s+)?\d{2,}\b/gi, label: "large team leadership claim" },
  // No trailing \b: "100%" ends in a non-word character, so \b after it
  // would never match before a space.
  { pattern: /\b(100%|perfect|flawless|guaranteed)(?![A-Za-z])/gi, label: "absolute claim" },
  { pattern: /\b(phd|doctorate|professor)\b/gi, label: "academic title claim" },
];

function articleFor(label) {
  return /^[aeiou]/i.test(label) ? "an" : "a";
}

/** Token-boundary search: "expert" in evidence "expertise" does not count. */
function evidenceSupports(evidenceText, claim) {
  const escaped = claim.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`, "i").test(evidenceText);
}

/**
 * Human approval gate state machine. State and history are private
 * (#fields): outside code can read them via getters (history is a copy)
 * but cannot assign gate.state or rewrite history. Reset appends a
 * history entry; it never wipes the record of earlier decisions.
 */
export class HumanGate {
  #state = "pending"; // pending | approved | rejected
  #history = [];
  #onDecision = null;

  constructor({ onDecision = null } = {}) {
    this.#onDecision = onDecision;
  }

  get state() {
    return this.#state;
  }
  get history() {
    return this.#history.map((entry) => ({ ...entry }));
  }

  #record(state, note, at) {
    const entry = { state, note: note ?? "", at };
    this.#history.push(entry);
    if (this.#onDecision) this.#onDecision({ ...entry });
    return this.#state;
  }
  #transition(next, note, at) {
    if (this.#state !== "pending") {
      throw new Error(`Human gate already ${this.#state}; cannot become ${next}. Reset to re-decide.`);
    }
    this.#state = next;
    return this.#record(next, note, at);
  }
  approve(note = "", at = new Date().toISOString()) {
    return this.#transition("approved", note, at);
  }
  reject(note = "", at = new Date().toISOString()) {
    return this.#transition("rejected", note, at);
  }
  reset(note = "", at = new Date().toISOString()) {
    this.#state = "pending";
    return this.#record("pending", note || "Gate reset for a new decision.", at);
  }
}

/**
 * Run the full pipeline.
 * @param {{jdText:string, evidence:object[], pitch?:string,
 *          now?:() => Date}} input
 * @returns {{fit:object, auditLog:object[], objections:object[],
 *   strengths:object[], verdict:object, gate:HumanGate}}
 * The audit log is append-only, enforced by a proxy over the internal
 * array plus frozen entries: gate approve/reject/reset append further
 * Human entries (visible through the returned array), but callers
 * cannot push, splice, assign or delete entries themselves.
 */
export function runPipeline({ jdText, evidence, pitch = "", now = () => new Date() } = {}) {
  const rawAuditLog = [];
  const auditLog = new Proxy(rawAuditLog, {
    set() { throw new TypeError("Audit log is append-only: entries cannot be added or changed externally."); },
    deleteProperty() { throw new TypeError("Audit log is append-only: entries cannot be deleted."); },
    defineProperty() { throw new TypeError("Audit log is append-only: entries cannot be redefined."); },
    setPrototypeOf() { throw new TypeError("Audit log is append-only."); },
  });
  let seq = 0;
  // One run timestamp for every entry; seq carries the ordering.
  const runAt = now().toISOString();
  const log = (role, action, detail, at = runAt) => {
    seq += 1;
    rawAuditLog.push(Object.freeze({ seq, at, role, action, detail }));
  };

  const fit = analyseFit(jdText ?? "", evidence ?? []);

  /* ---- Scout ------------------------------------------------------------ */
  if (!String(jdText ?? "").trim()) {
    log("Scout", "parse-jd", "Job description was empty — no requirements extracted.");
  } else {
    log(
      "Scout", "parse-jd",
      `Extracted ${fit.requirements.length} required skill(s): ` +
        (fit.requirements.map((r) => `${r.skill} (w=${r.weight}${r.unknown ? ", unknown" : ""})`).join(", ") || "none recognised")
    );
  }
  log("Scout", "load-evidence",
    `Loaded ${(evidence ?? []).length} profile evidence entr${(evidence ?? []).length === 1 ? "y" : "ies"} for matching.`);

  /* ---- Blue ------------------------------------------------------------- */
  const strengths = fit.matches
    .filter((m) => m.strength >= 0.7)
    .map((m) => ({
      skill: m.skill,
      strength: m.strength,
      evidenceTitles: m.evidence.map((e) => e.title),
    }));
  for (const s of strengths) {
    log("Blue", "claim-strength",
      `${s.skill}: strength ${s.strength} backed by ${s.evidenceTitles.join("; ")}.`);
  }
  if (!strengths.length) {
    log("Blue", "claim-strength", "No strongly-evidenced skills found for this JD.");
  }
  log("Blue", "fit-score", `Weighted fit score: ${fit.fitScore}/100.`);

  /* ---- Red -------------------------------------------------------------- */
  const objections = [];
  for (const gap of fit.gaps) {
    const objection = gap.unknown
      ? {
          type: "unassessed-requirement", severity: "high",
          skill: gap.skill,
          detail: `JD requires "${gap.skill}" (weight ${gap.weight}), which is not in the skill dictionary and has no matching profile evidence. This requirement is unassessed — verify it manually before applying; do not assume it is covered.`,
        }
      : {
          type: "missing-evidence", severity: gap.weight >= 1.5 ? "high" : "medium",
          skill: gap.skill,
          detail: `JD requires ${gap.skill} (weight ${gap.weight}) but no profile evidence mentions it. Do not claim it.`,
        };
    objections.push(objection);
    log("Red", "objection", objection.detail);
  }
  for (const p of fit.partial) {
    const objection = {
      type: "weak-evidence", severity: "medium", skill: p.skill,
      detail: `${p.skill} is only weakly evidenced (strength ${p.strength} — certification or bare skill claim). Needs a shipped example before leading with it.`,
    };
    objections.push(objection);
    log("Red", "objection", objection.detail);
  }
  // Overstated claims in the draft pitch, checked against evidence text.
  // Every occurrence of every pattern is checked (not just the first
  // match per pattern), with token-boundary support checks.
  const evidenceText = (evidence ?? []).map((e) => `${e.title} ${e.text}`).join(" ").toLowerCase();
  const seenClaims = new Set();
  for (const { pattern, label } of OVERSTATEMENT_PATTERNS) {
    for (const m of String(pitch ?? "").matchAll(pattern)) {
      const claim = m[0];
      const key = `${label}:${claim.toLowerCase()}`;
      if (seenClaims.has(key)) continue;
      seenClaims.add(key);
      if (!evidenceSupports(evidenceText, claim)) {
        const objection = {
          type: "overstated-claim", severity: "high", skill: null,
          detail: `Pitch contains ${articleFor(label)} ${label} ("${claim}") with no supporting evidence entry. Remove or substantiate.`,
        };
        objections.push(objection);
        log("Red", "objection", objection.detail);
      }
    }
  }
  if (!objections.length) {
    log("Red", "objection", "No objections: every requirement has solid evidence and the pitch makes no unsupported claims.");
  }

  /* ---- Arbiter ------------------------------------------------------------ */
  const highObjections = objections.filter((o) => o.severity === "high").length;
  // Arbiter policy — known gaps vs unknown (unassessed) requirements
  // are deliberately treated differently:
  //  - A *known* must-have with no evidence is a proven candidate gap:
  //    it forces "skip" regardless of fit score.
  //  - An *unknown* requirement (dictionary cannot assess it, e.g.
  //    COBOL) is a proven dictionary gap, not a proven candidate gap:
  //    it blocks a clean "apply" (high-severity objection) and must be
  //    verified manually, but at fit >=65 the verdict may still be
  //    "apply-with-caveats"; below 65 it contributes to "skip".
  const highMissingMustHave = objections.some(
    (o) => o.type === "missing-evidence" && o.severity === "high"
  );
  const hasUnassessed = objections.some((o) => o.type === "unassessed-requirement");
  let recommendation;
  if (fit.requirements.length === 0) recommendation = "insufficient-data";
  else if (highMissingMustHave) recommendation = "skip";
  else if (fit.fitScore >= 70 && highObjections === 0) recommendation = "apply";
  else if (fit.fitScore >= 65) recommendation = "apply-with-caveats";
  else recommendation = "skip";

  const verdict = {
    fitScore: fit.fitScore,
    recommendation,
    rationale:
      recommendation === "apply"
        ? `Fit ${fit.fitScore}/100 with ${strengths.length} strongly-evidenced skill(s) and no high-severity objections.`
        : recommendation === "apply-with-caveats"
          ? `Fit ${fit.fitScore}/100 is workable, but ${objections.length} objection(s) (${highObjections} high) must be addressed honestly in the application.` +
            (hasUnassessed
              ? " Unassessed requirement(s) are a dictionary gap, not a proven candidate gap — verify them manually before applying; unlike a known missing must-have, they do not force a skip at this fit."
              : "")
          : recommendation === "skip" && highMissingMustHave
            ? `A must-have requirement has no evidence at all, so this is a skip regardless of the ${fit.fitScore}/100 fit score. Better targets exist.`
            : recommendation === "skip" && hasUnassessed
              ? `Fit ${fit.fitScore}/100 with unassessed requirement(s) the dictionary cannot judge. Verify those manually; on current evidence this is a skip.`
              : recommendation === "skip"
                ? `Fit ${fit.fitScore}/100 is too low; ${fit.gaps.length} required skill(s) have no evidence. Better targets exist.`
                : "No recognisable skill requirements in the JD — cannot judge fit.",
  };
  log("Arbiter", "verdict", `${recommendation}: ${verdict.rationale}`);

  const gate = new HumanGate({
    onDecision: (entry) => {
      const action = entry.state === "pending" ? "gate-reset" : `gate-${entry.state}`;
      log("Human", action,
        entry.state === "pending"
          ? `Human gate reset to pending.${entry.note ? ` Note: ${entry.note}` : ""}`
          : `Human gate ${entry.state}.${entry.note ? ` Note: ${entry.note}` : ""}`,
        entry.at);
    },
  });
  log("Human", "gate-pending", "Awaiting human approval. Nothing is submitted automatically.");

  return { fit, auditLog, objections, strengths, verdict, gate };
}
