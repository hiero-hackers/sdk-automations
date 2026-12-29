---
name: repo-docs
description: How a markdown page reads in this repo — the user docs in docs/, the README, CONTRIBUTING and the design pages — what a page holds, what is cut, where a fact lives, and what to check before trimming, renaming or deleting one. Use when writing, trimming, merging or reviewing a markdown page here.
---

# How a page reads in sdk-automations

For `docs/`, `README.md`, `CONTRIBUTING.md` and `design/`. A capability's design page is
`capability-design`; a comment is `docstrings`.

## What a page holds

A title, then sections of tables, code blocks, diagrams and the rules a reader acts on.

| Cut | Keep instead |
|---|---|
| a status banner, or an intro that says what the heading says | nothing |
| prose that tells the reader how to read a table | the table, and a legend for a column's values |
| anything between a heading and its generated block | the block, byte for byte |
| history: "used to", "earlier", dates, session or study names | the register row, by number |
| the reason for a rule a register row already gives | `(D76)` |
| a second copy of another page's fact, example or walkthrough | a link to its home |
| a hand copy of a type or a list that no check reads | the source file's path |
| a sentence about what the test suite locks | the check |
| a page that only lists a folder's files | file names that say what they hold |

## One home per fact

- A page that restates another page, the register or generated output is merged or dropped.
- A rule with no other home stays, in the fewest plain words.
- The register (`design/constraints.md`, `design/history/`) is never edited to shorten it.

## Before trimming, renaming or deleting

1. `git grep` the page's name. Code comments, tests and error messages cite pages and `§` numbers.
2. Keep every numbered heading and its number. Cut inside a section; never renumber.
3. Keep a heading another file links to by anchor, word for word.
4. Read the check that reads the page (`packages/dev/checks/test`) and keep what it pins. A check
   that pinned what was deliberately removed goes in the same change.
5. An item under "declined" or "open" goes only if a register row holds it.
6. Run `pnpm test:repo`; `pnpm contracts` repairs a generated block.

## Limits

- The root README and each package's: 60 lines (`packages/dev/checks/test/bare-bones.test.ts`).
- Every `pnpm` command CI runs is named in `CONTRIBUTING.md` or the README
  (`packages/dev/checks/test/docs.test.ts`).
- Prettier does not format markdown. Wrap at about 100 columns.
