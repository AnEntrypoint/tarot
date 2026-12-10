import { appendFile, mkdir, writeFile } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import { createInterface } from 'node:readline'
import { createChatClient, defaultTopK } from '/workspace/cj/src/client.mjs'
import { loadDeck, enumerateDraws, totalDraws, variantsPerDraw, promptFor, correlations, assess } from './reading.mjs'

const args = process.argv.slice(2)
const flag = (name, fallback) => {
  const i = args.indexOf('--' + name)
  return i < 0 ? fallback : args[i + 1]
}
const has = (name) => args.includes('--' + name)

const deckPath = flag('deck', new URL('./reference/deck.json', import.meta.url).pathname)
const outDir = flag('out', new URL('./runs/batch', import.meta.url).pathname)
const shard = Number(flag('shard', 0))
const shards = Number(flag('shards', 1))
const mode = flag('orientations', 'upright')
const seed = Number(flag('seed', 0))
const reversedChance = Number(flag('reversed', 0.5))
const limit = flag('limit', null) === null ? null : Number(flag('limit'))
const topK = Number(flag('topk', defaultTopK))
const model = flag('model', 'llama3.1-8B')
const keywords = flag('keywords', null) === null ? Infinity : Number(flag('keywords'))
const retryEcho = Number(flag('retry-echo', 1))
const concurrency = Number(flag('concurrency', 6))
const minIntervalMs = Number(flag('min-interval-ms', 3400))
const dry = has('dry')
const report = has('report')
const confirmed = has('yes')

if (!['upright', 'all', 'sampled'].includes(mode)) throw new Error('--orientations takes upright, all or sampled')
if (shard < 0 || shard >= shards) throw new Error(`--shard must be 0..${shards - 1}`)
if (!Number.isInteger(concurrency) || concurrency < 1) throw new Error('--concurrency must be a positive integer')

const deck = await loadDeck(deckPath)
const total = totalDraws(deck, { mode })
const mine = Math.ceil((total - shard) / shards)
const planned = limit === null ? mine : Math.min(mine, limit)
const drawsFile = `${outDir}/draws-${shard}-of-${shards}.jsonl`
const stateFile = `${outDir}/state-${shard}-of-${shards}.json`

const wallClock = (draws) => {
  const seconds = Math.round((draws * minIntervalMs) / 1000)
  const [h, m] = [Math.floor(seconds / 3600), Math.round((seconds % 3600) / 60)]
  return `${h}h ${String(m).padStart(2, '0')}m`
}

const parseRecord = (line) => {
  try {
    const record = JSON.parse(line)
    return record?.key ? record : null
  } catch {
    return null
  }
}

const readCompleted = async (path) => {
  const done = new Map()
  try {
    const lines = createInterface({ input: createReadStream(path), crlfDelay: Infinity })
    for await (const line of lines) {
      const record = parseRecord(line)
      if (record?.reply) done.set(record.key, record)
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  return done
}

const summarize = (records) => {
  const total_ = records.length
  const usable = records.filter((r) => r.usable).length
  const echoes = records.filter((r) => r.echoes?.length).length
  const invented = records.filter((r) => r.invented?.length).length
  const tokens = records.reduce((sum, r) => sum + (r.tokens ?? 0), 0)
  const ms = records.reduce((sum, r) => sum + (r.latencyMs ?? 0), 0)
  return {
    records: total_,
    usable,
    usableRate: total_ ? usable / total_ : 0,
    echoing: echoes,
    invented,
    avgTokens: total_ ? Math.round(tokens / total_) : 0,
    avgMs: total_ ? Math.round(ms / total_) : 0,
  }
}

if (report) {
  const done = await readCompleted(drawsFile)
  console.log(JSON.stringify({ file: drawsFile, completed: done.size, ...summarize([...done.values()]) }, null, 1))
  process.exit(0)
}

if (dry || !confirmed) {
  const already = await readCompleted(drawsFile)
  const pending = new Set()
  for (const item of enumerateDraws(deck, { shard, shards, mode, seed, reversedChance, limit })) {
    if (!already.has(item.key)) pending.add(item.key)
  }
  const requestsThisRun = pending.size
  const first = []
  let resumesAtIndex = null
  for (const item of enumerateDraws(deck, { shard, shards, mode, seed, reversedChance, limit })) {
    if (!pending.has(item.key)) continue
    if (resumesAtIndex === null) resumesAtIndex = item.index
    first.push(`${item.index} ${item.key} (${item.draw.map((c) => c.name).join(', ')})`)
    if (first.length === 3) break
  }
  const plan = {
    deck: deck.deck.deck,
    cards: deck.deck.cards.length,
    orientations: mode,
    variantsPerDraw: variantsPerDraw(mode),
    totalDraws: total,
    shards,
    shard,
    drawsInThisShard: mine,
    plannedThisRun: planned,
    recordedSoFar: already.size,
    requestsThisRun,
    resumesAtIndex,
    outFile: drawsFile,
    model,
    topK,
    keywords: keywords === Infinity ? 'all sourced phrases' : keywords,
    retryEcho,
    concurrency,
    minIntervalMs,
    estimatedWallClock: wallClock(requestsThisRun),
    firstUnsentDraws: first,
  }
  console.log(JSON.stringify(plan, null, 1))
  if (!confirmed && !dry) {
    console.log(`\nNothing sent. Re-run with --yes to spend ${requestsThisRun} request(s), or with --limit N first.`)
  }
  process.exit(0)
}

await mkdir(outDir, { recursive: true })
const done = await readCompleted(drawsFile)
const resumedFrom = done.size
const client = createChatClient({ minIntervalMs: 0, retry: 5, onNotice: (notice) => process.stderr.write(`notice: ${notice}\n`) })

let stopping = false
let consecutiveErrors = 0
let errorStop = false
const stop = () => {
  stopping = true
  process.stderr.write('\nstopping after the request in flight; state will be written\n')
}
process.on('SIGINT', stop)
process.on('SIGTERM', stop)

let nextSlotAt = 0
const acquireSlot = async () => {
  const slotAt = Math.max(Date.now(), nextSlotAt)
  nextSlotAt = slotAt + minIntervalMs
  const waitMs = slotAt - Date.now()
  if (waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs))
}

const askOnce = async (draw) => {
  await acquireSlot()
  const { systemPrompt, prompt } = promptFor(draw, { keywords })
  const started = Date.now()
  const result = await client.chat({ model, messages: [{ role: 'user', content: prompt }], systemPrompt, topK })
  const latencyMs = Date.now() - started
  const verdict = assess(draw, result.text, { keywords })
  return {
    reply: result.text,
    tokens: result.stats?.total_tokens ?? null,
    stats: result.stats ?? null,
    latencyMs,
    usable: verdict.usable,
    echoes: verdict.echoes,
    missing: verdict.missing,
    invented: verdict.invented.map((f) => f.term),
  }
}

let remainingBeforeRun = 0
let counted = 0
for (const item of enumerateDraws(deck, { shard, shards, mode, seed, reversedChance, limit })) {
  counted += 1
  if (!done.has(item.key)) remainingBeforeRun += 1
}
const counters = { written: 0, skipped: 0, failed: 0, tokens: 0, usable: 0, echoing: 0 }
const startedAt = Date.now()
let index = 0

const queue = []
for (const item of enumerateDraws(deck, { shard, shards, mode, seed, reversedChance, limit })) {
  index = item.index
  if (done.has(item.key)) counters.skipped += 1
  else queue.push(item)
}

let appendChain = Promise.resolve()
const appendRecord = (record) => {
  appendChain = appendChain.then(() => appendFile(drawsFile, JSON.stringify(record) + '\n'))
  return appendChain
}

const processItem = async (item) => {
  const { systemPrompt, prompt } = promptFor(item.draw, { keywords })
  const record = {
    key: item.key,
    index: item.index,
    draw: item.draw.map((c) => ({ letter: c.letter, position: c.position, name: c.name, orientation: c.orientation, suit: c.suit ?? null, rank: c.rank ?? null, element: c.element ?? null })),
    factsInjected: systemPrompt,
    prompt,
    correlations: correlations(item.draw),
    askedAt: new Date().toISOString(),
  }
  let attempts = 0
  try {
    let answer = await askOnce(item.draw)
    attempts += 1
    while (!answer.usable && attempts <= retryEcho && !stopping) {
      process.stderr.write(`re-asking ${item.key} (attempt ${attempts + 1}, echo=${answer.echoes.join(',') || 'none'} missing=${answer.missing.join(',') || 'none'})\n`)
      answer = await askOnce(item.draw)
      attempts += 1
    }
    consecutiveErrors = 0
    Object.assign(record, answer, { attempts })
    counters.tokens += answer.tokens ?? 0
    if (answer.usable) counters.usable += 1
    if (answer.echoes.length) counters.echoing += 1
  } catch (error) {
    record.error = String(error.message).replace(/\s+/g, ' ').slice(0, 300)
    record.attempts = attempts
    counters.failed += 1
    consecutiveErrors += 1
    if (consecutiveErrors >= 20 && !stopping) {
      stopping = true
      errorStop = true
      process.stderr.write('\\nstopping after the requests in flight; 20 consecutive failures, state will be written\\n')
    }
  }
  await appendRecord(record)
  counters.written += 1
  if (counters.written % 25 === 0 || counters.written === 1) {
    const perDraw = (Date.now() - startedAt) / counters.written
    const reached = Math.min(remainingBeforeRun, counters.written) + Math.max(0, counted - remainingBeforeRun)
    const remaining = Math.max(0, remainingBeforeRun - counters.written)
    const etaMinutes = Math.round((remaining * perDraw) / 60000)
    process.stderr.write(
      `[+${counters.written} this run | ${reached}/${mine} ${((reached / mine) * 100).toFixed(1)}% | ${remaining} left] ` +
        `usable ${(counters.usable / counters.written).toFixed(3)} ` +
        `echo ${(counters.echoing / counters.written).toFixed(3)} failed ${counters.failed} ` +
        `tok ~${Math.round(counters.tokens / counters.written)} eta ${etaMinutes}m\n`,
    )
  }
}

let cursor = 0
const workers = Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
  while (!stopping && cursor < queue.length) {
    const item = queue[cursor]
    cursor += 1
    await processItem(item)
  }
})
await Promise.all(workers)
await appendChain

const final = await readCompleted(drawsFile)
await writeFile(
  stateFile,
  JSON.stringify(
    {
      updatedAt: new Date().toISOString(),
      deck: deck.deck.deck,
      cards: deck.deck.cards.length,
      orientations: mode,
      seed,
      reversedChance,
      shards,
      shard,
      totalDraws: total,
      drawsInThisShard: mine,
      plannedThisRun: planned,
      lastIndex: index,
      recordsInShard: final.size,
      remainingInShard: Math.max(0, mine - final.size),
      thisRun: counters,
      errorStop,
      resumeWith: `node batch.mjs --shard ${shard} --shards ${shards} --orientations ${mode} --min-interval-ms ${minIntervalMs} --concurrency ${concurrency} --yes`,
    },
    null,
    1,
  ) + '\n',
)

console.log(
  JSON.stringify(
    { file: drawsFile, state: stateFile, thisRun: counters, errorStop, fileTotals: summarize([...final.values()]), elapsedMs: Date.now() - startedAt },
    null,
    1,
  ),
)
client.destroy()
