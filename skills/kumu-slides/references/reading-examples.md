# What can a reader answer from the slide?

The paired images show the same fictional facts in two forms. The inspection exercise uses a single view. Show a fresh reader just one image, keeping the filename, this guide and the other version out of view. Record their one-sentence summary before asking the follow-up questions. The [visual review](visual-review.md#reading-the-page) distinguishes what stands out from what can be found on request.

## Store systems

| Japanese | English |
|---|---|
| [Image A](../examples/gallery/previews/sites_ja.webp) | [Image A](../examples/gallery/previews/sites_en.webp) |
| [Image B](../examples/gallery/previews/lookups_ja.webp) | [Image B](../examples/gallery/previews/lookups_en.webp) |

<details>
<summary>Questions after the first impression</summary>

Where does the West register check prices and stock? What does it share with East? Can you tell which lookup happens first or whether the ledger is replicated?

</details>

<details>
<summary>Answer, design choices and JSON</summary>

**Answer.** West uses its own price list. Both stores check the same stock ledger at head office. Neither view specifies lookup order or physical replication.

A groups the parts by site. A reader can inventory the two stores by matching the contents of the enclosures. The lead supplies the action. B makes the action traceable from either register. The two inward arrows end at the same ledger. Following the line all the way across as if East sent something to West would reverse one arrow. The price lists sit apart, so comparing their locations takes more travel.

Imagine moving the ledger to another site while both stores keep using it. In A its enclosing site would change. In B its name could change while every connection stayed put. Imagine instead giving each store its own independent ledger. A change of name alone would leave a misleading junction in B.

- A. [Japanese](../examples/gallery/sites_ja.json) and [English](../examples/gallery/sites_en.json) by site.
- B. [Japanese](../examples/gallery/lookups_ja.json) and [English](../examples/gallery/lookups_en.json) by lookup.

</details>

## Repair intake

| Japanese | English |
|---|---|
| [Image A](../examples/gallery/previews/teams_ja.webp) | [Image A](../examples/gallery/previews/teams_en.webp) |
| [Image B](../examples/gallery/previews/scopes_ja.webp) | [Image B](../examples/gallery/previews/scopes_en.webp) |

<details>
<summary>Questions after the first impression</summary>

What request and constraint did each team report? For which team are both known? What remains open? Can a customer already get a repair date at intake?

</details>

<details>
<summary>Answer, design choices and JSON</summary>

**Answer.** The counter and call center want to give a repair date at intake. The call center and repair shop cannot change their systems this quarter. Only the call center has both items confirmed. The counter's constraint and the repair shop's request are unknown. The interviews establish a wish and leave actual availability open.

A keeps each interview together. Finding common ground takes comparing phrases across cards. In B, the call center belongs to both pairs, so it can sit in the middle. The request spans the first two teams above their names. The constraint spans the last two below. Each wide panel covers two columns and the gap between them, so its `itemRatios` weight is slightly more than twice its neighbor's. The words name each pair. The remaining spaces say 「未確認」 or “Unconfirmed.” An empty space might look like “none.” The arrangement says nothing about the order of work or why the request arose.

What if the counter also reported the constraint? The lower span could widen to include all three teams, its wording would change and the counter's open question would disappear. The upper span would stay put. This is a way to test what the shape means on a page with no established layout.

- A. [Japanese](../examples/gallery/teams_ja.json) and [English](../examples/gallery/teams_en.json) by team.
- B. [Japanese](../examples/gallery/scopes_ja.json) and [English](../examples/gallery/scopes_en.json) by the scope of each statement.

</details>

## Inspection records

[Japanese image](../examples/gallery/previews/inspection_ja.webp) · [English image](../examples/gallery/previews/inspection_en.webp)

<details>
<summary>Questions after the first impression</summary>

Trace both routes. What identifies the records, and when does each transfer happen? Where is a result if the device is offline? If it reconnects after the shift ends, will the result be in that shift's analysis?

</details>

<details>
<summary>Answer, design choices and JSON</summary>

**Answer.** Quality issues a revised standard by model to the plant server. The device gets the standard at shift start. Results for individual serial numbers, including pass/fail and the version used, go from device to server at each inspection and from server to Quality at shift end. An offline device holds results until it reconnects and sends them to the server. The treatment of late results in that shift's analysis is unspecified.

The columns keep the participants in place. Looking down the middle column reveals what the server holds. Following each row from its dark starting point reveals what travels, in which direction and when. The timing labels belong to individual transfers. A separate sentence qualifies the return path. If that sentence is overlooked, “each test” looks unconditional. For a page about offline operation, the exception could take center stage while the rest of the system recedes.

Two separate diagrams would give the small labels more space. They would also make someone match the participants across views to explain the server's two jobs. The [density discussion](design-principles.md#reading-a-dense-page) explores that trade-off.

[Japanese JSON](../examples/gallery/inspection_ja.json) · [English JSON](../examples/gallery/inspection_en.json)

</details>

## Booking completion

| Japanese | English |
|---|---|
| [Image A](../examples/gallery/previews/levels_ja.webp) | [Image A](../examples/gallery/previews/levels_en.webp) |
| [Image B](../examples/gallery/previews/gains_ja.webp) | [Image B](../examples/gallery/previews/gains_en.webp) |

<details>
<summary>Questions after the first impression</summary>

Which branch is expected to gain the most? Which has the highest May forecast? What is still unknown?

</details>

<details>
<summary>Answer, design choices and JSON</summary>

**Answer.** North is highest at 92%. West has the largest projected gain, from 60% in April to 75% in May. The difference is 15 percentage points (「15 ポイント」), a 25% increase relative to April. May results are still unknown. The [Japanese translation of the UNECE statistical writing guide, p. 15](https://www.stat.go.jp/info/mdm/pdf/part1.pdf#page=18) explains this distinction and the Japanese wording.

The paired bars share a baseline. North stands tallest, and the dashed outlines distinguish forecasts. Finding the biggest gain still takes four comparisons. The table puts both endpoints beside the computed difference, sorts by that difference and marks the first row with position, weight and tint. It gives up the visual scale of the rates. The English table gives “percentage points” a wider column than 「ポイント」 needs. With `bars`, raising `h` would leave the labels at 11pt.

[Xiong et al.](https://www.research.ed.ac.uk/en/publications/visual-arrangements-of-bar-charts-influence-comparisons-in-viewer/) found that rearranging bars changed which comparisons viewers reported. In a [line-chart study by Kim, Setlur and Agrawala](https://dhkim16.github.io/chart-caption-takeaway/pdf/paper.pdf), a prominent feature could outweigh a caption about a subtler one. Both studies concern what people took away. Neither tested these booking slides.

- A. Compare levels with bars ([Japanese](../examples/gallery/levels_ja.json), [English](../examples/gallery/levels_en.json)).
- B. Compare gains in a table ([Japanese](../examples/gallery/gains_ja.json), [English](../examples/gallery/gains_en.json)).

</details>

## Booking changes

| Japanese | English |
|---|---|
| [Image A](../examples/gallery/previews/channels_ja.webp) | [Image A](../examples/gallery/previews/channels_en.webp) |
| [Image B](../examples/gallery/previews/deadline_ja.webp) | [Image B](../examples/gallery/previews/deadline_en.webp) |

<details>
<summary>Questions after the first impression</summary>

Exactly 24 hours before the start, how can an individual change a booking? How can a group? What if the group calls an hour later?

</details>

<details>
<summary>Answer, design choices and JSON</summary>

**Answer.** At exactly 24 hours, individuals can make changes online and groups by phone. At 23 hours neither can make changes. The cards make each channel easy to find, but the shared deadline requires a separate look at the bottom band. The flow makes time the first choice. The late branch ends before the channel choice. That extra step costs space and adds little if readers already know they are eligible.

The [Schroeder and Cenkci meta-analysis](https://eric.ed.gov/?id=EJ1186641) found an average learning benefit from integrating related text and diagrams. [佐藤ほか](https://www.jstage.jst.go.jp/article/jssdj/73/2/73_2_9/_article/-char/ja) compared three pairs of research slides, measuring gaze and memory. Attention to a detail, recall of that detail and applying a rule to a new case are different outcomes.

- A. Find a contact method on a card ([Japanese](../examples/gallery/channels_ja.json), [English](../examples/gallery/channels_en.json)).
- B. Check eligibility first in a flow diagram ([Japanese](../examples/gallery/deadline_ja.json), [English](../examples/gallery/deadline_en.json)).

</details>

## Perception and interpretation

The studies below help explain [how people read an arrangement](design-principles.md#how-people-read-an-arrangement). The examples apply that reasoning to new material. They change several cues at once and cannot isolate the effect of any one cue.

- **Attention and understanding.** [Wolfe's model of visual search](https://pubmed.ncbi.nlm.nih.gov/33547630/) brings together visual salience, the viewer's goal, experience and scene context. In [Hegarty, Canham and Fabrikant's weather-map experiments](https://user.geo.uzh.ch/sfabri/pubs/hegarty_etal_mc_jep10.pdf), making relevant information stand out helped accuracy after participants learned the relevant principles. Eye fixations and correct inferences did not always coincide. A highlight alone cannot teach the meaning of an unfamiliar symbol.
- **Grouping and background.** [Wagemans et al.](https://pubmed.ncbi.nlm.nih.gov/22845751/) review how people group visual elements and distinguish figures from their surroundings. [Luna and Montoro](https://pubmed.ncbi.nlm.nih.gov/22474765/) chose patterns in which a shared region and a second cue (proximity or similarity) stood out about equally. Compared with either cue alone, grouping was stronger when the cues agreed and weaker when they competed. The experiment leaves open how a heavy border competes with a subtle gap.
- **Crowding.** [Pelli and Tillman](https://pubmed.ncbi.nlm.nih.gov/18828191/) review how neighboring objects interfere with recognition, especially in peripheral vision. [Rosenholtz et al.](https://pubmed.ncbi.nlm.nih.gov/18217832/) studied visual clutter and search in complex images. A reader can have trouble distinguishing one label even after locating the right area. The studies provide no slide-specific spacing threshold.
- **Search and memory.** [Larkin and Simon](https://doi.org/10.1111/j.1551-6708.1987.tb00863.x) modeled how grouping information needed for the same inference can reduce search. [Qing et al.](https://doi.org/10.3758/s13423-024-02623-z) found across 28 experiments that people relied more on visual working memory as looking back became more costly. Neither result sets a maximum number of objects on a slide.
- **Spatial meaning.** [Tversky](https://pubmed.ncbi.nlm.nih.gov/25164401/) describes how people use positions, rows and other spatial arrangements to express abstract ideas such as category, order and hierarchy. A stack of services could suggest layers of responsibility or stages of a process. Its shape alone leaves that distinction open.
- **Comparison.** In [Matlen, Gentner and Franconeri's experiments](https://groups.psych.northwestern.edu/gentner/papers/MatlenEtAl_2020-SpatialAlign.pdf), people compared simple patterns faster and more accurately when corresponding parts lined up directly. Applying that result to two complex architectures assumes that the aligned parts really correspond.
- **Paths.** [Ware et al.](https://journals.sagepub.com/doi/10.1057/palgrave.ivs.9500013) related continuity, crossings and branches to the difficulty of finding shortest paths in networks. In [Corter et al., study 1](https://www.tc.columbia.edu/faculty/bt2158/faculty-profile/files/er_Rho_Usingdiagramstodesigninformationsystems.pdf#page=3), students often inserted extra stops when listing shortest paths on a shared bus. These tasks concern tracing particular routes. They give no universal best direction for a diagram.
- **Action and structure.** In [Heiser and Tversky's first experiment](https://www.tc.columbia.edu/faculty/bt2158/faculty-profile/files/sincomprehendingandproducingmechanicaldiagrams.PDF#page=5), arrows shifted descriptions of mechanical diagrams toward how the system worked. Without arrows, descriptions tended toward the parts and their arrangement. Whether a connector on a business slide means sequence, dependency or causation remains a question for that slide.

## Language and layout

- **Findings and headings.** [Japan's Council for Cultural Affairs, p. 8](https://www.bunka.go.jp/seisaku/bunkashingikai/kokugo/hokoku/pdf/93650001_02.pdf#page=10) recommends an early conclusion and keeping modifiers near their referents. The [UK Office for National Statistics](https://service-manual.ons.gov.uk/data-visualisation/guidance/chart-text) puts the trend in the chart title and scope in the subtitle. These are editorial conventions. They give no basis for assuming that Japanese readers want the conclusion last or English readers need less evidence.
- **Line breaks.** [小林ほか, experiment I](https://www.jstage.jst.go.jp/article/tjsai/32/2/32_A-AI30/_article/-char/ja) found faster reading with breaks between Japanese phrases on an electronic reader. The study did not establish an ideal line length for a projected slide. 「団体予約の変更は｜電話で受け付ける」 and “To change a group booking, | call us” keep the condition intact. Here the vertical bar marks a possible break.
- **Two languages on one page.** For a shared measure, 「予約完了率」 and “Booking completion rate” can sit together over one value. Separate blocks avoid repeated switching when reading longer explanations. In [Adhani and Remijn, experiment 2](https://papers.iafor.org/wp-content/uploads/papers/ece2024/ECE2024_83078.pdf), students rated interleaved translations as more crowded yet scored higher on a quiz. Those slides had three languages, brief exposure and no narration.

## What the speaker adds

- **Explain a relationship.** [Garner and Alley](https://www.writing.engr.psu.edu/ae_comprehension.pdf) compared two versions of a narrated engineering lesson. The version pairing claims with explanatory graphics improved written explanations and inference questions. Overall immediate multiple-choice performance showed no significant difference. Several design choices changed together, so the title alone cannot explain the result.
- **Keep cues people can point to.** In [Mayer and Johnson](https://doi.org/10.1037/0022-0663.100.2.380), short phrases on narrated diagrams helped retention without a corresponding gain on transfer questions. A label such as “Groups call” at the branch can help someone reconnect speech and image. A paragraph duplicating the script competes with listening. [W3C's guidance on accessible presentations](https://www.w3.org/WAI/teach-advocate/accessible-presentations/) also covers captions and verbal descriptions of meaningful graphics.

## Normal traffic or recovery?

A heading promises that B handles requests only when A fails. Two identical arrows from the service to A and B suggest both receive traffic normally. An accurate example of load balancing would still contradict this proposal.

Trace a successful request and then a failed one. Which path changes, and what activates it? A labeled conditional branch can show the switch. A table works when the task is to look up actions by error code. If no source establishes what happens at a monthly quota, leave that case open instead of extending an error rule.
