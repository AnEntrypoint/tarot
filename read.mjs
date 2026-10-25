import { writeFile } from 'node:fs/promises'
import { createChatClient } from '/workspace/cj/src/client.mjs'
import { loadDeck, makeRandom, deal, promptFor, correlations, assess } from './reading.mjs'

const args = process.argv.slice(2)
const flag = (name, fallback) => {
  const i = args.indexOf('--' + name)
  return i < 0 ? fallback : args[i + 1]
}
const has = (name) => args.includes('--' + name)

const deckPath = flag('deck', new URL('./reference/deck.json', import.meta.url).pathname)
const topK = Number(flag('topk', 8))
const dry = has('dry')
const rounds = Number(flag('n', 1))
const reversedChance = Number(flag('reversed', 0))
const seed = flag('seed', null)
const outPath = flag('out', null)
const namedDraw = flag('cards', null)

const deck = await loadDeck(deckPath)
const random = makeRandom(seed)
const client = dry ? null : createChatClient({ minIntervalMs: Number(process.env.CJ_MIN_INTERVAL_MS || 0), onNotice: (n) => console.error('notice: ' + n) })

const readings = []
for (let i = 0; i < rounds; i += 1) {
  const draw = deal(deck, { random, named: i === 0 ? namedDraw : null, reversedChance })
  const { systemPrompt, prompt } = promptFor(draw)
  const rules = correlations(draw)
  const record = {
    draw: draw.map((c) => ({ letter: c.letter, position: c.position, name: c.name, orientation: c.orientation, suit: c.suit ?? null, rank: c.rank ?? null, element: c.element ?? null })),
    factsInjected: systemPrompt,
    prompt,
    correlations: rules,
  }
  if (!dry) {
    const started = Date.now()
    try {
      const result = await client.chat({ model: 'llama3.1-8B', messages: [{ role: 'user', content: prompt }], systemPrompt, topK })
      record.latencyMs = Date.now() - started
      record.reply = result.text
      record.tokens = result.stats?.total_tokens ?? null
      Object.assign(record, assess(draw, result.text))
    } catch (error) {
      record.error = String(error.message)
    }
  }
  readings.push(record)
}

if (outPath) await writeFile(outPath, JSON.stringify({ ranAt: new Date().toISOString(), deck: deck.deck.deck, readings }, null, 2))

for (const record of readings) {
  const label = (c) => `${c.letter} ${c.name}${c.orientation === 'reversed' ? ' (rev)' : ''}`
  console.log(record.draw.map(label).join(' | '))
  const applying = record.correlations.filter((r) => r.applies)
  if (applying.length === 0) console.log('  no correlation rule applies to this draw')
  for (const rule of applying) console.log(`  ${rule.rule}: ${rule.detail}`)
  if (record.parsed) {
    for (const [position, sentence] of Object.entries(record.parsed.sentences)) console.log(`  ${position}: ${sentence}`)
    if (record.parsed.reading) console.log(`  READ: ${record.parsed.reading}`)
    console.log(`  usable=${record.usable} echo=${record.echoes.join(',') || 'none'} missing=${record.missing.join(',') || 'none'} invented=${record.invented.map((f) => f.term).join(',') || 'none'} tokens=${record.tokens} ${record.latencyMs}ms`)
  }
  if (record.error) console.log('  ERROR ' + record.error)
  if (dry) console.log('  facts injected:\n' + record.factsInjected.split('\n').map((l) => '    ' + l).join('\n'))
}
client?.destroy()
