export default (sdk: typeof import("@mats16/kumu/workflow")) => {
  const { defineWorkflow, agent, approval, command, fileExists, complete, revise, eq, gt, all, any, not } = sdk;
  const request = (value: string) => eq("request.result", value);
  const fresh = request("new");
  const build = any(fresh, request("premiseChange"), request("majorFix"));
  const slides = eq("plan.result", "slides");
  const document = eq("plan.result", "document");
  const short = all(slides, not(gt("plan.pageCount", 10)));
  const outlineOnly = eq("planReview.result", "outlineOnly");
  const full = all(build, not(outlineOnly));
  const deck = all(full, slides), doc = all(full, document);
  const trials = all(deck, gt("plan.pageCount", 20), not(eq("planReview.result", "validTrials")));
  const split = eq("assign.result", "split");
  const fixes = eq("review.result", "fixes");
  const lint = (after: string, file: string, when: import("@mats16/kumu/workflow").Condition) =>
    command({ dependsOn: [after], when, run: ["kumu", "lint", file, "--brief"], on: { failure: revise(after) }, maxVisits: 12 });
  const outline = fileExists("outline.md"), manifest = fileExists("deck.json"), body = fileExists("doc.json");

  return defineWorkflow({
    name: "Desk Tools deck workflow",
    steps: {
      request: agent({ prompt: "Read the request, project rules, existing material and delivery constraints in this run's directory. Preserve previous edits. For feedback on delivered work classify the most substantial change. A new audience, question, purpose or format changes the premise. A new storyline or changes to more than half the material are major. Reading comments never authorizes replies, resolution or publication.",
        on: { new: complete(), question: complete(), smallFix: complete(), contentFix: complete(), majorFix: complete(), premiseChange: complete() } }),
      answer: agent({ dependsOn: ["request"], when: request("question"), prompt: "Verify the answer against the outline and original sources. Report evidence and any error found without editing the delivered material." }),
      smallFix: agent({ dependsOn: ["request"], when: request("smallFix"), prompt: "Apply wording or appearance changes without changing meaning. Search for other uses. Check wording, lint and inspect changed renders, including repagination. No full review." }),
      contentFix: agent({ dependsOn: ["request"], when: request("contentFix"), prompt: "Verify changed claims, numbers, diagram meaning and all uses against sources. Update the outline and editable files. Check wording, lint and render. Review affected pages once and check the whole sequence if totals or order changed. Verify fixes on the images." }),
      returnRevision: agent({ dependsOn: ["smallFix", "contentFix"], when: any(request("smallFix"), request("contentFix")), prompt: "Return only the requested revision. Update the same Google destination only with authorization. Verify saved wording, list all affected pages, checks and outstanding questions, and record the correction's scope." }),

      history: agent({ dependsOn: ["request"], when: fresh, prompt: "2. Read related work and audience history. Record prior decisions, rejected options and reusable research in outline.md." }),
      reuse: agent({ dependsOn: ["history"], when: fresh, prompt: "3. Search permitted internal materials with kumu search. Record relevant pages, terminology and what needs reconfirmation." }),
      sources: agent({ dependsOn: ["reuse"], when: build, prompt: "4. Open original audience-specific sources. Use kumu-core to record sources and candidate claims in refs.json. Verify quotes, dates, units, calculations and conditions. Separate assumptions and unresolved conflicts from facts.", verify: [fileExists("refs.json")] }),
      checkSources: lint("sources", "refs.json", build),
      brief: agent({ dependsOn: ["checkSources"], when: build, prompt: "5. Present the material type, audience, audience question and what the reader should be able to do afterwards together. For changed premises confirm the changes. Record the answers, language, theme, reviewer and delivery scope in outline.md. Reuse valid answers after a source correction.", verify: [outline],
        on: { ready: complete(), missingEvidence: revise("sources") } }),
      confirm: approval({ dependsOn: ["brief"], when: build, prompt: "Confirm the audience, question, intended outcome and scope in outline.md.", on: { reject: revise("brief") } }),
      plan: agent({ dependsOn: ["confirm"], when: build, prompt: "Choose slides or document. Report pageCount including cover and dividers. Use 0 for documents. Read the format skill and design references. Revisit storyline and evidence for major revisions.",
        output: { pageCount: "number" }, on: { slides: complete(), document: complete(), missingEvidence: revise("sources") } }),
      shortPlan: agent({ dependsOn: ["plan"], when: short, prompt: "Write the short plan in outline.md with the main answer, sequence and supporting facts. Check the strongest alternative against the same criteria.", verify: [outline] }),
      outline: agent({ dependsOn: ["plan"], when: all(build, not(short)), prompt: "Write each page or section in outline.md with heading, main claim, visual form, fact IDs and uncertainties. Check the heading sequence, totals and strongest alternative.", verify: [outline] }),
      planReview: agent({ dependsOn: ["shortPlan", "outline"], when: build, prompt: "5. Review every plan against the original request with a fresh reader when permitted. If delegation is unavailable, label self-review or wait when independence is required. For human review wait for explicit acceptance of this version. Incorporate findings before drafting. Report the accepted scope and total in note. Count all slides. Use validTrials only for revisions retaining already checked forms.",
        on: { accepted: complete(), validTrials: complete(), outlineOnly: complete(), revise: revise("plan"), missingEvidence: revise("sources") } }),
      sourcePass1: agent({ dependsOn: ["shortPlan", "outline"], when: build,
        prompt: "Compare planned claims against the originals. Record discrepancies by fact ID.", on: { clear: complete(), correct: revise("sources") } }),
      deliverOutline: agent({ dependsOn: ["planReview", "sourcePass1"], when: outlineOnly, prompt: "Return the reviewed plan and unresolved questions only. Reconcile the first source pass before reporting." }),

      trials: agent({ dependsOn: ["planReview", "sourcePass1"], when: trials, prompt: "6. Choose three actual body pages with contrasting risks, excluding covers and dividers. If fewer qualify, document why and use those available. Resolve any required substitutions with the user. List only the trials in deck.json in order. Keep the complete plan in outline.md.", verify: [manifest] }),
      trialLint: lint("trials", "deck.json", trials),
      trialReview: agent({ dependsOn: ["trialLint"], when: trials, prompt: "Render the trial deck and inspect each image with a fresh reader where permitted. Identify recurring defects first. Separate shared conventions, form-specific rules and one-page fixes. Record terminology, units, sizes and exceptions in outline.md and apply corrections to the trial JSON. If human approval is required wait for acceptance of the corrected images. Keep the trial files.", verify: [outline, manifest],
        on: { accepted: complete(), recheck: revise("trialLint"), replan: revise("plan") } }),
      assign: agent({ dependsOn: ["trialReview"], when: all(deck, gt("plan.pageCount", 30)), prompt: "7. Choose split only for 31+ total slides with permission and at least two useful assignments. Keep one diagram family together. Otherwise the lead writes the remainder.",
        on: { solo: complete(), split: complete() } }),
      splitSlides: agent({ dependsOn: ["assign"], when: split, prompt: "Give each writer exclusive filenames, the request, reviewed outline, conventions, fixed terms, evidence, design references and corrected examples. Writers lint private manifests. The lead owns the shared manifest, trials, ledger and delivery. Wait for all writers and finish any missing work." }),
      writeSlides: agent({ dependsOn: ["assign"], when: all(deck, not(split)), prompt: "7. Use kumu-slides to write all outstanding pages, one JSON file per page. Reuse corrected trials. Carry over the frame, choose the form for each message and link fact IDs. Lint each edit." }),
      integrate: agent({ dependsOn: ["splitSlides", "writeSlides"], when: deck, prompt: "Assemble deck.json in outline order. Include each planned page exactly once, including trials. Reconcile terms, facts, units and repeated components across files. Record discretionary changes to confirmed claims, numbers or order as questions for delivery." + " " + "Fix the reported slide defects in source. Apply shared corrections everywhere, including speaker notes. Rephrase or redraw before shrinking text. Record proposed changes of meaning for the user.", verify: [manifest], maxVisits: 12 }),
      writeDoc: agent({ dependsOn: ["planReview", "sourcePass1"], when: doc, prompt: "7. One author uses kumu-docs to write doc.json and the Markdown body. Link evidence to sections, check heading order and preserve agreed terms and values. No trial pages or split writing." + " " + "Fix the reported document defects in Markdown or doc.json. Check all affected sections and pagination.", verify: [body], maxVisits: 12 }),
      deckLint: lint("integrate", "deck.json", deck),
      docLint: lint("writeDoc", "doc.json", doc),
      inspect: agent({ dependsOn: ["deckLint", "docLint"], when: full, prompt: "8. Check wording against project rules, including Japanese phrasing and meaning. Run kumu lint with delivery settings and --external for external audiences. Resolve errors and assess warnings. Run kumu render on the manifest with --out render. Open every image and check sequence, density, conventions and drift across pages. Start whole-material review on the first clean build.", maxVisits: 12,
        on: { ready: complete(), slideDefect: revise("integrate"), documentDefect: revise("writeDoc") } }),
      review: agent({ dependsOn: ["inspect"], when: full, prompt: "9. Give a fresh reader the brief and current images without the author conversation, subject to the agreed reviewer policy. Ask for specific defects and the reader's takeaway, never a score. Compare kumu refs-dump against originals, or inspect authored sources directly without a ledger. Include unsupported claims, implied relationships, dates and units. Reconcile both passes by fact ID. Record findings by round and page in review.md. Verify each before editing. Undo changes that worsen the result. Send fixes through lint and image inspection. A limit never approves outstanding defects.", maxVisits: 3,
        on: { clear: complete(), fixes: complete(), replan: revise("plan") } }),
      sourcePass2: agent({ dependsOn: ["inspect"], when: full,
        prompt: "Compare refs-dump and rendered claims to originals. Reconcile both passes by fact ID, including dates, units and implied relationships.",
        on: { clear: complete(), correct: revise("sources") } }),
      fixReviewedSlides: agent({ dependsOn: ["review", "sourcePass2"], when: all(deck, fixes), prompt: "Apply verified fixes to every affected slide and notes. Preserve agreed claims and flag proposed changes. Check wording again.", maxVisits: 9 }),
      fixReviewedDoc: agent({ dependsOn: ["review", "sourcePass2"], when: all(doc, fixes), prompt: "Apply verified fixes to the document and check wording in every affected section.", maxVisits: 9 }),
      recheckSlides: lint("fixReviewedSlides", "deck.json", all(deck, fixes)),
      recheckDoc: lint("fixReviewedDoc", "doc.json", all(doc, fixes)),
      verifyFixes: agent({ dependsOn: ["recheckSlides", "recheckDoc"], when: fixes, prompt: "Recheck warnings and delivery settings including --external for external audiences. Render again, inspect each corrected image and check every page if pagination moved. Undo harmful edits. Request another round for changes to story, order or meaning, a different explanation or unresolved uncertainty. Choose verified only when the images establish the fixes.", maxVisits: 9,
        on: { verified: complete(), anotherRound: revise("inspect"), defect: revise("review") } }),
      deliveryCheck: agent({ dependsOn: ["verifyFixes"], when: full, prompt: "10. Confirm whole-material review and both evidence checks are complete for this version. Reopen stale or changed sources. Recheck affected claims and all uses. Keep unsupported claims out. Send any source edit through checks again. If a premise failed return to the brief.",
        on: { ready: complete(), revise: revise("inspect"), premiseChanged: revise("brief") } }),
      deliver: agent({ dependsOn: ["deliveryCheck"], when: full, prompt: "10. Produce only the requested output. For an explicitly requested Google write use the format skill's destination and saved-output checks. Compare saved text to the wording checked in source before reporting. Resolve mismatches and recheck before delivery. Return paths or URLs, trial choices, findings and fixes by round, open checks and questions together. Keep private notes internal.",
        on: { delivered: complete(), mismatch: revise("inspect") } }),
      close: agent({ dependsOn: ["deliver", "deliverOutline"], when: build, prompt: "11. Record the delivered version and route every correction to this material, a proposed team rule or neither. Retain editable sources, decisions and evidence. Remove only disposable files created for this run." }),
    },
  });
};
