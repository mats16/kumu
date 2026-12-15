import type * as Kumu from "@mats16/kumu/workflow";

export default function deckFlow({ workflow, agent, approval, command, parallel, when, revise }: typeof Kumu) {
  return workflow("Desk Tools deck workflow", [
    agent("request", "Read the request and project rules. Classify the largest change using deck-workflow.md.", {
      results: ["new", "question", "smallFix", "contentFix", "majorFix", "premiseChange"],
    }),
    when({ request: "question" }, agent("answer", "Answer from the original sources without editing.")),
    when({ request: ["smallFix", "contentFix"] }, correctDeliveredWork()),
    when({ request: ["new", "majorFix", "premiseChange"] }, [
      research(),
      plan(),
      when({ planReview: "outlineOnly" },
        agent("deliverOutline", "Return the reviewed plan and open questions."),
        [
          when({ plan: "slides" }, writeSlides(), writeDocument()),
          review(),
          deliver(),
        ],
      ),
      agent("close", "Record the version and corrections. Retain editable sources, decisions and evidence."),
    ]),
  ]);

  function research() {
    return [
      when({ request: "new" }, [
        agent("history", "Record audience history and previous decisions in outline.md."),
        agent("reuse", "Use kumu search to find reusable work and facts to recheck."),
      ]),
      agent("sources", "Check originals, dates, units and calculations. Record evidence and uncertainties.", { files: ["refs.json"] }),
      lint("checkSources", "refs.json", "sources"),
      agent("brief", "Record audience, question, outcome, format, language, theme and reviewer.", {
        files: ["outline.md"], results: ["ready"], on: { missingEvidence: revise("sources") },
      }),
      approval("confirm", "Confirm the brief in outline.md?", { on: { reject: revise("brief") } }),
    ];
  }

  function plan() {
    return [
      agent("plan", "Read the format skill. Count all slides including dividers. Report zero for documents.", {
        results: ["slides", "document"], output: { pageCount: "number" }, on: { missingEvidence: revise("sources") },
      }),
      when({ plan: "slides", "plan.pageCount": { lte: 10 } },
        agent("shortPlan", "Write the answer, sequence and supporting facts.", { files: ["outline.md"] }),
        agent("outline", "Plan each page or section with its claim, form, fact IDs and uncertainties.", { files: ["outline.md"] }),
      ),
      parallel(
        agent("planReview", "Review against the request and strongest alternative. Check whether earlier trials still apply.", {
          results: ["accepted", "validTrials", "outlineOnly"], on: { revise: revise("plan"), missingEvidence: revise("sources") },
        }),
        agent("sourcePass1", "Check planned claims against originals by fact ID.", {
          results: ["clear"], on: { correct: revise("sources") },
        }),
      ),
    ];
  }

  function writeSlides() {
    return [
      when({ "plan.pageCount": { gt: 20 }, planReview: "accepted" }, [
        agent("trials", "Put three contrasting body pages in the trial deck.", { files: ["deck.json"] }),
        lint("trialLint", "deck.json", "trials"),
        agent("trialReview", "Render and inspect trials. Fix recurring issues and record conventions.", {
          files: ["outline.md", "deck.json"], results: ["accepted"], on: { recheck: revise("trialLint"), replan: revise("plan") },
        }),
      ]),
      when({ "plan.pageCount": { gt: 30 } },
        agent("assign", "Split only with permission and independent assignments.", { results: ["solo", "split"] }),
      ),
      when({ assign: "split" },
        agent("splitSlides", "Assign exclusive files. Share the outline, sources and trials. Collect linted pages."),
        agent("writeSlides", "Write remaining slides with kumu-slides. Reuse trials and link fact IDs."),
      ),
      agent("integrate", "Assemble in outline order. Fix errors across pages and notes.", { files: ["deck.json"], maxVisits: 12 }),
      lint("deckLint", "deck.json", "integrate"),
    ];
  }

  function writeDocument() {
    return [
      agent("writeDoc", "Use kumu-docs. Check evidence, headings and pagination.", { files: ["doc.json"], maxVisits: 12 }),
      lint("docLint", "doc.json", "writeDoc"),
    ];
  }

  function review() {
    return [
      agent("inspect", "Check wording and delivery lint settings. Render and inspect every image.", {
        results: ["ready"], maxVisits: 12, on: { slideDefect: revise("integrate"), documentDefect: revise("writeDoc") },
      }),
      parallel(
        agent("review", "Review images with a fresh reader when permitted. Verify and log findings by page in review.md.", {
          results: ["clear", "fixes"], maxVisits: 3, on: { replan: revise("plan") },
        }),
        agent("sourcePass2", "Compare rendered claims and refs-dump to originals. Reconcile both passes by fact ID.", {
          results: ["clear"], on: { correct: revise("sources") },
        }),
      ),
      when({ review: "fixes" }, [
        when({ plan: "slides" }, [
          agent("fixReviewedSlides", "Fix affected slides and notes.", { maxVisits: 9 }),
          lint("recheckSlides", "deck.json", "fixReviewedSlides"),
        ], [
          agent("fixReviewedDoc", "Fix affected document sections.", { maxVisits: 9 }),
          lint("recheckDoc", "doc.json", "fixReviewedDoc"),
        ]),
        agent("verifyFixes", "Render and verify fixes. Repeat review for changes to meaning, order or remaining uncertainty.", {
          results: ["verified"], maxVisits: 9, on: { anotherRound: revise("inspect"), defect: revise("review") },
        }),
      ]),
    ];
  }

  function deliver() {
    return [
      agent("deliveryCheck", "Confirm the review and both source passes are current. Reopen stale sources.", {
        results: ["ready"], on: { revise: revise("inspect"), premiseChanged: revise("brief") },
      }),
      agent("deliver", "Deliver requested outputs only. Write to Google only with permission and verify the saved result.", {
        results: ["delivered"], on: { mismatch: revise("inspect") },
      }),
    ];
  }

  function correctDeliveredWork() {
    return [
      when({ request: "smallFix" },
        agent("smallFix", "Fix wording or appearance across all uses. Lint and inspect changed renders."),
        agent("contentFix", "Verify changed claims and all uses. Update the outline, lint, render and review affected pages."),
      ),
      agent("returnRevision", "Return the revision with checks and open questions. Only update Google with permission."),
    ];
  }

  function lint(id: string, file: string, repair: string) {
    return command(id, ["kumu", "lint", file, "--brief"], { on: { failure: revise(repair) }, maxVisits: 12 });
  }
}
