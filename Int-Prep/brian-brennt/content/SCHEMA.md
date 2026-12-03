# Brian Brennt content schema

One JSON file per content pack, in `content/packs/`: `<tier>.json`, or `<tier>.<part>.json` when one topic spans several files (the game merges packs that share a `tier.id`). A pack reaches the game when `content/packs.json` lists it; `profile/learn.mjs --register` does that for a skill's pack.

```jsonc
{
  "tier": {
    "id": "kubernetes",           // a slug: the topic. For a skill, the skill id from profile/skills.yml.
    "name": "Kubernetes",          // no "level": the game orders topics by what the job hunt needs
    "tease": "<= 100 chars. A hook, not a summary. e.g. 'Why the demo that wowed the room would leak a client's documents on day one.'"
  },
  "nodes": [
    {
      "id": "agentic.langgraph",  // <tier.id>.<slug>, unique across all packs
      "title": "LangGraph",       // <= 40 chars
      "tease": "<= 100 chars, shown while the node is locked. Written as a cliffhanger: a question or a surprising claim.",
      "primer": {
        // read before the lesson and before the node's first card; builds the mental model so the lesson never lands cold
        "problem": "25-60 words. The problem this matter exists to solve, in plain words, ideally in client terms. No jargon the learner has not met yet.",
        "picture": "40-90 words. The core idea as one mental model: an analogy to something the learner knows (C#, .NET, Angular, Azure DevOps, Elasticsearch, Kafka, SQL Server) and how the pieces fit. Inline **bold** and `code` allowed.",
        "sketch": "optional, <= 12 lines ASCII diagram of the picture. Omit the key if none.",
        "terms": [ { "term": "ReAct", "def": "8-25 words. One plain sentence defining a term the lesson or cards use." } ]   // 3-7 entries, the words a newcomer would trip on
      },
      "visual": { "kind": "flow", "title": "...", "caption": "...", "steps": [ { "label": "...", "note": "..." } ] },   // optional, see "Visual" below
      "lesson": {
        "body": "150-300 words. Plain prose, paragraphs separated by a blank line. Inline **bold** and `code` allowed, nothing else. Teach the actual mechanism, not a definition list. Where it helps, map to what the learner already knows: C#, .NET, Angular, Azure DevOps, Elasticsearch, Kafka, SQL Server.",
        "snippet": "optional, <= 24 lines. Real code (Python/HCL/TSX/JSON/bash) or an ASCII diagram. Omit the key if none.",
        "snippetLang": "python | hcl | tsx | json | bash | text | csharp | sql | typescript | go | java | yaml",
        "source": { "title": "Primary doc page title", "url": "https://..." }   // one authoritative URL, prefer official docs
      },
      "cards": [
        // recall cards, statically graded. Mix types: roughly 50% mc, 25% tf, 25% cloze.
        { "id": "agentic.langgraph.c1", "type": "mc", "prompt": "...", "options": ["A", "B", "C", "D"], "answer": 0, "why": "1-2 sentences. Why the right answer is right AND why the most tempting wrong one is wrong." },
        { "id": "agentic.langgraph.c2", "type": "tf", "prompt": "A statement that is clearly true or false.", "answer": false, "why": "..." },
        { "id": "agentic.langgraph.c3", "type": "cloze", "prompt": "Sentence with exactly one ___ gap.", "answer": "the missing words", "why": "..." }
      ],
      "explain": [
        // spoken against a timer, self-rated against the rubric
        { "id": "agentic.langgraph.e1", "prompt": "Interview-style prompt, e.g. 'Explain to me how LangGraph checkpointing lets an agent pause for human approval.'", "seconds": 120,
          "modelAnswer": "120-200 words, the answer a strong candidate would give out loud.",
          "rubric": ["4-6 short checkable points the answer must hit"] }
      ],
      "scenarios": [
        // decision-making, statically graded; exactly one 'best', the rest 'ok' or 'bad'
        { "id": "agentic.langgraph.s1", "situation": "2-4 sentences of concrete context from the kind of team that hires for this (users, data, deadlines, budgets, an incident).", "question": "What do you do?",
          "options": [
            { "text": "...", "verdict": "best", "why": "..." },
            { "text": "...", "verdict": "ok",   "why": "..." },
            { "text": "...", "verdict": "bad",  "why": "..." }
          ] }
      ]
    }
  ],
  "boss": {
    "questions": [
      // the topic's hearing: 3 drawn at random, answered out loud, self-scored on the rubric. 120-600 seconds each
      { "id": "agentic.boss.1", "prompt": "The question as an interviewer would ask it.", "seconds": 180,
        "modelOutline": "80-150 words: the shape of a strong answer.",
        "rubric": ["6-8 checkable points"] }
    ]
  }
}
```

Visual (optional `node.visual`, one per node, for learners who skim)

One small picture of the node's core mechanism, drawn by the app. Pick the kind that explains it: `flow` for a pipeline or request path, `cycle` for a loop (ReAct, reconcile), `compare` for an A-versus-B decision, `layers` for an architecture, `bars` for magnitudes. Stay consistent with the lesson and use only words the primer has introduced. `primer.sketch` is separate and stays.

| kind | extra keys | size |
| --- | --- | --- |
| `flow` | `steps: [{label, note}]` | 3-6 steps |
| `cycle` | `steps: [{label, note}]` | 3-6 steps, the last leads back to the first |
| `layers` | `layers: [{label, note}]` | 3-5 layers, listed top to bottom |
| `compare` | `columns: [..]`, `rows: [{label, cells: [..]}]` | 2-3 columns, 3-5 rows, one cell per column |
| `bars` | `unit`, `items: [{label, value}]` | 2-8 items; value a number >= 0 |

Every kind also has `title` (<= 40 chars) and `caption` (<= 120 chars). Limits: `label` and column names <= 24 chars, `note` and cells <= 50 chars, `unit` <= 12 chars. `bars` only with real, defensible numbers, or clearly illustrative orders of magnitude (say so in the caption). `validate.js` enforces all of this.

Rules
- Every id unique and prefixed as shown. Card/explain/scenario ids use the node id as prefix.
- `mc` has 3-5 options; `answer` is the index. Distractors must be plausible, never jokes.
- Facts must be current when the pack is written. Verify anything that changed after 2024 (framework versions, AWS service names, launch dates) with a web search.
- No filler. Every `why` teaches something.
- Primers come before the detail: define every term the lesson or cards rely on that a newcomer would not know, unless an earlier node in the same tier already defined it.
- Cliffhanger teases: "What happens to your DB password when Terraform state leaks?" not "Terraform state basics".
- No placeholder teases: `validate.js` rejects `tier.tease` and every node `tease` that contains the word TODO, TBD or FIXME (whole word, any case).
- Run `node content/validate.js content/packs/<file>.json` until it prints OK; `node content/validate.js` with no file checks every finished pack. Card, explain, scenario and boss ids must be unique across every pack, not only within one (`profile/test.mjs` checks).
