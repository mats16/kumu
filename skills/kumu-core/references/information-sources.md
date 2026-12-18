# Information sources

Check which tools are connected and which records they can reach in this workspace. Project instructions and recipes may identify local terminology, authoritative records and rules for access or sharing. Each tool's skill or help covers commands and authentication.

## Assess the evidence

For a conversation, distinguish what each side asked, offered or promised from what you infer. Check the closing exchange and later updates for commitments, corrections and work already completed. A promise to explain how to do something requires evidence about the procedure. A feature name alone answers a different question. Preserve uncertainty about speakers and keep private excerpts out of shared material.

Check the prerequisites of a claim. An individual action can be generally available while the setting that distributes it to a team is in preview. Verify each path, permission and release stage separately. Carry the qualification into summaries, diagrams and notes. Distinguish a documented capability, an installed default and a result observed in a named version.

For a cost comparison, price the same workload, retention period, region and tier on both sides. Separate measured quantities from assumed rates. If a rate is missing, show the formula and the missing input. Anchor “current” and “legacy” to the effective date or version.

A source may support a claim without being shareable with this audience. Check the recipients again when material crosses teams. Keep private evidence and internal interpretations out of shared notes, links and screenshots as well as the visible text.

The tools below are examples. One tool can serve several roles, and the same kind of record can live in many places. A specification, meeting summary and proposal can share a folder or wiki. Assess each record by its author, purpose, supporting evidence and currency. The storage location alone tells you little about its authority.

| Source type | Examples | What to check |
|---|---|---|
| Cross-collection search and AI answers | Glean, Genie One where connected to relevant collections | Check search coverage and follow citations to the originals. Several summaries may repeat one report. |
| Files and knowledge bases | Google Drive, Notion, Confluence, SharePoint | Check the author, intended audience, revision history and approval status. A newer draft may differ from the version delivered or approved. |
| Chat | Slack, Microsoft Teams | Read the parent message, replies, edits and later corrections. Distinguish a tentative suggestion from a confirmed decision. |
| Meeting records | Dahlia, Google Meet records | Check the speaker, timestamp and surrounding exchange. Summaries can omit qualifications and transcripts can misattribute remarks. |
| Business records | Salesforce, HubSpot | Check record identifiers, field definitions, who entered the values and when. Distinguish forecasts from observed outcomes. |
| Structured data | Genie One, Databricks SQL | Inspect the metric definition, filters, units, time zone, aggregation and refresh date. Check whether the period is complete. |
| Public web | Official documentation, release notes, technical blogs | Check the publisher, effective date, applicable versions and regions. Trace repeated claims to determine whether the sources are independent. |

## Narrow or broaden a search

For example, to investigate a change in failure rates, search for the release name and error text. Confirm the rollout date in a deployment record. Compare failed and total runs for the same workloads over comparable periods before and after that date. Check the denominator and exclusions. A lower rate after rollout alone cannot establish the cause.

- Too few hits: try the previous product name, an acronym, a customer alias or the original language. Drop one filter at a time. A search limited to one channel can miss a decision linked from another.
- Too many hits: add an exact phrase, account ID, author or date range. Follow a cited file or ticket directly.
- Conflicting answers: check which source can establish each claim. A team message may confirm access for one account while public docs describe general availability. Keep the two scopes separate. For unresolved differences, record both readings and the missing check.
- Missing access: state which record or period you could not check. An empty result cannot establish that an event never occurred.

## Record the original in refs.json

Use the [ledger fields](ledger-format.md) for the record you actually opened. Choose `category` by the original evidence. For example, a wiki may contain an internal memo (`internal`), a meeting transcript (`meeting`) or a link to public documentation. If the documentation supports the claim, open and cite it directly. For a `data` source, link the saved query or report in `location`. Record the dataset, period, units and filters in `note`. For a computed rate, cite both inputs and put the formula and rounding in `basis.note`. For a meeting, use `meeting` with the recording or transcript link and a timestamp in `basis.note`. For public sources distinguish the publisher's own `official` material from an `article` about it.

For example, this fictional entry limits a chat message to the scope the author described:

```json
{
  "apiVersion": "refs/v1",
  "kind": "refs",
  "sources": {
    "S1": {
      "title": "Export pilot rollout thread",
      "location": "https://example.com/messages/42",
      "category": "chat",
      "public": false,
      "checkedAt": "2026-12-10"
    }
  },
  "facts": {
    "F1": {
      "claim": "The rollout team reported that export was enabled for the EU pilot on December 9, 2026.",
      "category": "availability",
      "basis": {
        "refs": ["S1"],
        "quotes": { "S1": "We enabled export for the EU pilot on December 9, 2026." }
      }
    }
  }
}
```

Use a message permalink for a real thread. This example deliberately leaves `verifiedAt` unset. [Ledger lint](ledger.md#check-the-ledger) flags both the missing verification and the weak evidence for availability. Rereading the message can verify what the team said. A broader product claim needs its own evidence.

Keep private links, quotations and customer data within the permitted audience. For an external claim, find evidence suitable for that audience and preserve its limits. [External lint](ledger-format.md#audience---external-and-public) checks links against declared metadata. It cannot detect a confidential detail paraphrased in plain text.
