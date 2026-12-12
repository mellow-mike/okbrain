# Interface review

The first task in Knowledge is often saving a thought before it slips away.
In Work the same gesture can send code to a provider or start a run. The two
workspaces share navigation, typography and keyboard conventions. Their main
actions describe the different consequences.

![Knowledge Home with the example bundle, quick note field and recent notes](home.png)

<details>
<summary>Home before the change, with the same four notes</summary>

![Earlier Home with Ask selected below the note list and queues](home-before.png)

</details>

## What got in the way

This review used local fixtures, keyboard walkthroughs and screenshots at
phone and desktop widths. The findings describe observable behavior. The
[usability tasks](../USABILITY.md) still need participants to measure how
quickly new users learn each workflow.

| Task | Observed friction | Change |
| --- | --- | --- |
| Set up a local notebook | Someone who chose a folder still had to step past model, GitHub and project choices. | The AI step offers a direct exit to Knowledge. Leaving this way skips unsubmitted keys. |
| Capture an idea | The first field followed two queues and a note list. It opened in Ask mode, even without a key. | Home starts with a local note in a writable brain. The desktop composer shows the Inbox destination. A slow response preserves the next draft. |
| Write a structured note | Save fell below a long metadata form. Supplying an existing ID could update another note. | Keep Save in reach, preview Markdown locally, and submit a new note with all its sources in one create-only operation. |
| Find a note again | Returning from a result lost search context. Graph exploration depended on pointing at a node. | Back restores the filtered list and focus. The graph offers matching titles, keyboard inspection and a way back to the results. |
| Process a queue | Reading the body meant leaving the list. An unindexed folder could produce a dead end. | Read Markdown in place. Offer local indexing in writable brains and a Library path in either mode. |
| Start an agent task | A suggested task could start a request immediately. Switching sessions could carry a draft to a different project. | Templates fill the composer. Unsent messages stay in memory with the project and session. Steer and Queue have separate buttons. |
| Check a patch | It was easy to lose one's place between files or mistake a preview for the final action. | Viewed marks track progress for the current diff. Discard asks for confirmation. Applying and publishing each have a preview and a separate approval. |

![Work reviewing two files with one viewed and a pending line comment, using a simulated project](review.png)

## Interaction and visual references

- [Bear Quick Open](https://bear.app/faq/how-to-search-notes-in-bear/) and
  [Linear search](https://linear.app/docs/search) informed the distinction
  between jumping anywhere and narrowing one list. Use `Cmd/Ctrl+K` for
  commands, sessions, notes and `#tags`. Use `/` to focus the current
  workspace's search. The palette samples up to 200 notes.
- [Obsidian's graph](https://obsidian.md/help/plugins/graph) pairs the network
  with filters. Here the type key sits below the canvas so the labels stay
  visible on small screens. List and graph remain adjacent views.
- [GitHub's file review](https://docs.github.com/en/pull-requests/how-tos/review-pull-requests/reviewing-proposed-changes-in-a-pull-request)
  informed the Viewed counter. These marks are temporary. They never
  authorize a patch, a commit or a push.
- The [W3C modal pattern](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/)
  informed focus containment and Escape behavior. On phones a new inspector
  closes the navigation drawer and returns focus to its trigger on dismissal.

Warm paper and dark graphite backgrounds distinguish the reading surface
from navigation. Rules align dates, counts and file changes. The orange
accent picks out the current location and primary action. The contour
drawing on Home and stacked sheets in Setup and Work are inline SVGs.
The app serves fonts and artwork locally.

## Verification and costs

The comparison used compiled builds of `8307356` and this version with
`bun run scripts/measure-interface.ts --json` on Linux with Chromium and the
example bundle. Counts below are uncompressed bytes. Home totals cover
scripts, styles and fonts. The last two rows cover all app routes, including
assets loaded on demand.

| Resource | Before | After |
| --- | ---: | ---: |
| Home scripts | 282,929 | 212,383 |
| Home styles | 65,956 | 76,486 |
| Home fonts | 48,256 | 88,660 |
| **Home total** | **397,141** | **377,529** |
| App JavaScript | 724,588 | 750,095 |
| App CSS and tokens | 85,865 | 101,694 |

Loading Settings on demand offsets the extra styling and the local
monospace face on Home. The [limits](../../scripts/interface-budgets.ts)
allow 752 kB of JavaScript and 104 kB of CSS across all routes. Home now
has a 220 kB script limit and a 390 kB combined limit. The browser smoke
test enforces both on a fresh brain.

The compiled sweep covers both themes at 375, 900 and 1440 pixels. It checks
overflow, control names, 24 pixel targets, reduced motion and idle traffic.
The simulated 500-step Work thread kept the typed message intact. Use
`bun run smoke:browser` for the keyboard, offline and approval regressions.

For a human follow-up, observe the first save without mentioning AI, ask
someone to reopen a filtered result, and have a reviewer explain what will
happen before each final approval. Record outcomes with the
[session protocol](../USABILITY.md).
