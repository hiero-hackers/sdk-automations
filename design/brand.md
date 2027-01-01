# Brand

<p align="center"><img src="brand/wordmark.svg" alt="Hammock" width="720"></p>

Hammock takes the repetitive contributor-facing work off a repository's maintainers, who get back to
the work only they can do. A hammock holds you up because both ends are tied to something that does
not move: here, one reviewed file and a recorded reason for every decision.

## 1. The name

| Where | What is written |
|---|---|
| prose, headings, artwork, the Action's display name | Hammock: one capital, no article |
| the workflow a repository adds | `hammock.yml` |
| the configuration file a repository adds | `hammock.yml`; `sdk-automations.yml` is still read where there is none |
| the repository and the Action's path | `hiero-hackers/hammock` |
| package names, the user agent, the maintainers' team | `sdk-automations`, unchanged (D287) |

## 2. The mark

The icon is a hammock: a striped bed between two spreader bars, roped to a hook at each end. In the
wordmark the hammock is the crossbar of the H, and the M's hang the same way.

| File | Use |
|---|---|
| [`wordmark.svg`](brand/wordmark.svg) | the head of a page, 240 pixels wide or more |
| [`icon.svg`](brand/icon.svg) | everywhere smaller, down to 16 pixels |
| [`icon.png`](brand/icon.png) | an avatar or an App's logo, where GitHub takes no SVG; exported from `icon.svg` at 512 pixels |

- Keep the background, the colours and the proportions. Neither file is recoloured for a dark theme.
- Leave the width of one bar, or one letter's stroke, clear on every side.
- The letters are drawn, so there is no font to install or license.
- `action.yml` uses `sun` in `yellow`: GitHub offers a closed list of icons, and no hammock is on it.

## 3. The palette

| Name | Hex | Use |
|---|---|---|
| Lagoon | `#0B4A5A` | the background, and text on Surf |
| Surf | `#E4F5F2` | the ropes, the bars, the letters, and text on Lagoon |
| Mango | `#FFB52E` | the hammock; an accent on Lagoon |
| Hibiscus | `#BA194A` | the hammock's stripe; an accent on Surf |

| Pair | Contrast | Text |
|---|---|---|
| Surf and Lagoon | 8.7:1 | any size |
| Hibiscus and Surf | 5.6:1 | any size |
| Mango and Lagoon | 5.6:1 | any size |
| Mango and Hibiscus | 3.6:1 | large only |
| Hibiscus and Lagoon | 1.6:1 | never |
| Mango and Surf | 1.6:1 | never |

## 4. The voice

Calm, plain and exact. Say what happens, to what, and when.

| Write | Not |
|---|---|
| "Nothing changes on GitHub until the file says `active` and the workflow sets `arm-writes`." | "Totally safe, out of the box!" |
| "A close comes only after a warning and its grace period." | "Hammock sweeps away stale pull requests." |
| "The configuration was rejected, so nothing was decided." | "Oops! Something went wrong." |

- **The metaphor stops at the name, the artwork and a page's opening lines.** It never appears in a
  comment, a label, an error or a job summary: the person reading may be losing an assignment.
- Hammock takes work off maintainers. It never replaces them, and contributors are never the burden.
- Claim only what the Action does today.
