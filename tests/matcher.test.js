import { test } from "node:test";
import assert from "node:assert/strict";
import { parseJobDescription, matchProfile, analyseFit, findAliases } from "../src/matcher.js";

const JD = `
We are hiring an AI Engineer.
Must have strong experience with Python and machine learning.
Experience with React and REST APIs is required.
Arabic NLP experience is a strong plus.
Nice to have: GIS or remote sensing.
`;

const EVIDENCE = [
  { id: "p1", title: "Arabic LLM evaluation toolkit", kind: "project",
    text: "Built a Python toolkit for Arabic NLP and LLM evaluation with RAG pipelines." },
  { id: "r1", title: "Full Stack Developer", kind: "role",
    text: "Shipped React frontends and Django REST APIs backed by PostgreSQL." },
  { id: "c1", title: "Machine Learning certificate", kind: "certification",
    text: "Completed coursework in machine learning and statistics." },
  { id: "s1", title: "Skills list", kind: "skill", text: "GIS, QGIS" },
];

test("parseJobDescription extracts required skills", () => {
  const reqs = parseJobDescription(JD);
  const skills = reqs.map((r) => r.skill);
  assert.ok(skills.includes("Python"));
  assert.ok(skills.includes("Machine Learning"));
  assert.ok(skills.includes("React"));
  assert.ok(skills.includes("NLP / LLMs"));
  assert.ok(skills.includes("GIS / GeoAI"));
});

test("must-have skills weigh more than nice-to-have skills", () => {
  const reqs = parseJobDescription(JD);
  const python = reqs.find((r) => r.skill === "Python");
  const gis = reqs.find((r) => r.skill === "GIS / GeoAI");
  assert.ok(python.weight > gis.weight, `${python.weight} > ${gis.weight}`);
});

test("empty JD parses to no requirements", () => {
  assert.deepEqual(parseJobDescription(""), []);
  assert.deepEqual(parseJobDescription("   "), []);
  assert.deepEqual(parseJobDescription(null), []);
});

test("alias matching respects word boundaries", () => {
  assert.deepEqual(findAliases("I write HTML daily", ["ml"]), []);
  assert.deepEqual(findAliases("reaction time", ["react"]), []);
  assert.ok(findAliases("Built with React and node.js", ["react", "node.js"]).length === 2);
});

test("shipped project evidence gives full strength", () => {
  const { matches } = analyseFit(JD, EVIDENCE);
  const nlp = matches.find((m) => m.skill === "NLP / LLMs");
  assert.equal(nlp.strength, 1);
  assert.ok(nlp.evidence.some((e) => e.id === "p1"));
});

test("bare skill-list evidence is partial, not full", () => {
  const { matches, partial } = analyseFit(JD, EVIDENCE);
  const gis = matches.find((m) => m.skill === "GIS / GeoAI");
  assert.ok(gis.strength < 0.7);
  assert.ok(partial.some((p) => p.skill === "GIS / GeoAI"));
});

test("unmatched requirement becomes a gap with strength 0", () => {
  const { gaps, matches } = analyseFit("Must know Kubernetes and Docker.", EVIDENCE);
  assert.ok(gaps.some((g) => g.skill === "Cloud / DevOps"));
  assert.equal(matches[0].strength, 0);
});

test("fit score is 100 for a perfect match and 0 with no evidence", () => {
  const perfect = analyseFit("Python required.", [
    { id: "x", title: "Python project", kind: "project", text: "Python service" },
  ]);
  assert.equal(perfect.fitScore, 100);
  const none = analyseFit("Python required.", []);
  assert.equal(none.fitScore, 0);
});

test("matchProfile with no requirements scores 0 without throwing", () => {
  const r = matchProfile([], EVIDENCE);
  assert.equal(r.fitScore, 0);
  assert.deepEqual(r.gaps, []);
});

/* ---- Regression tests: critic round 2 ---- */

test("dictionary covers Rust, Java, Go, C++ as known skills", () => {
  const reqs = parseJobDescription("Must have Rust, Java, Go and C++ experience.");
  const skills = reqs.map((r) => r.skill);
  for (const s of ["Rust", "Java", "Go", "C++"]) assert.ok(skills.includes(s), s);
  assert.ok(reqs.every((r) => !r.unknown));
});

test("unknown requirement terms surface as unassessed, not silently dropped", () => {
  const { requirements, unassessedRequirements, gaps } =
    analyseFit("Must have experience with COBOL and Zig.", EVIDENCE);
  const unknown = requirements.filter((r) => r.unknown).map((r) => r.skill);
  assert.ok(unknown.includes("COBOL"));
  assert.ok(unknown.includes("Zig"));
  assert.equal(unassessedRequirements.length, 2);
  assert.ok(gaps.every((g) => g.unknown));
});

test("tech-shaped unknown (WebAssembly) is flagged in a requirement clause", () => {
  const reqs = parseJobDescription("Experience with WebAssembly is required.");
  assert.ok(reqs.some((r) => r.skill === "WebAssembly" && r.unknown));
});

test("negated requirements are suppressed (No Python required / not needed)", () => {
  const a = parseJobDescription("No Python required. Must have React.");
  assert.ok(!a.some((r) => r.skill === "Python"));
  assert.ok(a.some((r) => r.skill === "React"));
  const b = parseJobDescription("Python not needed. React required.");
  assert.ok(!b.some((r) => r.skill === "Python"));
  const c = parseJobDescription("We do not require Python. Must have SQL.");
  assert.ok(!c.some((r) => r.skill === "Python"));
  assert.ok(c.some((r) => r.skill === "SQL"));
});

test("dropped aliases: bilingual / swift / published no longer match", () => {
  assert.ok(!parseJobDescription("Bilingual candidate required.")
    .some((r) => r.skill === "Arabic Language"));
  const swift = analyseFit("Must have Android experience.", [
    { id: "s", title: "Skills", kind: "skill", text: "Swift" },
  ]);
  assert.equal(swift.matches.find((m) => m.skill === "Mobile Development").strength, 0);
  const published = analyseFit("Research experience required.", [
    { id: "s", title: "Skills", kind: "skill", text: "published papers" },
  ]);
  assert.equal(published.matches.find((m) => m.skill === "Research").strength, 0);
});

test("longest-match: React Native evidence does not satisfy React", () => {
  const { matches } = analyseFit("Must have React experience.", [
    { id: "p", title: "Mobile app", kind: "project", text: "React Native mobile app" },
  ]);
  assert.equal(matches.find((m) => m.skill === "React").strength, 0);
  const jd = parseJobDescription("Must have React Native experience.");
  assert.ok(jd.some((r) => r.skill === "React Native"));
  assert.ok(!jd.some((r) => r.skill === "React"));
});

test("longest-match: Arabic NLP is not double-counted as Arabic Language", () => {
  const jd = parseJobDescription("Arabic NLP experience is required.");
  assert.ok(jd.some((r) => r.skill === "NLP / LLMs"));
  assert.ok(!jd.some((r) => r.skill === "Arabic Language"));
});

test("evidence dedupe: 13 copies of a bare skill claim stay at 0.4", () => {
  const copies = Array.from({ length: 13 }, (_, i) => ({
    id: `s${i}`, title: "Skills list", kind: "skill", text: "Python",
  }));
  const { matches } = analyseFit("Python required.", copies);
  const python = matches.find((m) => m.skill === "Python");
  assert.equal(python.evidence.length, 1);
  assert.equal(python.strength, 0.4);
});

test("corroboration caps below the next tier (13 distinct bare claims < 0.6)", () => {
  const entries = Array.from({ length: 13 }, (_, i) => ({
    id: `s${i}`, title: `Skills ${i}`, kind: "skill",
    text: `Python skill entry number ${i}`,
  }));
  const { matches, partial } = analyseFit("Python required.", entries);
  const python = matches.find((m) => m.skill === "Python");
  assert.ok(python.strength < 0.6, `strength ${python.strength}`);
  assert.ok(python.strength < 1);
  assert.ok(partial.some((p) => p.skill === "Python"));
});

test("aliases api/apis/python3/mlops and version suffixes match", () => {
  const reqs = parseJobDescription("Must have APIs and python3 and MLOps experience.");
  const skills = reqs.map((r) => r.skill);
  assert.ok(skills.includes("APIs / Backend"));
  assert.ok(skills.includes("Python"));
  assert.ok(skills.includes("Machine Learning"));
  const versions = parseJobDescription("Must have Python 3.11 and React 18.");
  assert.ok(versions.some((r) => r.skill === "Python"));
  assert.ok(versions.some((r) => r.skill === "React"));
});

test("clause splitting: must vs nice cues apply per clause", () => {
  const reqs = parseJobDescription("Must have Python, React is a nice to have.");
  const python = reqs.find((r) => r.skill === "Python");
  const react = reqs.find((r) => r.skill === "React");
  assert.equal(python.weight, 1.5);
  assert.equal(react.weight, 0.6);
  const list = parseJobDescription("Python, React, and SQL required.");
  assert.ok(list.every((r) => r.weight === 1.5));
});

/* ---- Regression tests: critic round 3 ---- */

test("unknown-skill false positives: geography/business words are not requirements", () => {
  const words = [
    "Berlin", "London", "Europe", "Stakeholders", "Designers", "Startup",
    "Leadership", "Attention", "Products", "Quarterly", "Cyprus", "B2B",
    "SaaS", "EST", "CET", "EU", "MENA", "MacBook", "Pro", "Actions",
  ];
  const jd = "Must have strong experience. " +
    words.map((w) => `Experience in ${w} required.`).join(" ");
  assert.deepEqual(parseJobDescription(jd), []);
  // Also in realistic prose positions.
  const prose = parseJobDescription(
    "Based in Berlin or London, serving Europe and MENA from Cyprus. " +
    "You will partner with Stakeholders and Designers at our Startup, " +
    "show Leadership and Attention to detail, ship Quarterly Products, " +
    "overlap EST and CET hours in the EU, B2B SaaS experience, MacBook Pro provided, GitHub Actions workflow."
  );
  const unknown = prose.filter((r) => r.unknown).map((r) => r.skill);
  assert.deepEqual(unknown, []);
  for (const w of words) assert.ok(!prose.some((r) => r.skill === w), w);
});

test("single letters are excluded: A/B testing, E-commerce, R&D", () => {
  const reqs = parseJobDescription(
    "Must have experience with A/B testing and E-commerce. R&D mindset required."
  );
  for (const letter of ["A", "B", "E", "R", "D", "C"]) {
    assert.ok(!reqs.some((r) => r.skill === letter), letter);
  }
  // A/B testing itself is a known skill, as one term.
  assert.ok(reqs.some((r) => r.skill === "A/B Testing" && !r.unknown));
});

test("realistic JD scores ~93 and is not a skip (no unknown false positives)", () => {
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
  const fit = analyseFit(jd, evidence);
  assert.deepEqual(fit.unassessedRequirements, []);
  assert.ok(fit.fitScore >= 90 && fit.fitScore <= 96, `fit ${fit.fitScore}`);
});

test("Hugging Face is one known term, not two unknowns", () => {
  const reqs = parseJobDescription("Must have Hugging Face experience.");
  assert.ok(reqs.some((r) => r.skill === "Hugging Face" && !r.unknown));
  assert.ok(!reqs.some((r) => r.unknown));
});

test("evidence-side negation: removed/migrated-away skills do not satisfy", () => {
  const removed = analyseFit("Must have Python.", [
    { id: "p", title: "Platform", kind: "project",
      text: "Removed Python entirely; no Python in production." },
  ]);
  assert.equal(removed.matches.find((m) => m.skill === "Python").strength, 0);
  const migrated = analyseFit("Must have React.", [
    { id: "p", title: "Frontend", kind: "project",
      text: "Migrated away from React to Vue last year." },
  ]);
  assert.equal(migrated.matches.find((m) => m.skill === "React").strength, 0);
  // A positive mention in the same entry still counts.
  const mixed = analyseFit("Must have Python.", [
    { id: "p", title: "Platform", kind: "project",
      text: "Removed legacy code and built a Python service in production." },
  ]);
  assert.equal(mixed.matches.find((m) => m.skill === "Python").strength, 1);
});

test("negation scope: not only / without doubt keep requirements", () => {
  const a = parseJobDescription("Not only Python but also React required.");
  assert.ok(a.some((r) => r.skill === "Python"));
  assert.ok(a.some((r) => r.skill === "React"));
  const b = parseJobDescription("Without doubt Python required.");
  assert.ok(b.some((r) => r.skill === "Python"));
});

test("negation scope: coordinated list and contractions drop requirements", () => {
  const a = parseJobDescription("Python and React are not required. SQL required.");
  assert.ok(!a.some((r) => r.skill === "Python"));
  assert.ok(!a.some((r) => r.skill === "React"));
  assert.ok(a.some((r) => r.skill === "SQL"));
  const b = parseJobDescription("Python isn't required. React required.");
  assert.ok(!b.some((r) => r.skill === "Python"));
  assert.ok(b.some((r) => r.skill === "React"));
  const c = parseJobDescription("Python, React and SQL are not required. Docker required.");
  for (const s of ["Python", "React", "SQL"]) {
    assert.ok(!c.some((r) => r.skill === s), s);
  }
});

test("negation scope: except / instead-of exclude only the named skill", () => {
  const a = parseJobDescription("All skills required except Python. React and SQL required.");
  assert.ok(!a.some((r) => r.skill === "Python"));
  assert.ok(a.some((r) => r.skill === "React"));
  const b = parseJobDescription("Experience with React instead of Python required.");
  assert.ok(b.some((r) => r.skill === "React"));
  assert.ok(!b.some((r) => r.skill === "Python"));
  const c = parseJobDescription("Python not required but React is required.");
  assert.ok(!c.some((r) => r.skill === "Python"));
  assert.ok(c.some((r) => r.skill === "React"));
});

test("heading cue propagation: Must have list outweighs Nice to have list", () => {
  const reqs = parseJobDescription(
    "Must have:\n- Python\n- React\nNice to have:\n- Docker"
  );
  const python = reqs.find((r) => r.skill === "Python");
  const react = reqs.find((r) => r.skill === "React");
  const docker = reqs.find((r) => r.skill === "Cloud / DevOps");
  assert.equal(python.weight, 1.5);
  assert.equal(react.weight, 1.5);
  assert.equal(docker.weight, 0.6);
  assert.ok(python.weight > docker.weight);
  // Bare lines (no bullets) under headings inherit too.
  const bare = parseJobDescription("Must have:\nPython\nReact\nNice to have:\nDocker");
  assert.equal(bare.find((r) => r.skill === "Python").weight, 1.5);
  assert.equal(bare.find((r) => r.skill === "Cloud / DevOps").weight, 0.6);
  // Unknown terms in a must-have list surface as unassessed.
  const unknown = parseJobDescription("Must have:\n- Python\n- Zig");
  assert.ok(unknown.some((r) => r.skill === "Zig" && r.unknown && r.weight === 1.5));
});

test("case-sensitive aliases at sentence start do not create requirements", () => {
  const reqs = parseJobDescription(
    "Go to market with our new product. Swift delivery is our promise. " +
    "C-level executives will interview you. This Spring we are hiring."
  );
  for (const s of ["Go", "Swift", "C", "Java"]) {
    assert.ok(!reqs.some((r) => r.skill === s), s);
  }
  // Genuine uses still parse.
  const real = parseJobDescription(
    "Must have Go experience. Swift development required. Spring Boot experience essential."
  );
  for (const s of ["Go", "Swift", "Java"]) {
    assert.ok(real.some((r) => r.skill === s), s);
  }
});

test("AI/ML dictionary entries parse as known requirements", () => {
  const reqs = parseJobDescription(
    "AI experience required. Must have computer vision and data science. " +
    "Fine-tuning, embeddings, vector databases and speech recognition experience essential."
  );
  for (const s of [
    "Artificial Intelligence", "Computer Vision", "Data Science",
    "Fine-Tuning", "Embeddings", "Vector Databases", "Speech Recognition",
  ]) {
    assert.ok(reqs.some((r) => r.skill === s && !r.unknown), s);
  }
  assert.ok(!reqs.some((r) => r.unknown), JSON.stringify(reqs));
});

test("known-word components do not suppress unknown flagging (Vector alone)", () => {
  const reqs = parseJobDescription("Must have Vector experience.");
  assert.ok(reqs.some((r) => r.skill === "Vector" && r.unknown));
  // …while the full known phrase is a known requirement, not unknown.
  const full = parseJobDescription("Must have vector databases experience.");
  assert.ok(full.some((r) => r.skill === "Vector Databases" && !r.unknown));
  assert.ok(!full.some((r) => r.unknown));
});
