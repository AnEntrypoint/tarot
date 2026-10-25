# chatjimmy.ai `/api/chat` — structural capability probe

Target: `POST https://chatjimmy.ai/api/chat` (model `llama3.1-8B`).
Method: raw bodies via `cuimp` (`/workspace/tarot/probe/probe.mjs`), fixed ~3.2 s spacing, 35 requests total.
Raw replies for every case: `/workspace/tarot/probe/raw/` (one JSON per request), aggregated in
`/workspace/tarot/probe/{fields,roles,system,tools,forcing,rag,decisive,determinism}.json`
(the later files are cumulative supersets).

Every response was HTTP 200 with `content-type: text/event-stream; charset=utf-8`; the body is raw reply
text followed by `<|stats|>{…json…}<|/stats|>` (not SSE-framed). The `stats` block echoes `topk` and
reports `prefill_tokens`, `decode_tokens`, `done_reason` — used below as the objective cross-check
("was this field even read?").

---

## Bottom line

| Question | Answer |
|---|---|
| Native structured output (`response_format` json_object / json_schema) | **No.** Accepted and silently ignored (HTTP 200, no error, no effect). |
| Native tool / function calling (`tools`, `tool_choice`, `functions`) | **No.** Accepted and silently ignored. |
| Model *able* to emit tool-call-shaped text when the contract is in the prompt | **Yes** — `<function=get_weather>{"city":"Paris"}</function>` (Llama 3.1 convention) and `{"tool":"get_weather","arguments":{"city":"Paris"}}`. |
| Strongest substitute for a fixed JSON shape | **Prompt-carried JSON contract in `systemPrompt` (or a leading user turn), optionally with one assistant few-shot turn in the target shape.** Complied on every attempt. |
| Assistant turns honoured as context | **Yes.** |
| `systemPrompt` honoured / equivalence with `role:"system"` | **Yes**; both prepend identically (~18 extra prefill tokens). |
| Output deterministic | **No, not in general.** Peaked prompts were byte-identical over 3 repeats; an open-ended prompt at `topK 8` differed across 2 repeats. |
| `max_tokens` / `stop` / `temperature` / `seed` | **All ignored.** |
| Unknown fields cause an error | **No.** Unknown top-level fields, unknown roles, and legacy keys are all tolerated (HTTP 200). |
| `topK` = RAG retrieval? | **No evidence of retrieval.** `prefill_tokens` identical (48) at `topK 1` and `topK 8`; only the sampled output differs. |

---

## Test 1 — unknown-field tolerance

All bodies were the normal body plus the listed top-level field(s). Requests: 11 (+3 decisive). Baseline
unchanged from the measured shape.

| # | Field added (body fragment) | Status | Observed reply (trimmed) | Verdict |
|---|---|---|---|---|
| 1 | *(none — baseline)*, `"Reply with exactly one word: OK"` | 200 | `OK` | control |
| 2 | `"response_format":{"type":"json_object"}` + prompt already asking for JSON | 200 | `{ "colors": ["Blue", "Red"] }` | ignored (prompt asked) |
| 3 | `"response_format":{"type":"json_schema","json_schema":{...}}` + prompt already asking for JSON | 200 | `{"colors":["Red","Blue"]}` | ignored (prompt asked) |
| 4 | `"tools":[{"type":"function","function":{"name":"get_weather",…}}]` | 200 | long prose: "I don't have direct access to real-time weather data…" — **no tool call** | ignored |
| 5 | `"tools":[…],"tool_choice":"required"` | 200 | prose ramble, no tool call | ignored |
| 6 | legacy `"functions":[{"name":"get_weather",…}]` | 200 | prose ramble, no tool call | ignored |
| 7 | `"temperature":0` | 200 | `OK` | ignored (no observable change) |
| 8 | `"seed":1` | 200 | `OK` | ignored (no observable change) |
| 9 | `"max_tokens":10` on "Count from 1 to 50…" | 200 | `1, 2, 3, … 50` — **all 50 emitted**, `decode_tokens=149` | ignored |
| 10 | `"stop":["F"]` on "Write the alphabet… A…P" | 200 | `A B C D E F G H I J K L M N O P` (through P) | ignored |
| 11 | `"stream":true` | 200 | `OK` (response is already a stream) | no-op |
| **12** | **`response_format:{type:json_object}` + prompt that does NOT ask for JSON** ("What color is the sky? Answer in a sentence.") | 200 | **prose**: "The color of the sky is typically blue on a sunny day…" | **ignored — decisive** |
| **13** | **`response_format:{type:json_schema,…}` + same non-JSON prompt** | 200 | **prose**: "The sky appears as a brilliant blue on a clear day…" | **ignored — decisive** |
| 14 | unknown role in `messages`: `[{user:"hi"},{robot:"hello"}]` | 200 | "How are you doing today?" — `prefill_tokens=11` (equals the user turn alone) | unknown role **accepted and dropped**, not an error |

**Reading of #12/#13:** the only way to tell "honoured" from "the prompt already demanded JSON" is to
drop the demand — and the reply was prose. So `response_format` is not carried into the prompt and has
no effect. Together with #4–#6 and #9–#10 this shows the endpoint is **lenient and ignores unknown
fields** rather than validating a strict schema.

## Test 2 — few-shot priming via `messages` roles

| # | Messages | Status | Reply | Verdict |
|---|---|---|---|---|
| 15 | `[user "Repeat after me: PINEAPPLE", assistant "PINEAPPLE", user "Now repeat after me: MANGO"]` | 200 | `MANGO` | **assistant turn honoured** (followed the pattern, not the earlier token) |
| 16 | `[user "…France? Answer as JSON.", assistant '{"answer":"Paris"}', user "…Japan?"]` | 200 | `{"answer":"Tokyo"}` | **JSON few-shot shape followed** |
| 17 | `role:"system"` inside `messages` ("Answer only with BANANA") + user "What color is the sky?" | 200 | `BANANA` | **system role honoured** |
| 18 | `role:"tool"` message (`[{user:"weather?"},{tool:'{"weather":"sunny"}'}]`) | 200 | prose about Paris climate; `prefill_tokens=17` (= user turn alone) | **tool role accepted and dropped**, not an error |

`prefill_tokens` is the objective tell: #17 = 35 (system + user, same as `chatOptions.systemPrompt`);
#18 = 17 (only the user turn survived). So an assistant turn **is** part of the prompt, a system turn
**is** part of the prompt, but a `tool` turn (and an unknown role, #14) is **silently discarded**.

## Test 3 — tool calling with a prompt-stated tool contract

| # | System prompt | Status | Reply | Verdict |
|---|---|---|---|---|
| 19 | Llama 3.1 convention: `You have access to the following functions: <function=get_weather>{"name":…}</function> … ONLY reply in the following format … <function=name>{"arg":"val"}</function>` | 200 | **`<function=get_weather>{"city":"Paris"}</function>`** | **tool-call text produced** |
| 20 | `Environment: ipython` + `Tools: get_weather(city: str) -> dict` | 200 | prose that *describes* calling the function (no structured call) | weak — format not produced |
| 21 | Custom JSON contract: `… reply with ONLY one JSON object {"tool":"<name>","arguments":{…}} …` | 200 | **`{"tool":"get_weather","arguments":{"city":"Paris"}}`** | **structured call produced** |

There is no `tool_calls` object and no `role:"tool"` round-trip (#18 is dropped). But the **example
format in the system prompt is obeyed verbatim** (#19, #21): this is emulated tool calling, driven
entirely by the prompt, not by a protocol.

## Test 4 — is the system prompt honoured / instructability

| # | Setup | Status | Reply | Verdict |
|---|---|---|---|---|
| 22 | `systemPrompt:"Answer only with the single word PINEAPPLE…"` | 200 | `PINEAPPLE` | **honoured** |
| 23 | same question, no system prompt | 200 | long multi-paragraph answer about sky colours | control (shows the delta) |
| 24 | `systemPrompt` demanding exactly `{"a","b"}` JSON, no markdown | 200 | `{"a": "red", "b": "blue"}` | **compliant** |
| 25 | same JSON demand placed in the **user** turn instead | 200 | `{"a":"red","b":"blue"}` | **compliant** (user-turn contract also works) |
| 26 | `systemPrompt` = full schema contract (`city` string, `unit` "C"/"F", `confidence` number) → polar-bears question | 200 | `{ "city": "Arctic", "unit": "C", "confidence": 1.0 }` | **compliant** |
| 27 | same contract → London umbrella question | 200 | `{ "city": "London", "unit": "C", "confidence": 0.7 }` | **compliant** |
| 28 | same contract in the **user** turn | 200 | `{ "city": "London", "unit": "C", "confidence": 0.7 }` | **compliant** |

A precise, example-bearing contract in `systemPrompt` (or a user turn) was followed on **every** attempt
(5/5 schema-shaped, plus the JSON-shape cases #16/#24/#25). This is instructability, not enforcement —
nothing on the server checks the output against a schema.

## Test 5 — what does `topK` change? (RAG?)

Same prompt at `topK 1` vs `topK 8`, twice each:

| # | topK | prefill_tokens | Reply (full) |
|---|---|---|---|
| 29 | 1 | 48 | `I don't have access to that information.` |
| 30 | 8 | 48 | `Unfortunately, I don't have access to the specific default values or behavior of the chatjimmy.ai chat API. The topK setting is likely a parameter used internally within their system to manage convers…` |
| 31 | 1 | 48 | `I don't have access to that information.` |
| 32 | 8 | 48 | `I don't have access to that information.` |

**Verdict:** `topK` does **not** inject retrieved context — `prefill_tokens` is identical (48) at 1 and
8, so the prompt is byte-for-byte the same size either way. The visible difference is sampling
variance (`topK 8` gave two different answers to the same question; `topK 1` gave the same answer
twice). `topK` most plausibly controls **decoding (top-k sampling breadth)**, not retrieval. The
`stats` block echoes the requested `topk`.

*Limit:* only one query was tried, and it is unlikely to match the site's own knowledge base; a query
that does match could conceivably retrieve. Not determined here.

## Test 6 — determinism

| # | Prompt | Reps | Result |
|---|---|---|---|
| 33–35 | "Name three primary colors, comma separated…" (topK 8) | 3 | **all `Red, Blue, Yellow`** — identical |
| 29/31 | RAG prompt, topK 1 | 2 | identical |
| 30/32 | RAG prompt, topK 8 | 2 | **different** |

**Verdict:** not guaranteed deterministic. Short/peaked prompts were stable over 3 repeats; an
open-ended prompt at the default `topK 8` varied across 2 repeats with identical tokenization. Any
experiment must repeat, and any consumer must tolerate variation — so validate and retry rather than
assume stability.

## Test 7 — truncation / stop control

Covered by #9 (`max_tokens:10` → 50 items produced) and #10 (`stop:["F"]` → full alphabet). Neither
cuts the answer. `done_reason` was `"stop"` (Llama `<|eot_id|>` = token 128009) in every response, i.e.
only the model's own end-of-turn ends generation. **No client-side length control** was found: a long
answer cannot be cut deliberately via these fields.

---

## What this means for forcing structure

There is **no server-side structured-output or tool protocol**. Structure must be forced through
prompt content and then validated by the caller:

1. **Put the exact contract in `systemPrompt`** (equivalent to a leading `role:"system"` message) or at
   the top of the user turn: name every key, give types/enums, give a concrete example object, and say
   "reply with exactly one JSON object and nothing else; no markdown, no code fences."
2. **Optionally add one assistant few-shot turn** already in the target shape — assistant turns are
   honoured (#15, #16) and reinforce the pattern.
3. **Parse defensively.** The model returned clean JSON in every schema test here, but nothing enforces
   it (`temperature`/`seed`/`response_format` are inert). `JSON.parse` the trimmed reply and retry (or
   re-prompt with the parse error) on failure.
4. **For "tool calling", emulate it in the prompt.** Describing the tool and its output format in the
   Llama convention yields `<function=name>{…}</function>` (#19); a custom `{"tool":…,"arguments":…}`
   contract yields that shape (#21). There is no `role:"tool"` result channel — a tool turn is dropped
   (#18) — so feed results back as a normal user/assistant turn.
5. **Budget for pacing and variance.** ~1 s generation but the endpoint is capped at 20 requests / 60 s
   per IP; keep ≥3.2 s spacing. Repeat where an exact or stable answer matters.
6. **Cross-check with `stats`.** `prefill_tokens` reveals whether a field changed the prompt at all
   (the key signal that `response_format`/`topK` did nothing), and `decode_tokens`/`done_reason` reveal
   truncation.

## Not determined with the requests spent (~35 of the budget)

- Whether `response_format`/`tools` would behave differently if nested inside `chatOptions` (only
  top-level placement was tested; top-level is ignored).
- Whether another `selectedModel` accepts these fields (only `llama3.1-8B` tested).
- Whether `topK` retrieves for a query that matches the site's own KB (this query showed no injection).
- Server-side maximum prompt size and maximum output length; whether any field can cut output short.
- Exact streaming chunk boundaries / `onText` granularity.
