# What can a reader answer from the slide?

Each pair shows the same fictional facts in two forms. Show a fresh reader just one image, keeping the filename, this guide and the other version out of view. Record their one-sentence summary before asking the follow-up questions. The [visual review](visual-review.md#reading-the-page) distinguishes what stands out from what can be found on request.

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

## Language and layout

- **Findings and headings.** [Japan's Council for Cultural Affairs, p. 8](https://www.bunka.go.jp/seisaku/bunkashingikai/kokugo/hokoku/pdf/93650001_02.pdf#page=10) recommends an early conclusion and keeping modifiers near their referents. The [UK Office for National Statistics](https://service-manual.ons.gov.uk/data-visualisation/guidance/chart-text) puts the trend in the chart title and scope in the subtitle. These are editorial conventions. They give no basis for assuming that Japanese readers want the conclusion last or English readers need less evidence.
- **Line breaks.** [小林ほか, experiment I](https://www.jstage.jst.go.jp/article/tjsai/32/2/32_A-AI30/_article/-char/ja) found faster reading with breaks between Japanese phrases on an electronic reader. The study did not establish an ideal line length for a projected slide. 「団体予約の変更は｜電話で受け付ける」 and “To change a group booking, | call us” keep the condition intact. Here the vertical bar marks a possible break.
- **Two languages on one page.** For a shared measure, 「予約完了率」 and “Booking completion rate” can sit together over one value. Separate blocks avoid repeated switching when reading longer explanations. In [Adhani and Remijn, experiment 2](https://papers.iafor.org/wp-content/uploads/papers/ece2024/ECE2024_83078.pdf), students rated interleaved translations as more crowded yet scored higher on a quiz. Those slides had three languages, brief exposure and no narration.

## What the speaker adds

- **Explain a relationship.** [Garner and Alley](https://www.writing.engr.psu.edu/ae_comprehension.pdf) compared two versions of a narrated engineering lesson. The version pairing claims with explanatory graphics improved written explanations and inference questions. Overall immediate multiple-choice performance showed no significant difference. Several design choices changed together, so the title alone cannot explain the result.
- **Keep cues people can point to.** In [Mayer and Johnson](https://doi.org/10.1037/0022-0663.100.2.380), short phrases on narrated diagrams helped retention without a corresponding gain on transfer questions. A label such as “Groups call” at the branch can help someone reconnect speech and image. A paragraph duplicating the script competes with listening. [W3C's guidance on accessible presentations](https://www.w3.org/WAI/teach-advocate/accessible-presentations/) also covers captions and verbal descriptions of meaningful graphics.
