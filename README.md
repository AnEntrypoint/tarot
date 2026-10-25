# tarot prompt search

Goal: the **least verbose, most instructive prompt** that makes chatjimmy.ai
(llama3.1-8B, 20 requests per rolling 60 s per IP, topK 1..8) explain a **random**
3-card draw — Situation / Action / Outcome — while staying grounded in tarot
literature and pulling out every valid cross-card correlation the caller can support.

**Result: `template.md`** for the prompt, and `read.mjs` + `reading.mjs` for the reader
that builds it from whatever cards were dealt. 51 replies across seven rounds; the
winning prompt was found against one fixture draw, then everything tuned to that draw
was replaced by a per-draw lookup or evaluation (see `template.md`, "Reading a random draw").

## The tuning fixture

The prompt search needed a fixed draw to compare variants against. It was never the
deliverable, and no card name survives into the reader.

`draw.json` — Rider-Waite-Smith:

| position | card | orientation |
| --- | --- | --- |
| Situation | Eight of Cups | upright |
| Action | The Hermit | upright |
| Outcome | Six of Cups | upright |

Chosen for correlation surface: two Cups (Water) bracketing a Major, an 8-9-6 rank
movement, and a Water / Virgo-earth / Water element sandwich. Note what that choice hid:
it has an upright card only, two of one suit, and a Major — so the reader had to learn to
handle all-reversed draws, all-major draws, all-different-suit draws and repeated ranks
without assuming any of them.

## Layout

- `harness.mjs` — runs a variant file against the endpoint and records reply, tokens,
  latency and JSON validity: `node harness.mjs variants/<file>.json runs/<out>.json`.
  Pace with `CJ_MIN_INTERVAL_MS=3300` when sharing the IP budget.
- `score.mjs` — grades a *recorded* run against the literature reference: per-card key facts,
  Golden Dawn attribution matches, reference-supported correlations, **out-of-draw
  fabrications** (a suit, element, planet or sign the draw does not contain) and claims
  the reference marks unsupported: `node score.mjs runs/<out>.json reference/three-cards.json`.
  `harness.mjs`, `draw.json` and `variants/` are the historical prompt search, bound to the
  fixture draw by design — that is what made the variants comparable. None of them is part of
  the reader path, and `score.mjs` is not a live validator; `fabrications` in `reading.mjs` is.
- `read.mjs` + `reading.mjs` — read a **random** draw: look up the dealt cards in
  `reference/deck.json`, build the prompt, call the endpoint, parse the sentences, and
  attach the correlations the *caller* computed. `node read.mjs` deals a random draw;
  `--cards "X|Y|Z"` fixes one, `--seed N` reproduces one, `--reversed P` allows reversals,
  `--dry` prints the prompt and the rules without spending a request, `--n K` deals K draws.
- `batch.mjs` — the win set instead of a random draw: enumerate all 76,076 upright 3-card
  draws (608,608 with every inversion combination), ask each one with the same winning
  setup, and append one JSONL record per draw. Shardable by IP, resumable by key, refuses
  to send anything without `--yes`. See `batch.md`.
- `tests.mjs` — `node --test tests.mjs` (36 tests) locks the rule engine, the prompt shape,
  the fabrication check and the draw enumeration, so the behaviour is verified without
  touching the endpoint.
- `fixtures/test-deck.json` — hand-made deck for those tests, covering the cases a random
  draw produces: all majors, all minors, court cards, an Ace, a repeated rank, consecutive
  ranks, reversals.
- `variants/r1.json`, `r2a.json`, `r2b.json`, `r3s.json`, `r4.json`, `r5.json`, `r6.json`,
  `r7.json`, `r8.json` — every candidate prompt, each carrying the hypothesis it tests.
- `reference/three-cards.json` — the fixture draw's verified facts, with sources and quotes.
- `reference/deck.json` — the same facts for all 78 cards, which is what a random draw needs.
- `runs/` — raw results, kept so any claim here can be re-checked. `runs/random-99.json`
  and `runs/ab-keywords.json` are the generalized reader's own evidence: three random draws
  from the CLI, and the keyword-count A/B (both include the raw replies, so either can be
  re-graded without spending a request).
- `probe/` — the endpoint capability probes from the first round, with their raw responses.
- `.dump.py <run> <ids...>`, `.ref-show.py`, `inspect.py` — inspection helpers over the
  recorded runs and the reference.

## Protocol

1. Establish what the endpoint supports structurally before designing prompts around it.
2. Run the variant set against the fixed draw, recording tokens as well as content — a
   prompt costing 40 more tokens to gain one correlation is a loss at scale.
3. Score mechanically, then **read the finalists**: a count cannot tell a valid
   correlation from a plausible-sounding wrong one.
4. Keep the winner as a template with its measured numbers, not as an impression.

## Honesty rules

- Every literature fact in `reference/` carries a source and a short quote. An empty
  field beats an invented citation.
- Where sources disagree, record the disagreement rather than picking a winner.
- A reply that sounds grounded is not evidence of grounding. The counts are, and they
  are computed against `reference/`.

## What the endpoint actually does (51 replies)

Measured, not inferred:

- **No structured-output mode and no tool calling.** `response_format`, `tools`,
  `functions` and `tool_choice` are all ignored. The only lever is an exact contract in
  `chatOptions.systemPrompt` plus a few-shot `assistant` turn, and it is unenforced —
  the caller must parse and retry.
- **A JSON contract only holds with a filled few-shot example.** Without one, 1 of 8
  replies matched the requested shape (x02 answered as if handed a developer spec: "It
  seems like you want to create a deck of tarot cards…"). With one, 4 of 6 did. The same
  request written as **fixed lines rather than JSON was followed 6/6** without any example.
- **The few-shot example poisons content, and not only by word.** An example over
  unrelated suits still leaked *positionally*: its "a truce held by force" for Two of
  Swords came back as "a truce is lost" for Eight of Cups, and its stray ranks came back
  as "Cups three to ten" for a spread holding eight and six. The worst case fabricated
  three links naming Swords, Pentacles and Wands — **no suit in the draw at all** (y06).
- **Fewer constraints means dropped content, not concision.** The shortest valid JSON
  (x08, 334 chars) was short because it silently omitted the third card. A completeness
  guard fixes the omission (y01) but not the emptiness.
- **The model has no card knowledge of its own.** Across rounds one card's meaning drifted
  freely: Eight of Cups returned as "a truce is lost", "a final goodbye", "a journey ends
  in a place that used to be home", "the last goodbye". For The Hermit it reliably reaches
  for the *modern* reading (solitude, introspection, guidance); the reference's Waite quote
  is "prudence, circumspection; also and especially treason, dissimulation, roguery,
  corruption".
- **Giving it the facts makes it accurate per card and does not make it relate cards.**
  With every fact injected (z01) it restated the given values, added an invented
  `"major":"VII"` for a card that is not a Major, and produced no relations at all. The one
  reply that got all three attributions right (z04) still fabricated a title and padded
  with junk tokens.
- **Facts in the user turn break it.** Position matters: the same facts in the system
  prompt produce an answer; in the user turn beside the draw, the reply collapsed to a
  66-character restatement of the draw.
- **Injecting the correlation *rules* as well is what stops fabrication.** Rounds 1-3
  fabricated freely (up to 7 out-of-draw terms in one reply); once the rules were supplied
  as a closed vocabulary, **every** reply in rounds 4-5 scored 0 fabrications.
- **Every rule offered is a new thing it can be wrong about.** Given the trivial
  "all cards upright" rule it invented an inversion ("One of the cards is inverted in S");
  given the "no codified rank rule" rule it contradicted itself, marking the rule
  "supported" while explaining that it cannot apply. Two substantive rules beat four.
- **It confirms supplied rules and cannot justify them.** Identical prompts produced
  R1 confirmed 3/3 times and R2 2/3, with the *reasons* varying between right and wrong.
  The correlation logic has to stay in the caller.
- **It is not deterministic.** Two identical requests (y05, y06) returned one invalid and
  one valid JSON, differing in content; identical prompts in round 5 spanned 154-429 reply
  characters.
- **It is a rule-agreer, not a rule-checker — the finding that shaped the winner.** Asked
  to verdict supplied rules across three fresh draws (12 verdicts, 4 correct) it fabricated
  structure to say "supported": it invented a suit named "Major" for three Major cards,
  called The Star a Minor, wrote "R1: supported - S and O share a suit" beside a READ
  saying they have different suits, and asserted "Major (Wands) outsits Minor (Swords)" for
  a draw with neither. Asked about a trivial "all cards upright" rule it invented an
  inversion. **Prompting it for a judgement is worse than not asking**; the winning prompt
  therefore forbids relations outright.
- **What it does well, given sourced wording, is render it.** Facts injected with Waite's
  own phrasing plus "one sentence per card, then READ, no relations" produced 340-354 chars
  of reply with no fabrication and sentences traceable to the injected wording ("deserting
  the cups of one's felicity", "prudence, circumspection"). Grounding tracks exactly what is
  injected: given only suit/rank/element for a draw, it falls back to its own card meanings.
- **More injected *fields* make it worse; more injected *wording* does not.** Re-run against
  the fuller reference: adding the Sephirah (Hod, Tiphareth) and the Hermit's path to the
  identical prompt degraded it — one run re-emitted each whole fact line and then a sentence
  for it (1070 chars / 538 tokens, garbled), where the clean fact line gave 333 chars of
  prose. But when the same field is merely given all of its sourced phrases (6 replies, 3
  random draws, `runs/ab-keywords.json`), the full list beat a 2-phrase cap: 3 of 3 usable
  against 1 of 3, 0 of 9 sentences echoing the fact line against 6 of 9, 0 fabrications
  either way, and 321 reply tokens against 314. Short fact lines are easy to copy verbatim;
  the full list costs ~2% more tokens and buys a reading instead of a recitation. The cap is
  still available as `keywordsFor(card, limit)`.
- **An echo is a format, not a vocabulary.** `isEcho`'s first version flagged a sentence
  when 75% of its words came from the card's keywords or name, which flagged every *good*
  sentence — a grounded sentence necessarily reuses the injected wording. It now tests for
  the fact line's own markers (`|`, `GD:`, `Waite:`, `rank <n>`, `Major <n>`) with a 0.9
  content-word overlap as a fallback. The first version made all three clean random draws
  (seed 99) read as unusable; the fixed one reads all three as usable, which is correct.
- **The failure mode of the winning prompt is echo, not invention.** One run in four
  restated the fact line as if it were the sentence ("S: Eight of Cups | Abandoned Success,
  Saturn in Pisces, decline of a matter"); the other three wrote real sentences. Parse for
  shape and re-ask.
- **Net: no reply produced a correlation the prompt had not supplied.** Grounding, structure
  and every relation belong in the caller; the fluent per-card sentence and the reading come
  from the model. The winning prompt is in `template.md`.
- **A closed fact set makes fabrication detectable, with one gap.** Every out-of-draw
  suit, element, planet or sign is mechanically flaggable — but a reply that uses an
  *in-draw* term wrongly ("all three cards are Water", when the Hermit is Earth) passes
  that check, so element and suit claims need validating against the fact table itself.
  Generalized in `reading.mjs` as `fabrications(draw, reply)`: the closed set is the tarot
  vocabulary itself (suits, elements, planets, signs, 22 Majors, 56 Minors), the allowance
  is what the dealt cards justify, and card names are matched longest-first so an invented
  `Ace of Wands` is not excused by a draw that only holds the suit `Wands`.

## Reference notes that shape the grading

The verified reference (`reference/three-cards.json`, 7 rules, 4 disagreements, every source
with a URL and an exact quote) settles these:

- The 3-card Situation/Action/Outcome spread is **not Waite's** (he documents the Celtic
  Cross and two larger methods); it is a later convention.
- Waite's only codified rank device is recurrence of the *same* rank, so an 8-9-6 arc is
  reader-supplied and is graded as unsupported, not as a hit. Comparing 8 and 6 (Minor
  ranks) with IX (a Major's numeral) also **crosses two systems Waite keeps separate**.
- The element sequence is Water (Situation) - Earth (Action) - Water (Outcome), from
  "Cancer, Scorpio, Pisces = Water = Cups" and "to Earth belong Taurus, Virgo, Capricornus".
  The attribution is sourced; the sequence-as-reading-device is not Waite's.
- The Hermit's position is sourced two ways: Waite has Trumps outrank small cards, and the
  Golden Dawn makes the path Chesed (Mercy) to Tiphareth (Beauty) — "Jupiter acting through
  Virgo upon Sol" (Regardie).
- The long Golden Dawn "Lord of …" forms are now **sourced from Book T**, not invented —
  but which form a reading should use is recorded as a disagreement, so a reply using either
  is not counted as a fabrication.
- Elemental dignities are not in Waite at all; a reply claiming one is flagged. Reversal
  handling is likewise recorded as a disagreement rather than resolved.
