# The batch process

`batch.mjs` walks **every** unordered 3-card draw over the 78-card deck, asks the endpoint
for each one with the winning setup (`promptFor` — all sourced wording, relations forbidden),
and appends one JSONL record per draw. It is built to be interrupted, resumed and split
across several IPs, because a full pass is a multi-day job.

It does not run itself. Nothing is sent without `--yes`.

## The size of the job

| orientation mode | draws | at the default pace |
| --- | --- | --- |
| `upright` | C(78,3) = **76,076** | ~72 h |
| `all` (all 8 inversion combinations) | **608,608** | ~24 days |
| `sampled` (`--reversed 0.5`) | 76,076 | ~72 h |

The pace comes from the endpoint's own limit — 20 requests per rolling 60 s per IP
(`chatjimmy-rate-limits`). `--min-interval-ms 3400` is 17.6/min, which leaves room for the
retry a re-ask costs. Split the work by IP with `--shard`/`--shards`; each shard is an exact
disjoint slice of the same enumeration, so the shards compose into the whole with no overlap
and no gap (locked by a test).

## Plan first

```
node batch.mjs --dry                 # print the plan and the first draws, send nothing
node batch.mjs                       # same, plus "Nothing sent. Re-run with --yes"
node batch.mjs --report              # summarize a draws file that already exists
node batch.mjs --yes --limit 20      # a real, bounded run
node batch.mjs --shard 0 --shards 8 --yes         # one worker of eight
```

`--dry` and a bare invocation print the deck, the draw count, the wall-clock estimate, the
output file and the first three keys, so the plan can be checked before any request is spent.

## Flags

| flag | default | meaning |
| --- | --- | --- |
| `--out DIR` | `runs/batch` | where the draws and state files go |
| `--deck PATH` | `reference/deck.json` | the 78-card table |
| `--shard K` `--shards N` | `0` / `1` | which slice of the enumeration this process owns |
| `--orientations MODE` | `upright` | `upright`, `all`, or `sampled` |
| `--reversed P` | `0.5` | reversal chance, `sampled` mode only |
| `--seed S` | `0` | seed for `sampled`; same seed reproduces the same shard of draws |
| `--limit K` | none | stop after K draws, counted after sharding |
| `--keywords K` | all | cap the Waite phrases per card; the full list is the measured winner |
| `--topk K` | 8 | sampler breadth |
| `--model ID` | `llama3.1-8B` | |
| `--retry-echo N` | 1 | re-ask this many extra times when a reply echoes or misses |
| `--concurrency K` | 6 | draws in flight at once; request starts stay paced by `--min-interval-ms` |
| `--min-interval-ms MS` | 3400 | pacing between requests |
| `--dry` | | plan only, no requests |
| `--report` | | summarize an existing draws file, no requests |
| `--yes` | | required to send anything |

## Output and resume

- `draws-<shard>-of-<shards>.jsonl` — one JSON object per completed draw, appended, never
  rewritten. Each record carries `key`, `index`, the three cards with position and
  orientation, `factsInjected` (the system prompt), `prompt`, `correlations`, `reply`,
  `tokens`, `stats`, `latencyMs`, `attempts`, and the `assess` verdict (`usable`, `echoes`,
  `missing`, `invented`). It is the same shape the reader records, so the existing
  inspection helpers read it too.
- `state-<shard>-of-<shards>.json` — written at the end and on `SIGINT`/`SIGTERM`: counts,
  last index, records in the shard, what remains, and the exact `resumeWith` command.

Resume is by key: the JSONL is read at startup into a set of completed keys, and any draw
already present is skipped. Interrupting is therefore free — a half-written final line is
discarded on the next read rather than corrupting the file, and the in-flight request is
allowed to finish before the loop stops.

`runs/batch/` is gitignored: hundreds of MB of records that `batch.mjs` regenerates.

## What it does not do

- It does not judge the replies. It records the `assess` verdict and the raw reply; grading
  against the literature stays in the caller, as everywhere else here.
- It does not parallelize inside one process. The endpoint's limit is per IP, so the unit of
  parallelism is the shard, one process (or one host) per IP.
- It does not merge shards. `cat draws-*-of-N.jsonl` is the merged corpus; keys are unique
  across shards by construction.
