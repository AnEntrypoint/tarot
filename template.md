# The winning prompt (measured)

The least verbose, most instructive prompt found for a grounded 3-card reading from
chatjimmy.ai (`llama3.1-8B`), after 51 replies across seven rounds. The rounds,
hypotheses and raw replies are in `runs/` and `variants/`; the grading method and the
full findings are in `README.md`.

**The headline finding is negative and it drives the design: this model will not supply
correlations, and asking it to judge one produces fabrication.** So the correlations come
from the literature table, and the model is used for the one thing it does well — rendering
sourced per-card text into fluent prose.

## The prompt

The prompt is **built from the draw**, not written for one. Two templates, both fixed; the
only thing that varies is the facts, looked up per card and emitted with the source wording.
`promptFor(draw)` in `reading.mjs` produces both halves. What follows is the output for the
fixture draw, as an example rather than a required content.

**System prompt** — the facts for the three dealt cards and nothing else. This is the real
`reference/deck.json` output for the fixture draw, verbatim:

```
Facts:
S Eight of Cups | Cups rank 8 | Water | GD: Abandoned Success, Saturn in Pisces | Waite: marriage with a fair woman, decline of a matter, a matter thought important proves of slight consequence
A The Hermit | Major 9 | Earth | GD: The Magus of the Voice of Power, the Prophet of the Eternal, Virgo | Waite: prudence, circumspection, treason, dissimulation, roguery, corruption
O Six of Cups | Cups rank 6 | Water | GD: Pleasure, Sun in Scorpio | Waite: pleasant memories, the past and memories, looking back, happiness, enjoyment, but coming rather from the past, things that have vanished
```

`Earth` for The Hermit is **derived**, not looked up: the deck records Virgo for that card and
`elementFor` maps the sign. The deck's longer Golden Dawn titles are the sourced Book T forms;
where Book T and Book 78 disagree the reference records the disagreement rather than choosing.

A card with no reversed keywords injected, or an unattributed element, simply drops that
field; a reversed card appends `(reversed)` and swaps in its reversed keywords. Nothing is
padded to a fixed shape.

**User turn:**

```
Draw: Eight of Cups (S), The Hermit (A), Six of Cups (O).
Write one sentence per card using only the facts above, at most 12 words each, each starting 'S:', 'A:', 'O:'.
Then 'READ: ' plus one sentence of at most 25 words about the draw as a whole.
Do not state any relation between the cards.
```

The card names in the user turn are the dealt ones; the three letters are always `S`, `A`, `O`.

The measured runs in `runs/` used a 2-phrase Waite field and wider separators
(`Cups | rank 8 | Water`). The separators are cosmetic; the keyword count is not, and it was
measured separately — injecting every sourced phrase beat capping at 2. See "More wording in
the Waite field is better, not worse".

Note the last line. It is not stylistic: with relations asked for, the model invents them.

## Measured

| | |
| --- | --- |
| reply length | 340-354 chars (~285 reply tokens) |
| latency | 1.3-3.3 s |
| prompt cost | ~110 tokens of system prompt + ~55 of user turn (the system prompt grows with the draw: measured 440-649 chars, ~110-165 tokens, over three random draws) |
| fabrications | 0 (no suit, card, planet or sign outside the draw) |
| grounding | sentences traceable to the wordings injected in the facts ("deserting the cups of one's felicity", "prudence, circumspection") |
| correlations from the model | 0 by design — the caller supplies them |
| usable | 2 of 3 fresh random draws read cleanly; the third echoed (see below) |

A sample reply (p2, 340 chars):

```
S: Success has been abandoned; deserting the cups of one's felicity.
A: The Prophet of the Eternal is a guide with prudence, circumspection.
O: Memories of past pleasures, looking back, things that have vanished, the cups remain.

READ: This draw suggests an introspective and melancholic mood, looking back at lost joys and opportunities.
```

## Why each choice

- **Facts in the system prompt, never the user turn.** The same facts beside the draw in
  the user turn collapsed the reply to a 66-character restatement of the input.
- **Give the source *wording*, not a summary.** Grounding tracks exactly what is injected:
  where the facts carried Waite's phrasing the reply reused it; for a draw given only
  suit/rank/element it fell back to its own (unsourced, sometimes wrong) card meanings.
- **No rule verdicts, and no correlations requested.** See below — this is the finding
  that matters.
- **One sentence per card, then a READ.** A fixed line format was followed 6 of 6 times,
  where the same request as JSON was followed 1 of 8. The READ is the only place the
  three cards are combined, and it is allowed to be a mood rather than a claim.
- **No few-shot assistant example.** It is what makes a JSON contract hold (4/6 vs 1/8),
  but it leaks its wording and its numbers into the same positions of the answer and can
  manufacture whole claims; this format needs no example.
- **Do not enrich the fact line with new fields.** Measured against a fuller literature
  reference: adding the Sephirah (Hod, Tiphareth) and the Hermit's path (Chesed→Tiphareth) to
  the identical prompt made it *worse* — one run re-emitted each whole fact line and then a
  sentence for it (1070 chars, 538 tokens, nearly double) with garbled text ("in a nostalgic,
  happy Scorpio's sunlit past"), where the clean fact line gave 333 chars of real prose. The
  Golden Dawn titles that *are* in the line now are sourced (Book T) and cost nothing
  measurable.
- **More wording in the Waite field is better, not worse — measured.** The rule above is
  about *fields*, not length. Six replies over three random draws, the deck's full sourced
  phrases against a 2-phrase cap on the identical otherwise prompt:

  | | full list | capped at 2 |
  | --- | --- | --- |
  | usable replies | 2 of 3 | 0 of 3 |
  | echoes | 0 of 3 | 3 of 3 |
  | fabrications | 0 | 1 (invented "Strength") |
  | reply tokens | 328 avg | 375 avg |

  The capped runs echoed the fact line verbatim as the sentence and, in the worst case,
  returned 944 chars against the full list's 396 on the same draw. Short fact lines are
  cheaper to copy; full ones force the model to write. `keywordsFor(card, limit)` keeps the
  cap available, and Infinity is now the default.

The failure mode to expect instead of prose is **echo** — the reply restates the fact line
as if it were the sentence ("S: Eight of Cups | Abandoned Success, Saturn in Pisces, decline
of a matter"). It hit 1 of 4 runs of the winning prompt, where the other 3 wrote real
sentences, so parse for shape and re-ask on an echo. Two things raise its rate, both
measured: short fact lines (3 of 3 with a 2-phrase cap) and all-major draws (the all-major
draw echoed under *both* arms, 3 of 3 and 2 of 3 — the only arm to invent a card too).

## The finding that shaped this: it is a rule-agreer, not a rule-checker

The obvious next step — inject the rules as well, and have it check which the draw
satisfies — produces **worse** output than not asking. Three fresh draws, where the rules
either did or did not apply, gave 12 rule verdicts of which 4 were correct:

- Draw of three Majors, where no suit-repeat rule can apply: *"R1: supported - The Fool and
  The Star share a suit (Major)"* — it invented a suit named "Major" to satisfy the rule,
  and in the next line called The Star a Minor to explain why the other rule failed.
- The repeat run contradicted itself inside one reply: *"R1: supported - S and O share a
  suit"* followed by *"READ: The drawn cards have different suits"*.
- Draw of three different suits, no Major: *"R2: supported - Major (Wands) outsits Minor
  (Swords)"* — a Major and a suit assigned to cards that have neither.
- Earlier, offered a trivial "all cards upright" rule, it invented an inversion: *"One of
  the cards is inverted in S"*.

Every one of those is a fabrication produced *by asking for a judgement*: the model treats
a supplied rule as something to agree with. So the correlations in a reading must come from
the reference table, and the prompt must explicitly forbid the model from asserting any
relation — which is why the winning prompt says so in plain words.

The one correlation it reliably *names* when asked (the suit repeat) is also the one the
prompt hands it, which is agreement, not derivation.

## Reading a random draw

The template only works for a random draw if everything that was tuned to one set of three
cards is turned into a lookup or an evaluation. That is `reading.mjs` (pure, no I/O beyond
loading the deck) and `read.mjs` (the thin CLI), and the parts that were fixed to the fixture
draw are gone:

- **The card facts are a lookup.** `reference/deck.json` holds all 78 cards; `factLine` reads
  whichever three were dealt. The fixture draw in `reference/three-cards.json` is now only
  its own reference record, not the source of the injected text.
- **The orientation is dealt, not assumed.** `deal` marks cards reversed at a chosen
  probability and injects the reversed keywords; an upright-only reader was a Chekhov's gun —
  the fixture draw happened to be upright.
- **The correlations are evaluated per draw.** `correlations(draw)` returns all six rules
  with `applies` and a `detail` that is true either way: suit repeat, rank recurrence,
  major-outranks-minor, element sequence, reversals, and the consecutive-rank claim. A draw
  of three Majors returns *no applying rule* rather than a manufactured one; a draw with
  consecutive minor ranks reports them as **not** a Waite rule.
- **The example draw is gone from the prompt.** `promptFor` writes the dealt names into the
  user turn and the dealt facts into the system prompt; no card name is hardcoded.

Verified without spending requests — `node --test tests.mjs` (25 tests) and `node read.mjs
--dry --n 200` over the deck, which builds the prompt and the rules for 200 random draws and
calls nothing. The cases the tests pin are exactly the ones a random draw produces: an
all-major draw applies no suit or weighting rule, court cards and Aces render, repeated ranks
trigger recurrence, consecutive ranks are flagged, reversals switch the keyword set, and an
invented suit/planet/card is caught.

## What is left to the caller

- **The correlations.** All of them, evaluated in `reading.mjs` against the reference rules:
  suit repeat, rank recurrence, major-outranks-minor, element sequence, reversals, and — per
  the reference — the explicit note that a consecutive rank arc is *not* a codified rule and
  must not be presented as one. Each rule carries its `applies` and its `sourced`.
- **Parsing and retry.** Output is not deterministic: identical prompts produced replies
  spanning 154-446 characters, and one repeat dropped the READ line entirely. `parseReply`
  and `assess` mark what is missing and what is an echo, so a re-ask is mechanical.
- **Validation.** `fabrications(draw, reply)` is the closed-set check, per draw and
  independent of the deck file: the closed set is the universal tarot vocabulary (4 suits,
  4 elements, 10 planets, 12 signs, 22 Majors, 56 Minors), the allowance is whatever the
  dealt cards justify (their names, suits, elements, and the planet/sign words in their
  attributions), and matching is longest-first so `Ace of Wands` is not excused by a draw
  that only contains the suit `Wands`. An invented term makes the reply unusable. One gap
  remains: a reply that misuses an *in-draw* term ("all three cards are Water", when the
  Hermit is Earth) passes, because that needs attribution, not term matching.

## Alternatives that lost, and why

- Correlations requested (facts + rules + verdicts): fabrications in exactly the cases where
  a rule did not apply, and self-contradiction. See above.
- Bare prose (`<=70 words`, no facts): fluent, ungrounded, and free to invent suits — up to
  7 out-of-draw terms in one reply.
- JSON with a filled example: shape held 4/6, but the example leaked words, ranks and
  fabricated links naming suits absent from the draw.
- Facts inside a strict JSON contract: it restated the facts, invented a field
  (`"major":"VII"` for a non-Major) and produced no relations at all.
- Asking it to quote the supporting phrase: it quoted the prompt back rather than
  reasoning, and still mislabelled a rule.
- Tool-call framing (`<function=emit_reading>…`): emulable, no better than the line format,
  more tokens.
