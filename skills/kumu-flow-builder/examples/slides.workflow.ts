import type * as Kumu from "@mats16/kumu/workflow";

export default ({ workflow, agent, command, approval, parallel, revise, retry }: typeof Kumu) =>
  workflow("Slide review", [
    agent("outline", "Record the audience, question and sequence.", { files: ["outline.md"] }),
    parallel(
      agent("sources", "Check the planned claims against original sources."),
      [
        agent("draft", "Write or correct the deck from outline.md.", { files: ["deck.json"] }),
        command("check", ["kumu", "lint", "deck.json", "--brief"], { on: { failure: revise("draft") } }),
        command("render", ["kumu", "render", "deck.json", "--out", "render"], { on: { failure: retry() } }),
      ],
    ),
    agent("review", "Inspect the images against the outline and evidence. Report page numbers and reasons.", {
      results: ["approved"], on: { layout: revise("draft"), storyline: revise("outline") },
    }),
    approval("signoff", "Accept the reviewed deck?", { on: { reject: revise("draft") } }),
  ]);
