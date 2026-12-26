# Multi-Agent Job-Fit Research Copilot (simulated agents)

A deterministic **Scout → Blue → Red → Arbiter → Human gate** pipeline
that reviews a job application before a person ever sees it. Vanilla
JavaScript, **zero dependencies, no LLM calls, no build step** — the
agents are simulated with transparent rules so every decision is
reproducible and auditable.

> **Honest framing:** the agents are rule-based simulations. The
> transferable engineering is the architecture — role separation,
> adversarial review, an append-only audit log, and a human approval gate
> as an explicit state machine. In production, LLM calls would slot in
> behind the same interfaces.

**Fonts / network (honest trade-off):** the only network requests this page makes are to Google Fonts (`fonts.googleapis.com` stylesheet + `fonts.gstatic.com` woff2 for Inter / IBM Plex Sans Arabic / mono). That is allowed explicitly by the amended CSP in `index.html` (`style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com`); everything else is `default-src 'self'` — no API calls, no analytics, no CDN scripts. Self-hosting subset woff2 would remove even that request and is the preferred follow-up (design-system §3 option 1). If fonts fail to load, the system font stack is used.

## The pipeline

| Stage | Role | What it does |
|---|---|---|
| 🔭 Scout | Research | Parses the job description into weighted skill requirements (“must have” > “nice to have”) using a curated skill dictionary with aliases. |
| 🔵 Blue | Advocate | Builds the strongest *honest* case: matches requirements against profile evidence, weighted by evidence kind — shipped project (1.0) > role (0.9) > certification (0.6) > bare skill claim (0.4). |
| 🔴 Red | Adversary | Attacks the case: requirements with **missing evidence**, **weakly-evidenced** skills, and **overstated pitch claims** (“world-class expert”, “15+ years”, “PhD”) that no evidence entry supports. |
| ⚖️ Arbiter | Judge | Weighs fit score + objection severity → `apply` / `apply-with-caveats` / `skip` / `insufficient-data`, with a written rationale. |
| 🧑 Human gate | Owner | `pending → approved/rejected` state machine. Illegal transitions throw. **Nothing is ever auto-submitted.** |

Every stage appends timestamped entries to an **audit log**, so any
verdict can be replayed and explained line by line. Append-only is
enforced (frozen entries; the returned array throws on external
mutation), not just promised — only pipeline/gate appends extend it.

## Screenshot description

A dark-blue header shows the five pipeline stages as pills. Below, an
inputs card holds the sample job description, a deliberately over-claiming
draft pitch, and the sample profile evidence list (projects, roles,
certifications, skills — labelled as sample data). Running the pipeline
reveals the Arbiter verdict card: a semicircular fit gauge, the
recommendation and rationale, and the dashed human-gate box with
Approve/Reject buttons. Underneath: an evidence board (one card per
required skill, colour-coded strong/partial/gap with strength bars),
Blue strengths vs Red objections side by side, and the colour-coded audit
log, which can be animated or stepped through entry by entry.

## Architecture

```
index.html          page structure and accessible controls
styles.css          responsive layout, focus states, reduced-motion support
src/matcher.js      skill dictionary, JD parsing, evidence-weighted matching
src/pipeline.js     Scout/Blue/Red/Arbiter orchestration, audit log,
                    HumanGate state machine (injectable clock)
src/app.js          DOM wiring: run / step-through, gauge, gate buttons
tests/              Node built-in test runner suites (55 tests)
.github/workflows/  CI (node --test) + GitHub Pages deploy
```

`matcher.js` and `pipeline.js` are pure and DOM-free. The pipeline takes
an injectable clock, so tests assert exact audit-log determinism: same
inputs + same clock ⇒ identical log, verdict and objections.

## Run it

Serve it statically (the page uses ES modules, which browsers refuse to
load from `file://` — opening `index.html` directly will not work):

```bash
npm start          # python3 -m http.server 8000, then visit localhost:8000
```

Try it: edit the job description or the draft pitch (the profile
evidence list is fixed sample data) — remove the pitch superlatives and
watch Red's high-severity objections disappear; add a must-have skill
the dictionary does not know (e.g. COBOL) and watch it surface as an
unassessed requirement that caps the verdict. Then approve or reject at
the human gate; the decision is appended to the audit log.

## Test it

Requires Node ≥ 20. No install step (zero dependencies):

```bash
node --test        # or: npm test
```

The tests cover JD parsing and weighting, word-boundary alias matching
(`ml` must not fire inside `html`), evidence-strength rules, gaps and
partials, fit-score bounds, audit-log ordering and determinism, Red-team
objections (missing / weak / overstated), Arbiter recommendations, and
human-gate transitions including illegal-transition errors.

## Limitations

- **Simulated agents:** rules, not models. The dictionary misses synonyms
  it doesn't know, and evidence *depth* is approximated by kind rather
  than judged semantically. Requirement terms outside the dictionary
  (Rust/Java/Go/C++/AI/Hugging Face and many more are in it; COBOL, Zig,
  WebAssembly are not) are flagged as **unassessed requirements** when
  tech-shaped or in a skill-governed position — a large stoplist keeps
  geography/business boilerplate (Berlin, Stakeholders, Quarterly,
  B2B, SaaS, EST, EU, MENA, MacBook Pro…) and single letters (A/B
  testing, E-commerce, R&D) from becoming requirements. An unknown
  skill written in lowercase still cannot be detected, and negation /
  clause / heading cues are heuristics, not parsing.
- **Arbiter policy:** a *known* must-have with no evidence is a proven
  candidate gap and forces `skip`. An *unknown* (unassessed) requirement
  is a dictionary gap, not a proven candidate gap: it blocks a clean
  `apply` and must be verified manually, but at fit ≥65 the verdict can
  still be `apply-with-caveats`. Negated evidence ("Removed Python
  entirely", "Migrated away from React") never satisfies a requirement.
- **Fit score is triage, not truth.** It ranks where to spend human
  attention; the human gate exists precisely because the score must not
  act on its own.
- Sample profile/JD data is illustrative: the profile is modelled on the
  author's public projects and contains no private personal data. The
  demo sends nothing anywhere; the audit log lives only in page memory
  (append-only within a run, including gate decisions and resets).

## Licence

MIT © Fahad Samara — see [LICENSE](LICENSE).
