---
name: kumu-diagram
description: >-
  Plan and check slide diagrams, process flows, architecture and before/after paths. For an unbounded editable board use kumu-canvas.
---

# Make relationships testable

List the real actors, boundaries and directed relationships before placing boxes. For each edge say what moves, in which direction and under what condition. A query is not necessarily a copy. Distinguish control from data, current from proposed, and normal from exception paths. For faithful redraws preserve labels, responsibility boundaries and direction; mark unknowns instead of inventing edges.

Follow [diagram semantics](../kumu-slides/references/design-principles.md#what-a-diagram-implies). Trace one concrete item from entry to outcome, then trace the failure branch. If two arrows imply simultaneous execution where one is a fallback, label the trigger at the branch. Use matching positions for unchanged actors in before/after views.

Return the nodes, labeled paths and intended trace. For slides use [diagram components](../kumu-slides/references/components.md#diagrams). Check that rendered endpoints, crossings and the legend still tell the same story.
