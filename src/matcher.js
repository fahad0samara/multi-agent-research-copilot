/**
 * matcher.js — Deterministic job-description ↔ profile-evidence matching.
 *
 * A curated skill dictionary maps canonical skills to aliases. We parse a
 * job description (JD) for required skills, then match each requirement
 * against profile evidence entries (projects, roles, certifications).
 * Evidence strength depends on where/how the skill is evidenced:
 * shipped project > work role > certification > bare skill list mention.
 *
 * Hardening (each rule has a regression test):
 * - Longest-match suppression across ALL skills: "React Native" evidence
 *   does not also count as "React", and "Arabic NLP" is not double-counted
 *   as NLP + Arabic Language.
 * - Negated requirements are suppressed, scope-aware: "No Python
 *   required", "Python and React are not required" (both dropped) and
 *   "except Python" create no requirement, while "Not only Python but
 *   also React required" and "Without doubt Python required" keep
 *   theirs. Negated *evidence* ("Removed Python entirely", "Migrated
 *   away from React") likewise does not satisfy a requirement.
 * - Clauses (comma/semicolon separated) carry their own must/nice cues:
 *   "Must have Python, React is a nice to have" weights them differently.
 *   Heading cues propagate to following list items ("Must have:\n-
 *   Python\n- React\nNice to have:\n- Docker").
 * - Unknown requirement-like terms (COBOL, Zig, WebAssembly) are
 *   surfaced as `unknown: true` requirements so the pipeline can flag
 *   them as unassessed instead of silently ignoring a must-have. They
 *   must be tech-shaped or in a skill-governed position, and a large
 *   stoplist keeps geography / business boilerplate (Berlin, London,
 *   Stakeholders, Quarterly, B2B, SaaS, EST, EU, MENA, MacBook Pro…)
 *   from becoming requirements. Single letters never count (A/B
 *   testing, E-commerce, R&D). Lowercase unknown skills cannot be
 *   detected this way — a stated limitation.
 * - Ambiguous aliases are context-guarded: "Go to market", "Swift
 *   delivery", "C-level" and "this Spring" create no requirements,
 *   while "AI experience" parses via the AI/ML dictionary entries.
 * - Evidence is deduplicated (same id or same normalised text counts
 *   once) and corroboration is capped below the next evidence tier, so
 *   13 copies of a bare skill claim never reach strength 1.0.
 * - Version suffixes match: Python 3.11 / python3, React 18, Node 20.
 *
 * No LLM calls: every point of the fit score is traceable to a matched
 * alias in a named evidence entry.
 */

/** Canonical skill -> aliases (lowercase). Order matters only for display. */
export const SKILL_DICTIONARY = {
  "Python": ["python", "python3", "django", "flask", "fastapi", "pandas", "numpy"],
  "JavaScript": ["javascript", "js", "es6", "node.js", "nodejs", "node"],
  "TypeScript": ["typescript"],
  "React": ["react", "react.js", "reactjs", "next.js", "nextjs"],
  "React Native": ["react native"],
  "Vue.js": ["vue.js", "vuejs", "vue"],
  "Angular": ["angular", "angularjs"],
  "Svelte": ["svelte", "sveltekit"],
  "Machine Learning": ["machine learning", "ml", "mlops", "scikit-learn", "sklearn", "xgboost"],
  "Deep Learning": ["deep learning", "pytorch", "tensorflow", "neural network", "neural networks"],
  "NLP / LLMs": ["nlp", "natural language processing", "llm", "llms", "large language model", "large language models", "rag", "retrieval-augmented", "prompt engineering", "arabic nlp"],
  "Data Analysis": ["data analysis", "data analytics", "exploratory data analysis", "eda", "statistics", "statistical analysis"],
  "SQL": ["sql", "postgresql", "postgres", "mysql", "sqlite"],
  "GIS / GeoAI": ["gis", "geoai", "geospatial", "remote sensing", "arcgis", "qgis", "geopandas", "satellite imagery"],
  "APIs / Backend": ["rest api", "rest apis", "api development", "api", "apis", "rest", "restful", "backend", "back-end", "graphql", "grpc"],
  "Frontend": ["frontend", "front-end", "html", "css", "ui development", "responsive design", "tailwind", "sass", "webpack", "vite"],
  "Cloud / DevOps": ["aws", "azure", "gcp", "google cloud", "docker", "kubernetes", "ci/cd", "vercel"],
  "Git / Collaboration": ["git", "github", "gitlab", "code review", "agile", "scrum", "jira", "confluence"],
  "Data Visualisation": ["data visualisation", "data visualization", "dashboards", "dashboard", "d3.js", "plotly", "tableau"],
  "Testing": ["qa", "unit testing", "unit tests", "test-driven", "tdd", "pytest", "jest", "cypress", "playwright", "selenium"],
  "Project Management": ["project management", "product management", "stakeholder management", "roadmap", "technical project manager"],
  "UX Design": ["ux design", "ui/ux", "ux", "ui", "user experience", "figma", "user research"],
  "Mobile Development": ["android", "ios", "mobile development", "flutter", "dart"],
  "Arabic Language": ["arabic", "arabic speaker", "native arabic"],
  "Research": ["academic research", "publications", "experiments", "benchmarking"],
  // AI/ML terms that used to be invisible (or worse, suppressed as
  // "known words"): "AI experience" must parse as a requirement.
  "Artificial Intelligence": ["artificial intelligence", "generative ai", "genai", "ai"],
  "Computer Vision": ["computer vision", "opencv", "image recognition"],
  "Data Science": ["data science"],
  "Fine-Tuning": ["fine-tuning", "fine tuning", "finetuning", "lora", "peft"],
  "Embeddings": ["embeddings", "embedding", "vector embeddings"],
  "Vector Databases": ["vector databases", "vector database", "vector db", "pinecone", "weaviate", "qdrant", "pgvector", "faiss"],
  "Speech Recognition": ["speech recognition", "speech-to-text", "asr", "whisper"],
  // One known term, not two unknown capitalised words (Hugging + Face).
  "Hugging Face": ["hugging face", "huggingface"],
  "A/B Testing": ["a/b testing", "ab testing", "a/b tests"],
  // Languages / platforms that used to be invisible to the matcher.
  "Rust": ["rust", "rustlang"],
  "Java": ["java", "spring boot", "spring"],
  "Go": ["golang", "go"],
  "C++": ["c++"],
  "C#": ["c#"],
  "C": ["c"],
  "R": ["r"],
  "Ruby": ["ruby", "ruby on rails", "rails"],
  "PHP": ["php", "laravel", "wordpress"],
  "Swift": ["swift"],
  "Kotlin": ["kotlin"],
  "Scala": ["scala"],
  "Perl": ["perl"],
  "Haskell": ["haskell"],
  "Elixir": ["elixir"],
  "Erlang": ["erlang"],
  ".NET": [".net", "dotnet", "asp.net"],
  "Terraform": ["terraform"],
  "Ansible": ["ansible"],
  "Jenkins": ["jenkins"],
  "Kafka": ["kafka", "apache kafka"],
  "Spark": ["apache spark", "spark", "pyspark"],
  "Hadoop": ["hadoop"],
  "Snowflake": ["snowflake"],
  "MongoDB": ["mongodb", "mongo"],
  "Redis": ["redis"],
  "Elasticsearch": ["elasticsearch", "elastic search"],
  "Power BI": ["power bi", "powerbi"],
  "Excel": ["excel", "microsoft excel"],
  "Salesforce": ["salesforce"],
  "SAP": ["sap"],
  "Oracle": ["oracle"],
  "Firebase": ["firebase"],
  "Unity": ["unity", "unity3d"],
};

// Aliases that are ordinary English words in lowercase: only the
// capitalised form counts ("Go" the language vs "go to market",
// "Swift" vs "swift delivery", single-letter C / R, "SAP" vs sap,
// "Spring" the framework vs spring the season, "AI" vs lowercase ai).
// Capitalisation alone is not enough at sentence start, where every
// word is capitalised — see AMBIGUOUS_ALIAS_GUARDS below.
const CASE_SENSITIVE_ALIASES = new Map([
  ["go", "Go"], ["swift", "Swift"], ["c", "C"], ["r", "R"],
  ["sap", "SAP"], ["spring", "Spring"], ["ai", "AI"],
]);

/**
 * Context guards for aliases that are also ordinary words, applied to
 * the text around an occurrence (JD and evidence alike). Each returns
 * true when the occurrence is the ordinary-word sense and must be
 * rejected:
 *   "Go to market" / "go-to-market"     ≠ Go the language
 *   "Swift delivery/response/action"    ≠ Swift the language
 *   "C-level" / "C-suite"               ≠ C the language
 *   "R&D", "A/B", "E-commerce"          ≠ single-letter skills
 *   "this/last/next Spring", "Spring 2026" ≠ Spring the framework
 * Single-letter aliases (C, R) additionally never match when joined to
 * another token by -, /, & or . (C-level, R&D, A/B).
 */
const AMBIGUOUS_ALIAS_GUARDS = {
  go: (before, after) =>
    /^\s*(?:to\s+(?:market|production)|-to-market)\b/i.test(after) ||
    /\bready\s+to\s*$/i.test(before),
  swift: (before, after) =>
    /^\s+(?:delivery|response|action|resolution|turnaround|reply|decision|execution)\b/i.test(after),
  spring: (before, after) =>
    /\b(?:this|last|next|in\s+the|during\s+the|early|late)\s*$/i.test(before) ||
    /^\s+(?:20\d\d|season|semester|quarter|break|term)\b/i.test(after),
};

function isAmbiguousAliasUse(alias, haystack, index, end) {
  const before = haystack.slice(Math.max(0, index - 40), index);
  const after = haystack.slice(end, end + 40);
  // Single letters glued to neighbours are compounds, not languages:
  // C-level, C-suite, R&D, A/B, E-commerce.
  if (alias.length === 1 && (/^[-/&.]/.test(after) || /[-/&.]$/.test(before))) {
    return true;
  }
  const guard = AMBIGUOUS_ALIAS_GUARDS[alias];
  return guard ? guard(before, after) : false;
}

/** Evidence-kind weights: shipped work beats a bare claim. */
export const EVIDENCE_WEIGHTS = {
  project: 1.0,
  role: 0.9,
  certification: 0.6,
  skill: 0.4,
};

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * All alias occurrences in text for a {skill: aliases} map, with
 * longest-match suppression: overlapping occurrences keep only the
 * longest span, so "react native" suppresses the "react" inside it and
 * "arabic nlp" suppresses "arabic". Word boundaries reject "ml" inside
 * "html" and "react" inside "reaction". An optional version suffix is
 * allowed ("React 18", "Python 3.11", "Node 20").
 */
export function findSkillOccurrences(text, skillAliases) {
  const haystack = String(text ?? "");
  const candidates = [];
  for (const [skill, aliases] of Object.entries(skillAliases)) {
    for (const alias of aliases) {
      const caseSensitiveForm = CASE_SENSITIVE_ALIASES.get(alias);
      const aliasPattern = escapeRegExp(caseSensitiveForm ?? alias);
      const pattern = new RegExp(
        `(?<![A-Za-z0-9+#.])${aliasPattern}(?:\\s?v?\\d+(?:\\.\\d+)*)?(?![A-Za-z0-9+#])`,
        caseSensitiveForm ? "g" : "gi"
      );
      for (const m of haystack.matchAll(pattern)) {
        const end = m.index + m[0].length;
        if (isAmbiguousAliasUse(alias, haystack, m.index, end)) continue;
        candidates.push({
          skill, alias, index: m.index, end, length: m[0].length,
        });
      }
    }
  }
  // Longest span first; accept if it does not overlap an accepted span.
  candidates.sort((a, b) => b.length - a.length || a.index - b.index);
  const accepted = [];
  for (const cand of candidates) {
    if (accepted.some((a) => cand.index < a.end && a.index < cand.end)) continue;
    accepted.push(cand);
  }
  return accepted.sort((a, b) => a.index - b.index);
}

/**
 * Find which of the given aliases appear in text (longest-match
 * suppression within the list: "rest api" suppresses bare "api").
 */
export function findAliases(text, aliases) {
  const occurrences = findSkillOccurrences(text, { _: aliases });
  return [...new Set(occurrences.map((o) => o.alias))];
}

const MUST_CUE = /\b(must|required|essential|mandatory|strong experience|proven)\b/i;
const NICE_CUE = /\b(nice to have|bonus|plus|preferred|desirable|advantage)\b/i;
const REQUIREMENT_CONTEXT =
  /\b(must|required|requirement|essential|mandatory|experience|proficient|proficiency|knowledge|familiar|expertise|background|skills?|working with|using|nice to have|preferred|bonus)\b/i;

/**
 * Is this JD occurrence negated? Scope-aware, checked on the whole
 * sentence (not just the comma clause, so a coordinated list shares
 * its negation):
 *   dropped: "No Python required", "we do not require Python",
 *     "Python not needed", "Python isn't required",
 *     "Python and React are not required" (both),
 *     "all skills required except Python",
 *     "React instead of Python" (Python), "without Python"
 *   kept: "Not only Python but also React required" (both),
 *     "Without doubt Python required", "Python not required but
 *     React is" (React — the negation governs Python, and the
 *     intervening-word whitelist stops it leaking across "but").
 * The before-window only allows governing words between the negation
 * and the skill (require/experience/with/…), so "not only…",
 * "without doubt…" and "not required but…" do not negate what follows.
 */
function isNegated(sentence, occurrence) {
  const before = sentence
    .slice(Math.max(0, occurrence.index - 80), occurrence.index).toLowerCase();
  const after = sentence
    .slice(occurrence.end, occurrence.end + 80).toLowerCase();
  // "except (for) Python" / "instead of Python" / "rather than Python":
  // the skill after the exception marker is the excluded one.
  if (/\b(?:except(?:\s+for)?|instead\s+of|rather\s+than)\s+(?:experience\s+(?:in|with)\s+)?(?:[a-z][\w.+#-]*\s+and\s+)?$/.test(before)) {
    return true;
  }
  // Negation directly governing the skill, with only governing words
  // in between. "not only" / "without doubt" fail the whitelist.
  if (
    /\b(?:no|not|never|without|isn't|aren't|don't|doesn't|isnt|dont|doesnt)\b(?:\s+(?:experience|knowledge|proficiency|expertise|background|skills?|prior|any|the|a|an|in|with|of|using|use|used|require|requires|need|needs|looking\s+for)){0,3}\s*$/.test(before)
  ) {
    return true;
  }
  // "Python (and React / , React and SQL) are/is/isn't/not required":
  // a coordinated list before the negated verb shares the negation.
  if (
    /^(?:\s*(?:,|and|or)\s*[a-z][\w.+#-]*){0,4}\s+(?:is|are|was|were)\s+(?:not|no\s+longer)\s+(?:a\s+)?(?:required|needed|necessary|essential|requirement)\b/.test(after)
  ) {
    return true;
  }
  if (
    /^\s*(?:experience\s+)?(?:isn't|aren't|is\s+not|are\s+not|not|no\s+longer)\s+(?:a\s+)?(?:required|needed|necessary|essential|requirement)\b/.test(after)
  ) {
    return true;
  }
  // Coordinated list with no copula: "Python and React not required".
  if (
    /^(?:\s*(?:,|and|or)\s*[a-z][\w.+#-]*){1,4}\s+not\s+(?:required|needed|necessary|essential)\b/.test(after)
  ) {
    return true;
  }
  return false;
}

/**
 * Is this evidence occurrence negated — i.e. the profile says the skill
 * was removed / migrated away from / is not used? Such mentions must
 * not satisfy a requirement:
 *   "Removed Python entirely; no Python in production"
 *   "Migrated away from React to Vue"
 *   "Python was deprecated", "no longer using Docker"
 * Per-occurrence, so a later positive mention in the same entry still
 * counts. The removal verb must directly govern the skill, so
 * "Removed legacy code and built a Python service" stays positive.
 */
function isEvidenceNegated(text, occurrence) {
  const before = text
    .slice(Math.max(0, occurrence.index - 80), occurrence.index).toLowerCase();
  const after = text
    .slice(occurrence.end, occurrence.end + 80).toLowerCase();
  if (
    /\b(?:removed|removing|dropped|dropping|deprecated|deprecating|eliminated|phased\s+out|migrated\s+away\s+from|moved\s+away\s+from|transitioned\s+away\s+from|away\s+from|no\s+longer\s+(?:using|use|uses)|not\s+using|never\s+used|without|no)\b(?:\s+(?:the|a|an|all|any|experience\s+(?:in|with)|in|with)){0,2}\s*$/.test(before)
  ) {
    return true;
  }
  if (
    /^\s*(?:entirely\s+)?(?:was|is|were|has\s+been|have\s+been)?\s*(?:removed|dropped|deprecated|phased\s+out|no\s+longer\s+(?:used|in\s+production)|not\s+(?:used|in\s+production))\b/.test(after)
  ) {
    return true;
  }
  return false;
}

// Words that are capitalised in JDs but are not unknown skills: JD
// boilerplate, roles, languages/dialects, months, generic nouns.
const KNOWN_WORDS = new Set([
  "must", "required", "requirement", "requirements", "experience", "senior",
  "junior", "lead", "principal", "staff", "engineer", "engineering",
  "developer", "development", "manager", "management", "team", "company",
  "remote", "hybrid", "onsite", "bachelor", "bachelors", "master", "masters",
  "degree", "years", "year", "skills", "skill", "knowledge", "ability",
  "strong", "excellent", "good", "great", "work", "working", "role", "job",
  "candidate", "candidates", "apply", "application", "business", "product",
  "science", "scientist", "analyst", "design", "designer", "marketing",
  "sales", "operations", "support", "customer", "customers", "client",
  "clients", "users", "user", "english", "french", "german", "spanish",
  "italian", "portuguese", "dutch", "levantine", "egyptian", "gulf",
  "maghrebi", "moroccan", "algerian", "tunisian", "iraqi", "sudanese",
  "yemeni", "libyan", "syrian", "lebanese", "jordanian", "palestinian",
  "saudi", "emirati", "qatari", "kuwaiti", "january", "february", "march",
  "april", "may", "june", "july", "august", "september", "october",
  "november", "december", "monday", "tuesday", "wednesday", "thursday",
  "friday", "it", "hr", "the", "we", "you", "our",
  "your", "this", "that", "with", "and", "for", "are", "will", "have",
  "has", "who", "what", "when", "where", "why", "how", "all", "any",
  "build", "building", "built", "designing", "develop", "developing",
  "join", "help", "drive", "deliver", "ensure", "looking", "seeking",
  "hiring", "opportunity", "environment", "culture", "benefits", "salary",
  "location", "department", "division", "group", "global", "international",
  "digital", "technical", "technology", "software", "platform", "platforms",
  "systems", "system", "solutions", "services", "service", "tools", "tool",
  "quality", "performance", "security", "infrastructure", "architecture",
  "degree", "university", "college", "field", "related", "equivalent",
  "communication", "communications", "written", "verbal", "fluent",
  "native", "bilingual", "speaker", "speakers", "language", "languages",
  "plus", "bonus", "preferred", "desirable", "advantage", "essential",
  "mandatory", "proven", "track", "record", "history", "background",
  "familiarity", "understanding", "proficiency", "expertise", "exposure",
  "hands", "practical", "professional", "commercial", "industry",
  "modern", "new", "latest", "best", "practices", "standards", "level",
  "high", "low", "full", "part", "time", "contract", "permanent",
  "about", "us", "overview", "responsibilities", "qualifications",
  "nice", "have", "strong", "solid", "deep", "broad", "extensive",
  "no", "not", "never", "without", "published", "demonstrated",
  "demonstrates", "delivering", "delivered", "including", "include",
  "includes", "such", "other", "others", "within", "across", "using",
  "used", "use", "uses", "based", "focused", "focus", "driven",
  // Geography: offices / eligibility regions are not skills.
  "berlin", "london", "europe", "european", "cyprus", "nicosia", "paris",
  "amsterdam", "dublin", "madrid", "barcelona", "munich", "hamburg",
  "frankfurt", "zurich", "vienna", "stockholm", "copenhagen", "oslo",
  "helsinki", "warsaw", "prague", "budapest", "lisbon", "milan", "rome",
  "athens", "istanbul", "dubai", "riyadh", "doha", "cairo", "amman",
  "beirut", "jerusalem", "tel", "aviv", "singapore", "tokyo", "sydney",
  "toronto", "vancouver", "york", "francisco", "angeles", "seattle",
  "austin", "boston", "chicago", "denver", "germany", "france", "spain",
  "italy", "netherlands", "ireland", "poland", "portugal", "greece",
  "turkey", "egypt", "jordan", "lebanon", "israel", "india", "china",
  "japan", "australia", "canada", "america", "american", "britain",
  "england", "scotland", "wales", "kingdom", "states", "emirates",
  "arabia", "qatar", "kuwait", "bahrain", "oman", "morocco", "algeria",
  "tunisia", "africa", "asia", "east", "west", "north", "south",
  "central", "mena", "emea", "apac", "latam", "eu", "uk", "usa", "uae",
  "gcc", "remote-first",
  // Timezones / schedules.
  "est", "edt", "cst", "cdt", "mst", "mdt", "pst", "pdt", "cet", "cest",
  "eet", "eest", "gmt", "utc", "bst", "ist", "jst", "aest", "quarterly",
  "monthly", "weekly", "daily", "annual", "annually", "quarter",
  // Business / org boilerplate (singulars; plurals are stemmed to these).
  "stakeholder", "designer", "startup", "leadership", "attention",
  "product", "action", "pro", "macbook", "laptop", "b2b", "b2c", "saas",
  "paas", "iaas", "ceo", "cto", "cfo", "coo", "vp", "kpi", "okr", "mvp",
  "roi", "sla", "crm", "erp", "detail", "details", "mindset", "passion",
  "passionate", "ownership", "collaboration", "collaborative", "agile",
  "scrum", "sprint", "roadmap", "backlog", "pipeline", "workflow",
  "stakeholders", "cross-functional", "fast-paced", "hands-on",
  "self-starter", "team-player", "problem-solving", "decision-making",
  "growth", "revenue", "market", "markets", "industry", "industries",
  "enterprise", "consumer", "commercial", "partners", "partnership",
  "vendor", "vendors", "agency", "agencies", "consulting", "freelance",
  "perks", "equity", "bonus", "pension", "insurance", "holiday",
  "holidays", "vacation", "lunch", "office", "offices", "headquarters",
  "founder", "founders", "executive", "executives", "director",
  "directors", "chief", "head", "heads", "officer", "officers",
  "specialist", "specialists", "consultant", "consultants", "architect",
  "architects", "administrator", "coordinator", "assistant",
  "associate", "intern", "internship", "graduate", "graduates",
  "overview", "about", "mission", "values", "culture",
  "diversity", "inclusion", "equal", "opportunity", "employer",
  "applicants", "accommodation", "disability", "veteran", "gender",
  "race", "religion", "orientation", "identity", "protected",
  "characteristics", "compliance", "privacy", "policy", "policies",
  "terms", "conditions", "notice", "consent", "data-protection",
  "gdpr", "hipaa", "soc", "iso", "visa", "sponsorship", "eligible",
  "eligibility", "authorised", "authorized", "citizen", "citizenship",
  "resident", "residency", "permit", "relocation", "travel", "onsite",
  "hybrid", "wfh", "timezone", "timezones", "overlap", "hours",
  "schedule", "shift", "shifts", "weekend", "weekends",
  // Generic capitalised nouns / sentence starters.
  "attention", "ability", "abilities", "capacity", "willingness",
  "commitment", "dedication", "enthusiasm", "curiosity", "creativity",
  "innovation", "excellence", "integrity", "respect", "trust",
  "transparency", "accountability", "responsibility", "initiative",
  "adaptability", "flexibility", "resilience", "empathy", "mentoring",
  "coaching", "training", "development", "career",
  "progression", "promotion", "feedback", "review", "reviews",
  "performance", "appraisal", "objectives", "goals", "targets",
  "priorities", "deadlines", "milestones", "deliverables", "outcomes",
  "impact", "value", "values", "quality", "standards", "practices",
  "processes", "procedures", "documentation", "reporting", "strategy", "strategic", "planning", "execution",
  "implementation", "delivery", "support", "maintenance", "operations",
  "monitoring", "troubleshooting", "debugging", "optimisation", "optimization", "scalability", "reliability",
  "availability", "latency", "throughput", "efficiency", "productivity",
]);
// Only whole single-word aliases are "known" by definition. Component
// words of multiword aliases / canonical names must NOT suppress the
// unknown flag: "Vector experience required" should flag Vector even
// though "vector databases" is a known alias, and "Hugging" alone is
// not the known term "Hugging Face". (When the full phrase occurs,
// the known-occurrence overlap check in unknownTermsInSentence is
// what keeps its component words from being flagged.)
for (const aliases of Object.values(SKILL_DICTIONARY)) {
  for (const alias of aliases) {
    if (!/[^a-z0-9+#]/.test(alias)) KNOWN_WORDS.add(alias);
  }
}

/**
 * Unknown requirement-like terms in a sentence: capitalised tokens the
 * dictionary does not know, flagged only when they are tech-shaped OR
 * sit in a skill-governed position. A capitalised ordinary word in a
 * requirement clause is NOT enough — realistic JDs mention Berlin,
 * Stakeholders, Quarterly Products and MacBook Pros, and none of those
 * is a skill requirement (they are also stoplisted, belt and braces).
 *
 * Tech-shaped: CamelCase (WebAssembly), ALL-CAPS ≥3 (COBOL),
 * ++/# suffix, leading dot (.NET-style), letter+digit mix (Web3 —
 * but B2B/SaaS/EST/CET/EU/MENA are stoplisted business acronyms).
 * Skill-governed: directly after experience with/in, knowledge of,
 * proficiency in, familiar with, expertise in, background in, using,
 * must have / know, skills include, or coordinated with such a term
 * ("experience with COBOL and Zig" flags Zig), or directly before
 * experience/developer/engineer/programming ("Fortran experience").
 * Single letters are never unknown requirements (A/B testing,
 * E-commerce, R&D), and neither are 2-letter tokens.
 *
 * @returns {{term:string, index:number, end:number}[]}
 */
function unknownTermsInSentence(sentence, knownOccurrences, { listItem = false } = {}) {
  const terms = [];
  const tokenPattern = /\.[A-Z][A-Za-z]+|[A-Z][A-Za-z0-9]*(?:\+\+|#)?/g;
  for (const m of sentence.matchAll(tokenPattern)) {
    const term = m[0];
    const end = m.index + term.length;
    if (term.replace(/^\./, "").length < 3) continue; // A/B, E-, EU, Pro* (*stoplisted too)
    const lower = term.toLowerCase().replace(/^\./, "");
    // Stoplist lookup also tries the singular (Stakeholders→stakeholder).
    if (KNOWN_WORDS.has(lower) || KNOWN_WORDS.has(lower.replace(/s$/, ""))) continue;
    // Part of a recognised skill occurrence? Then it is known.
    if (knownOccurrences.some((o) => m.index < o.end && o.index < end)) continue;
    // Glued compounds are not standalone terms: E-commerce, R&D, A/B,
    // C-level (the capitalised fragment before -/&/ is not a skill).
    const charAfter = sentence[end] ?? "";
    const charBefore = sentence[m.index - 1] ?? "";
    if (/[-/&]/.test(charAfter) || /[-/&]/.test(charBefore)) continue;
    const techShaped =
      /(\+\+|#)$/.test(term) || term.startsWith(".") ||
      /[a-z][A-Z]/.test(term) || /^[A-Z]{3,}$/.test(term) ||
      /[A-Za-z]\d|\d[A-Za-z]/.test(term);
    const before = sentence.slice(Math.max(0, m.index - 70), m.index).toLowerCase();
    const after = sentence.slice(end, end + 40).toLowerCase();
    const skillGoverned =
      (listItem && /^\s*(?:[-*•]\s*)?$/.test(before)) ||
      /\b(?:experience|knowledge|proficiency|expertise|background|familiarity|familiar|skilled|proficient)\s+(?:with|in|of)\s+(?:[a-z][\w.+#-]*\s*(?:,|and|or)\s*){0,3}$/.test(before) ||
      /\b(?:using|must\s+have|must\s+know|know|skills?\s*(?::|include|including)|requirements?\s*:|required\s*:|nice\s+to\s+have\s*:|essential\s*:|preferred\s*:)\s+(?:[a-z][\w.+#-]*\s*(?:,|and|or)\s*){0,3}$/.test(before) ||
      /^\s+(?:experience|developer|engineer|programming|development)\b/.test(after);
    if (!techShaped && !skillGoverned) continue;
    // A tech-shaped token still needs some requirement context in the
    // sentence, unless it is skill-governed ("WebAssembly is required"
    // has it; a passing mention in prose does not create a requirement).
    if (!skillGoverned && !listItem && !REQUIREMENT_CONTEXT.test(sentence)) continue;
    if (isNegated(sentence, { index: m.index, end })) continue;
    terms.push({ term, index: m.index, end });
  }
  return terms;
}

/**
 * Parse a job description into required skills.
 * Skills in a "must/required/essential" clause weigh 1.5, "nice to have"
 * clauses 0.6, plain mentions 1. Clauses are comma/semicolon separated;
 * when a sentence carries a single cue type it applies to list clauses
 * ("Python, React, and SQL required"), but mixed-cue sentences keep
 * per-clause cues ("Must have Python, React is a nice to have").
 *
 * Heading cues propagate to following list items:
 *   Must have:        <- heading, sets cue for the list
 *   - Python          <- must (1.5)
 *   - React           <- must (1.5)
 *   Nice to have:
 *   - Docker          <- nice (0.6)
 * A heading with content on the same line ("Nice to have: Docker")
 * applies to that line and to following bullets. A prose line ends
 * heading propagation; a bullet or bare short line inherits it.
 *
 * Occurrences and negation are evaluated on the whole sentence, so a
 * coordinated list shares its negation ("Python and React are not
 * required" drops both). Negated mentions never create a requirement.
 * Unknown requirement-like terms are included with `unknown: true`.
 *
 * @returns {{skill:string, aliases:string[], weight:number,
 *   mentions:number, unknown:boolean}[]}
 */
const HEADING_CUE =
  /^\s*(?:[-*•]\s*)?(must[- ]have|required|requirements|essential|mandatory|nice[- ]to[- ]have|preferred|bonus|plus)\b\s*:?\s*(.*)$/i;

export function parseJobDescription(jdText) {
  const text = String(jdText ?? "");
  if (!text.trim()) return [];
  const required = new Map();
  let headingCue = null; // "must" | "nice" | null

  const addRequirement = (skill, alias, weight, unknown) => {
    const key = unknown ? `unknown:${skill.toLowerCase()}` : skill;
    const entry = required.get(key) ?? {
      skill, aliases: new Set(), weight: 0, mentions: 0, unknown,
    };
    if (alias) entry.aliases.add(alias);
    entry.weight += weight;
    entry.mentions += 1;
    required.set(key, entry);
  };
  const weightFor = (cue) => (cue === "must" ? 1.5 : cue === "nice" ? 0.6 : 1);

  // Clause (comma/semicolon segment) containing a character index,
  // with the clause's own cue if it has one.
  const clauseCueAt = (sentence, index) => {
    let start = 0;
    for (const m of sentence.matchAll(/[;,]/g)) {
      if (m.index >= index) break;
      start = m.index + 1;
    }
    let end = sentence.length;
    for (const m of sentence.matchAll(/[;,]/g)) {
      if (m.index > index) { end = m.index; break; }
    }
    const clause = sentence.slice(start, end);
    if (MUST_CUE.test(clause)) return "must";
    if (NICE_CUE.test(clause)) return "nice";
    return null;
  };

  for (const rawLine of text.split(/\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const isBullet = /^[-*•]\s+/.test(line);
    const wordCount = line.split(/\s+/).length;
    const heading = line.match(HEADING_CUE);
    // A heading line is a cue phrase with a colon, or a cue phrase
    // alone on the line. "Must have Python." is prose, not a heading.
    const isHeading =
      heading && (line.includes(":") || heading[2].trim() === "");
    let lineCue = null;
    if (isHeading) {
      lineCue = /nice|preferred|bonus|plus/i.test(heading[1]) ? "nice" : "must";
      headingCue = lineCue;
      if (!heading[2].trim()) continue; // pure heading: no skills on it
    }
    const isListItem = isBullet || wordCount <= 5;
    const inheritedCue = !lineCue && isListItem ? headingCue : null;

    const sentences = line.split(/(?<=[.!?])\s+/).filter(Boolean);
    for (const sentence of sentences) {
      const sentenceHasMust = MUST_CUE.test(sentence);
      const sentenceHasNice = NICE_CUE.test(sentence);
      const sentenceCue =
        sentenceHasMust && !sentenceHasNice ? "must"
        : sentenceHasNice && !sentenceHasMust ? "nice"
        : null;
      const cueAt = (index) =>
        clauseCueAt(sentence, index) ?? lineCue ?? sentenceCue ?? inheritedCue;

      const occurrences = findSkillOccurrences(sentence, SKILL_DICTIONARY)
        .filter((o) => !isNegated(sentence, o));
      const seenInSentence = new Set();
      for (const occ of occurrences) {
        // One weight contribution per skill per sentence, however many
        // aliases of it the sentence lists. (Per-clause cues still
        // apply via the first occurrence's clause.)
        if (seenInSentence.has(occ.skill)) {
          const entry = required.get(occ.skill);
          if (entry) entry.aliases.add(occ.alias);
          continue;
        }
        seenInSentence.add(occ.skill);
        addRequirement(occ.skill, occ.alias, weightFor(cueAt(occ.index)), false);
      }
      const unknowns = unknownTermsInSentence(sentence, occurrences, {
        listItem: Boolean(inheritedCue || lineCue),
      });
      for (const { term, index } of unknowns) {
        const key = `unknown:${term.toLowerCase()}`;
        if (seenInSentence.has(key)) continue;
        seenInSentence.add(key);
        addRequirement(term, term.toLowerCase(), weightFor(cueAt(index)), true);
      }
    }
    // A prose line (not bullet / bare list item / heading) ends the
    // heading's scope for whatever follows.
    if (!isHeading && !isListItem) headingCue = null;
  }
  return [...required.values()]
    .map((r) => ({
      skill: r.skill,
      aliases: [...r.aliases],
      weight: Math.round(Math.min(r.weight, 3) * 100) / 100,
      mentions: r.mentions,
      unknown: r.unknown,
    }))
    .sort((a, b) => b.weight - a.weight || a.skill.localeCompare(b.skill));
}

function normalizeEvidenceText(entry) {
  return `${entry.title ?? ""} ${entry.text ?? ""}`
    .toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * Match required skills against profile evidence entries.
 * Evidence entries are deduplicated by id and by normalised text.
 * Strength = best evidence-kind weight, plus a small corroboration
 * bonus per extra *distinct* entry, capped below the next evidence
 * tier (bare claims cap at 0.59, certifications at 0.89, roles at 0.99)
 * so volume of weak evidence never impersonates stronger evidence.
 */
export function matchProfile(requirements, evidence) {
  const entries = Array.isArray(evidence) ? evidence : [];
  const seenIds = new Set();
  const seenTexts = new Set();
  const deduped = [];
  for (const entry of entries) {
    const normText = normalizeEvidenceText(entry);
    if ((entry.id && seenIds.has(entry.id)) || seenTexts.has(normText)) continue;
    if (entry.id) seenIds.add(entry.id);
    seenTexts.add(normText);
    deduped.push(entry);
  }

  // Occurrences are computed against the whole dictionary (plus unknown
  // requirements) so longest-match suppression works even when the
  // longer skill is not itself required ("React Native" evidence must
  // not satisfy a "React" requirement).
  const allSkills = { ...SKILL_DICTIONARY };
  for (const req of requirements ?? []) {
    if (req.unknown) allSkills[req.skill] = req.aliases?.length ? req.aliases : [req.skill.toLowerCase()];
  }
  // Negated evidence mentions do not count: "Removed Python entirely;
  // no Python in production" and "Migrated away from React" must not
  // satisfy Python/React requirements. Per-occurrence, so a positive
  // mention elsewhere in the same entry still counts.
  const occurrencesByEntry = deduped.map((entry) => {
    const text = `${entry.title} ${entry.text}`;
    return findSkillOccurrences(text, allSkills)
      .filter((o) => !isEvidenceNegated(text, o));
  });

  const matches = [];
  const gaps = [];
  const partial = [];
  const tiers = [...new Set(Object.values(EVIDENCE_WEIGHTS))].sort((a, b) => a - b);

  for (const req of requirements ?? []) {
    const hits = [];
    deduped.forEach((entry, i) => {
      const aliases = [...new Set(
        occurrencesByEntry[i].filter((o) => o.skill === req.skill).map((o) => o.alias)
      )];
      if (aliases.length) {
        hits.push({ id: entry.id, title: entry.title, kind: entry.kind, aliases });
      }
    });
    if (!hits.length) {
      gaps.push({ skill: req.skill, weight: req.weight, unknown: Boolean(req.unknown) });
      matches.push({ skill: req.skill, weight: req.weight, strength: 0, evidence: [], unknown: Boolean(req.unknown) });
      continue;
    }
    const best = Math.max(...hits.map((h) => EVIDENCE_WEIGHTS[h.kind] ?? 0.4));
    const nextTier = tiers.find((t) => t > best);
    const cap = nextTier === undefined ? 1 : Math.round((nextTier - 0.01) * 100) / 100;
    const strength = Math.min(cap, Math.round((best + 0.05 * (hits.length - 1)) * 100) / 100);
    matches.push({ skill: req.skill, weight: req.weight, strength, evidence: hits, unknown: Boolean(req.unknown) });
    if (strength < 0.7) partial.push({ skill: req.skill, weight: req.weight, strength });
  }

  const totalWeight = matches.reduce((a, m) => a + m.weight, 0);
  const earned = matches.reduce((a, m) => a + m.weight * m.strength, 0);
  const fitScore = totalWeight ? Math.round((earned / totalWeight) * 100) : 0;

  return { fitScore, matches, gaps, partial };
}

/** Convenience: JD text + evidence -> full match report. */
export function analyseFit(jdText, evidence) {
  const requirements = parseJobDescription(jdText);
  const result = matchProfile(requirements, evidence);
  const unassessedRequirements = result.gaps.filter((g) => g.unknown);
  return { requirements, unassessedRequirements, ...result };
}
