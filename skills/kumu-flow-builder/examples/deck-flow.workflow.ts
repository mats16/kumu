import type { Condition } from "@mats16/kumu/workflow";

export default (sdk: typeof import("@mats16/kumu/workflow")) => {
  const { defineWorkflow, agent, approval, command, complete, revise, fileExists, eq, gt, all, any, not } = sdk;
  const done = complete();
  const lint = (after: string, file: string, when: Condition) => command({
    dependsOn: [after], when, run: ["kumu", "lint", file, "--brief"], on: { failure: revise(after) }, maxVisits: 12,
  });

  // 質問と小規模な修正は、制作工程を通さずに返す。
  const requestIs = (kind: string) => eq("request.result", kind);
  const fresh = requestIs("new");
  const build = any(fresh, requestIs("premiseChange"), requestIs("majorFix"));
  const intake = {
    request: agent({
      prompt: "Read the request, project rules and existing work. Classify the largest change using kumu-flow-builder's deck-workflow.md. Preserve prior edits.",
      on: { new: done, question: done, smallFix: done, contentFix: done, majorFix: done, premiseChange: done },
    }),
    answer: agent({ dependsOn: ["request"], when: requestIs("question"),
      prompt: "Answer from the outline and original sources without editing." }),
    smallFix: agent({ dependsOn: ["request"], when: requestIs("smallFix"),
      prompt: "Fix wording or appearance across all uses. Lint and inspect changed renders." }),
    contentFix: agent({ dependsOn: ["request"], when: requestIs("contentFix"),
      prompt: "Verify changed claims and all uses. Update the outline, lint, render and review affected pages." }),
    returnRevision: agent({ dependsOn: ["smallFix", "contentFix"], when: any(requestIs("smallFix"), requestIs("contentFix")),
      prompt: "Return the requested revision with checks and open questions. Only update Google with permission." }),
  };

  const outline = fileExists("outline.md");
  const research = {
    history: agent({ dependsOn: ["request"], when: fresh, prompt: "Record audience history and previous decisions in outline.md." }),
    reuse: agent({ dependsOn: ["history"], when: fresh, prompt: "Use kumu search to find reusable work and facts to recheck." }),
    sources: agent({ dependsOn: ["reuse"], when: build, verify: [fileExists("refs.json")],
      prompt: "Check original sources, dates, units and calculations. Record evidence and uncertainties in refs.json." }),
    checkSources: lint("sources", "refs.json", build),
    brief: agent({ dependsOn: ["checkSources"], when: build, verify: [outline],
      prompt: "Record audience, question, intended outcome, format, language, theme and reviewer in outline.md.",
      on: { ready: done, missingEvidence: revise("sources") } }),
    confirm: approval({ dependsOn: ["brief"], when: build, prompt: "Confirm the brief in outline.md?", on: { reject: revise("brief") } }),
  };

  // 構成レビューと出典確認は同じ原稿から並行して進める。
  const slides = eq("plan.result", "slides");
  const over = (pages: number) => gt("plan.pageCount", pages);
  const short = all(slides, not(over(10)));
  const planned = ["shortPlan", "outline"];
  const reviewedPlan = ["planReview", "sourcePass1"];
  const outlineOnly = eq("planReview.result", "outlineOnly");
  const planning = {
    plan: agent({ dependsOn: ["confirm"], when: build, output: { pageCount: "number" },
      prompt: "Read the format skill. Count all slides including dividers. Report zero for a document.",
      on: { slides: done, document: done, missingEvidence: revise("sources") } }),
    shortPlan: agent({ dependsOn: ["plan"], when: short, verify: [outline],
      prompt: "Write the answer, sequence and supporting facts in outline.md." }),
    outline: agent({ dependsOn: ["plan"], when: all(build, not(short)), verify: [outline],
      prompt: "Write headings, claims, visual forms, evidence IDs and uncertainties per page or section in outline.md." }),
    planReview: agent({ dependsOn: planned, when: build,
      prompt: "Review the plan against the request and strongest alternative. Reuse trials only if their forms are still valid.",
      on: { accepted: done, validTrials: done, outlineOnly: done, revise: revise("plan"), missingEvidence: revise("sources") } }),
    sourcePass1: agent({ dependsOn: planned, when: build,
      prompt: "Check planned claims against originals by fact ID.", on: { clear: done, correct: revise("sources") } }),
    deliverOutline: agent({ dependsOn: reviewedPlan, when: outlineOnly, prompt: "Return the reviewed plan and open questions." }),
  };

  // 21枚から試作、31枚から分担を検討する。文書は直接執筆する。
  const full = all(build, not(outlineOnly));
  const deck = all(full, slides);
  const doc = all(full, eq("plan.result", "document"));
  const trials = all(deck, over(20), not(eq("planReview.result", "validTrials")));
  const split = eq("assign.result", "split");
  const manifest = fileExists("deck.json");
  const writing = {
    trials: agent({ dependsOn: reviewedPlan, when: trials, verify: [manifest],
      prompt: "Choose three contrasting body pages. Put only the trials in deck.json." }),
    trialLint: lint("trials", "deck.json", trials),
    trialReview: agent({ dependsOn: ["trialLint"], when: trials, verify: [outline, manifest],
      prompt: "Render and inspect trials. Fix recurring issues and record conventions in outline.md.",
      on: { accepted: done, recheck: revise("trialLint"), replan: revise("plan") } }),
    assign: agent({ dependsOn: ["trialReview"], when: all(deck, over(30)), on: { solo: done, split: done },
      prompt: "Split only with permission and two independent assignments. Keep each diagram family together." }),
    splitSlides: agent({ dependsOn: ["assign"], when: split,
      prompt: "Assign exclusive page files. Share the outline, sources and trials. Collect linted pages from all writers." }),
    writeSlides: agent({ dependsOn: ["assign"], when: all(deck, not(split)),
      prompt: "Write remaining slides with kumu-slides. Reuse trials and link fact IDs." }),
    integrate: agent({ dependsOn: ["splitSlides", "writeSlides"], when: deck, verify: [manifest], maxVisits: 12,
      prompt: "Assemble deck.json in outline order. Resolve reported errors in all affected pages and notes." }),
    writeDoc: agent({ dependsOn: reviewedPlan, when: doc, verify: [fileExists("doc.json")], maxVisits: 12,
      prompt: "Write or repair doc.json and Markdown with kumu-docs. Check evidence, headings and pagination." }),
    deckLint: lint("integrate", "deck.json", deck),
    docLint: lint("writeDoc", "doc.json", doc),
  };

  // 全体レビューと出典の再確認を合流させ、修正した形式だけ再検査する。
  const reviewed = ["review", "sourcePass2"];
  const fixes = eq("review.result", "fixes");
  const fixSlides = all(deck, fixes);
  const fixDoc = all(doc, fixes);
  const checks = {
    inspect: agent({ dependsOn: ["deckLint", "docLint"], when: full, maxVisits: 12,
      prompt: "Check wording and delivery lint settings. Render and inspect every image for sequence, density and consistency.",
      on: { ready: done, slideDefect: revise("integrate"), documentDefect: revise("writeDoc") } }),
    review: agent({ dependsOn: ["inspect"], when: full, maxVisits: 3,
      prompt: "Review the brief and images with a fresh reader when permitted. Verify findings and record them by page in review.md.",
      on: { clear: done, fixes: done, replan: revise("plan") } }),
    sourcePass2: agent({ dependsOn: ["inspect"], when: full, on: { clear: done, correct: revise("sources") },
      prompt: "Compare rendered claims and refs-dump against originals. Reconcile both passes by fact ID." }),
    fixReviewedSlides: agent({ dependsOn: reviewed, when: fixSlides, maxVisits: 9, prompt: "Fix affected slides and notes." }),
    fixReviewedDoc: agent({ dependsOn: reviewed, when: fixDoc, maxVisits: 9, prompt: "Fix affected document sections." }),
    recheckSlides: lint("fixReviewedSlides", "deck.json", fixSlides),
    recheckDoc: lint("fixReviewedDoc", "doc.json", fixDoc),
    verifyFixes: agent({ dependsOn: ["recheckSlides", "recheckDoc"], when: fixes, maxVisits: 9,
      prompt: "Render and verify fixes. Request another round for changes to meaning, order or unresolved uncertainty.",
      on: { verified: done, anotherRound: revise("inspect"), defect: revise("review") } }),
  };

  const delivery = {
    deliveryCheck: agent({ dependsOn: ["verifyFixes"], when: full,
      prompt: "Confirm both source passes and review apply to the current version. Reopen stale sources.",
      on: { ready: done, revise: revise("inspect"), premiseChanged: revise("brief") } }),
    deliver: agent({ dependsOn: ["deliveryCheck"], when: full,
      prompt: "Deliver only requested outputs. Write to Google only with explicit permission and verify the saved result.",
      on: { delivered: done, mismatch: revise("inspect") } }),
    close: agent({ dependsOn: ["deliver", "deliverOutline"], when: build,
      prompt: "Record the version, corrections and open questions. Retain editable sources, decisions and evidence." }),
  };

  return defineWorkflow({
    name: "Desk Tools deck workflow",
    steps: { ...intake, ...research, ...planning, ...writing, ...checks, ...delivery },
  });
};
