export default ({ defineWorkflow, agent, command, approval, fileExists, complete, retry, revise }: typeof import("@mats16/kumu/workflow")) =>
  defineWorkflow({
    name: "Slide review",
    steps: {
      review: agent({
        dependsOn: ["render", "sources"],
        prompt: "Inspect the rendered pages against the outline and evidence. Report page numbers and reasons in note.",
        on: { approved: complete(), layout: revise("draft"), storyline: revise("outline") },
      }),
      outline: agent({
        prompt: "Record the audience, question and slide sequence in outline.md.",
        verify: [fileExists("outline.md")],
      }),
      sources: agent({ dependsOn: ["outline"], prompt: "Check the planned claims against original sources." }),
      draft: agent({
        dependsOn: ["outline"], prompt: "Use kumu-slides to create or correct deck.json. Address earlier findings.",
        verify: [fileExists("deck.json")],
      }),
      check: command({ dependsOn: ["draft"], run: ["kumu", "lint", "deck.json", "--brief"], on: { failure: revise("draft") } }),
      render: command({ dependsOn: ["check"], run: ["kumu", "render", "deck.json", "--out", "render"], on: { failure: retry() } }),
      signoff: approval({ dependsOn: ["review"], prompt: "Accept the reviewed deck?", on: { reject: revise("draft") } }),
    },
  });
