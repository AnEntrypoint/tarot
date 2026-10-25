import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { loadDeck, makeRandom, deal, promptFor, factLine, correlations, parseReply, isEcho, assess, fabrications, tarotVocabulary, elementFor, positions, enumerateDraws, totalDraws, variantsPerDraw, drawKey, orientationFor } from './reading.mjs'

const DECK = new URL('./fixtures/test-deck.json', import.meta.url).pathname
const deck = await loadDeck(DECK)
const drawOf = (names, options = {}) => deal(deck, { named: names, ...options })
const ruleOf = (rules, name) => rules.find((r) => r.rule === name)
const applies = (rules, name) => ruleOf(rules, name).applies

test('the synthetic deck loads and every card carries the fields the reader needs', () => {
  assert.equal(deck.deck.cards.length, 12)
  for (const card of deck.deck.cards) {
    assert.ok(['major', 'minor'].includes(card.arcana), card.name + ' has no arcana')
    assert.ok(card.name && card.id)
    if (card.arcana === 'minor') {
      assert.ok(card.suit, card.name + ' has no suit')
      assert.notEqual(card.rank, null, card.name + ' has no rank')
    } else {
      assert.equal(typeof card.major_number, 'number', card.name + ' has no major_number')
    }
  }
})

test('a named draw resolves names case-insensitively and assigns the positions', () => {
  const draw = drawOf('eight of cups|THE HERMIT|Six of Cups')
  assert.deepEqual(draw.map((c) => c.position), positions)
  assert.deepEqual(draw.map((c) => c.letter), ['S', 'A', 'O'])
  assert.deepEqual(draw.map((c) => c.name), ['Eight of Cups', 'The Hermit', 'Six of Cups'])
})

test('an unknown card is refused rather than silently substituted', () => {
  assert.throws(() => drawOf('Eight of Cups|Nonsense Card|Six of Cups'), /unknown card/)
})

test('the fact line carries the fields it has and omits the ones it does not', () => {
  const [minor, major] = [drawOf('Eight of Cups|The Hermit|Six of Cups')[0], drawOf('The Hermit|Eight of Cups|Six of Cups')[0]]
  assert.match(factLine(minor), /Cups rank 8 \| Water \| GD: Abandoned Success, Saturn in Pisces \| Waite: decline of a matter/)
  assert.match(factLine(major), /Major 9 \| Earth \| GD: The Prophet of the Eternal, Virgo \| Waite: prudence/)
  assert.ok(!/null|undefined/.test(factLine(major)))
})

test('a reversed card injects its reversed keywords and says so', () => {
  const draw = deal(deck, { named: 'Eight of Cups|The Hermit|Six of Cups', random: makeRandom(1), reversedChance: 1 })
  assert.ok(draw.every((c) => c.orientation === 'reversed'))
  assert.match(factLine(draw[0]), /\(reversed\)/)
  assert.match(factLine(draw[0]), /Waite: great joy/)
})

test('the prompt keeps the facts in the system prompt and forbids relations', () => {
  const draw = drawOf('Eight of Cups|The Hermit|Six of Cups')
  const { systemPrompt, prompt } = promptFor(draw)
  assert.match(systemPrompt, /^Facts:\nS Eight of Cups/)
  assert.ok(systemPrompt.includes('The Hermit'))
  assert.ok(!prompt.includes('GD:'))
  assert.match(prompt, /Draw: Eight of Cups \(S\), The Hermit \(A\), Six of Cups \(O\)/)
  assert.match(prompt, /Do not state any relation between the cards/)
})

test('suit repeat is reported only when a suit actually repeats', () => {
  assert.equal(applies(correlations(drawOf('Eight of Cups|The Hermit|Six of Cups')), 'suit-repeat'), true)
  assert.equal(applies(correlations(drawOf('Ace of Wands|Page of Cups|King of Pentacles')), 'suit-repeat'), false)
  assert.equal(ruleOf(correlations(drawOf('Ace of Wands|Page of Cups|King of Pentacles')), 'suit-repeat').detail, 'no two cards share a suit')
})

test('rank recurrence uses Waite’s own device and names the repeated rank', () => {
  const rules = correlations(drawOf('Five of Wands|Five of Pentacles|The Fool'))
  assert.equal(applies(rules, 'rank-recurrence'), true)
  assert.match(ruleOf(rules, 'rank-recurrence').detail, /rank 5 recurs in Situation and Action/)
  assert.equal(applies(correlations(drawOf('Ace of Wands|Page of Cups|King of Pentacles')), 'rank-recurrence'), false)
})

test('major weighting needs both a major and a minor', () => {
  assert.equal(applies(correlations(drawOf('Eight of Cups|The Hermit|Six of Cups')), 'major-weighting'), true)
  assert.equal(applies(correlations(drawOf('The Fool|The Hermit|The Moon')), 'major-weighting'), false)
  assert.equal(applies(correlations(drawOf('Ace of Wands|Page of Cups|King of Pentacles')), 'major-weighting'), false)
})

test('an all-major draw applies no suit or weighting rule at all', () => {
  const rules = correlations(drawOf('The Fool|The Hermit|The Moon'))
  const applying = rules.filter((r) => r.applies).map((r) => r.rule)
  assert.ok(!applying.includes('suit-repeat'), 'suit-repeat applied to an all-major draw')
  assert.ok(!applying.includes('major-weighting'))
  assert.ok(!applying.includes('rank-recurrence'))
  assert.match(ruleOf(rules, 'major-weighting').detail, /3 major\(s\), 0 minor\(s\)/)
})

test('a major derives its element from its attribution, and a planetary one derives nothing', () => {
  const draw = drawOf('The Hermit|The Fool|The Moon')
  assert.equal(elementFor(draw[0]), 'Earth')
  assert.equal(elementFor(draw[1]), 'Air')
  assert.equal(elementFor(draw[2]), 'Water')
  assert.match(factLine(draw[0]), /Major 9 \| Earth \|/)
  const planetary = { name: 'The Tower', arcana: 'major', major_number: 16, element: null, gd_attribution: 'Mars', gd_title: 'The Lord of the Hosts of the Mighty', waite_upright: [], orientation: 'upright', letter: 'S', position: 'Situation' }
  assert.equal(elementFor(planetary), null)
  assert.ok(!/\| null|undefined/.test(factLine(planetary)))
})

test('a minor keeps its own element rather than the sign-derived one', () => {
  const draw = drawOf('Eight of Cups|The Hermit|Six of Cups')
  assert.equal(elementFor(draw[0]), 'Water')
  assert.equal(elementFor(draw[1]), 'Earth')
})

test('consecutive minor ranks are flagged as not a Waite rule', () => {
  const rules = correlations(drawOf('Three of Swords|Four of Swords|Five of Wands'))
  assert.equal(applies(rules, 'rank-sequence-claim'), true)
  assert.match(ruleOf(rules, 'rank-sequence-claim').detail, /NOT a Waite rule/)
  assert.equal(applies(correlations(drawOf('Eight of Cups|The Hermit|Six of Cups')), 'rank-sequence-claim'), false)
})

test('reversals in play are reported, and their absence is stated', () => {
  const upright = correlations(drawOf('Eight of Cups|The Hermit|Six of Cups'))
  assert.equal(applies(upright, 'reversals'), false)
  assert.match(ruleOf(upright, 'reversals').detail, /upright meanings apply/)
  const reversed = correlations(deal(deck, { named: 'Eight of Cups|The Hermit|Six of Cups', random: makeRandom(1), reversedChance: 1 }))
  assert.equal(applies(reversed, 'reversals'), true)
})

test('the element sequence names every position, deriving a major’s element from its sign', () => {
  const detail = ruleOf(correlations(drawOf('Eight of Cups|The Hermit|Six of Cups')), 'element-sequence').detail
  assert.equal(detail, 'Situation Water - Action Earth - Outcome Water')
})

test('a reply in the requested shape parses into three sentences and a reading', () => {
  const parsed = parseReply('S: A decline of a matter.\nA: Prudence and circumspection.\nO: Memories of the past.\nREAD: A gentle letting go, watched over.')
  assert.equal(parsed.sentences.Situation, 'A decline of a matter.')
  assert.equal(parsed.sentences.Outcome, 'Memories of the past.')
  assert.equal(parsed.reading, 'A gentle letting go, watched over.')
})

test('echo is detected for a restated fact line and not for prose', () => {
  const draw = drawOf('Eight of Cups|The Hermit|Six of Cups')
  assert.equal(isEcho('Eight of Cups | Abandoned Success, Saturn in Pisces, decline of a matter', draw[0]), true)
  assert.equal(isEcho('S: Something is being left behind as the matter declines.', draw[0]), false)
})

test('a reply is usable only when all three sentences, a reading and no echo are present', () => {
  const draw = drawOf('Eight of Cups|The Hermit|Six of Cups')
  const good = assess(draw, 'S: A decline sets in.\nA: Prudence guides the step.\nO: Old memories return.\nREAD: A quiet turning away.')
  assert.equal(good.usable, true)
  assert.deepEqual(good.missing, [])
  const echoed = assess(draw, 'S: Eight of Cups | Abandoned Success, Saturn in Pisces\nA: Prudence guides.\nO: Memories return.\nREAD: A turning away.')
  assert.equal(echoed.usable, false)
  assert.deepEqual(echoed.echoes, ['Situation'])
  const truncated = assess(draw, 'S: A decline sets in.\nA: Prudence guides.')
  assert.equal(truncated.usable, false)
  assert.deepEqual(truncated.missing, ['Outcome'])
})

test('a seeded draw is reproducible and an unseeded one is not', () => {
  const once = deal(deck, { random: makeRandom(42) })
  const twice = deal(deck, { random: makeRandom(42) })
  assert.deepEqual(once.map((c) => c.name), twice.map((c) => c.name))
  const many = new Set(Array.from({ length: 40 }, () => deal(deck, { random: makeRandom(null) }).map((c) => c.name).join('|')))
  assert.ok(many.size > 5)
})

test('the vocabulary is the closed tarot set, not the deck file', () => {
  assert.equal(tarotVocabulary.length, 4 + 4 + 10 + 12 + 22 + 4 * 14)
  for (const term of ['Cups', 'Water', 'Saturn', 'Pisces', 'The Star', 'Nine of Pentacles']) {
    assert.ok(tarotVocabulary.includes(term), term + ' missing from the vocabulary')
  }
  assert.ok(!tarotVocabulary.includes('Major'))
  assert.ok(!tarotVocabulary.includes('Minor'))
})

test('a term outside the draw is flagged, whether suit, planet, sign or card', () => {
  const draw = drawOf('Eight of Cups|The Hermit|Six of Cups')
  const found = fabrications(draw, 'S: A Swords matter turns.\nA: Jupiter and Leo guide.\nO: The Star returns.')
  assert.deepEqual(found.map((f) => [f.term, f.kind]).sort(), [['Jupiter', 'planet'], ['Leo', 'sign'], ['Swords', 'suit'], ['The Star', 'card']])
})

test('terms the draw justifies are not flagged, including attribution words', () => {
  const draw = drawOf('Eight of Cups|The Hermit|Six of Cups')
  const clean = fabrications(draw, 'S: Cups decline in Water, Saturn in Pisces.\nA: Virgo prudence.\nO: Six of Cups and the cups of pleasure.')
  assert.deepEqual(clean, [])
})

test('an out-of-draw minor names a card fabrication even though a draw card shares its suit', () => {
  const draw = drawOf('Eight of Cups|The Hermit|Six of Cups')
  const found = fabrications(draw, 'O: Nine of Cups is the wish granted.')
  assert.deepEqual(found.map((f) => f.term), ['Nine of Cups'])
  assert.equal(found[0].kind, 'card')
})

test('an all-major draw flags any suit or element it cannot attribute', () => {
  const draw = drawOf('The Fool|The Hermit|The Moon')
  const found = fabrications(draw, 'READ: A Fire draw, with Wands and Swords in play.')
  assert.deepEqual(found.map((f) => f.term).sort(), ['Fire', 'Swords', 'Wands'])
})

test('fabrication counts occurrences and matching is case-insensitive and longest-first', () => {
  const draw = drawOf('Eight of Cups|The Hermit|Six of Cups')
  const found = fabrications(draw, 'cups and CUPS and Cups')
  assert.deepEqual(found, [])
  const star = fabrications(draw, 'the star, THE STAR')
  assert.deepEqual(star, [{ term: 'The Star', kind: 'card', occurrences: 2 }])
})

test('a reply that invents a term is not usable', () => {
  const draw = drawOf('Eight of Cups|The Hermit|Six of Cups')
  const reply = 'S: A decline sets in.\nA: Prudence guides.\nO: The Star returns.\nREAD: A quiet turning.'
  assert.equal(assess(draw, reply).usable, false)
  assert.deepEqual(assess(draw, reply).invented.map((f) => f.term), ['The Star'])
})

test('every card in the deck renders a fact line and survives a draw', () => {
  for (const card of deck.deck.cards) {
    const line = factLine({ ...card, orientation: 'upright', letter: 'S', position: 'Situation' })
    assert.ok(line.length > 10 && !/null|undefined/.test(line), card.name + ' rendered badly: ' + line)
  }
})

const collect = (options) => [...enumerateDraws(deck, options)]
const order = new Map(deck.deck.cards.map((card, i) => [card.id, i]))

test('the deck enumerates exactly C(n,3) unordered triples, each once', () => {
  const n = deck.deck.cards.length
  const all = collect({})
  assert.equal(all.length, (n * (n - 1) * (n - 2)) / 6)
  assert.equal(all.length, totalDraws(deck))
  const keys = new Set(all.map((item) => item.key))
  assert.equal(keys.size, all.length)
  for (const item of all) {
    const ids = item.draw.map((c) => c.id)
    assert.deepEqual(ids, [...ids].sort((a, b) => order.get(a) - order.get(b)), 'a triple must follow deck order')
    assert.equal(new Set(ids).size, 3, 'a card cannot appear twice in one draw')
    assert.deepEqual(item.draw.map((c) => c.position), positions)
    assert.ok(item.draw.every((c) => c.orientation === 'upright'), 'upright mode deals no reversals')
  }
})

test('shards partition the draws exactly, with no overlap and no gap', () => {
  const whole = new Set(collect({}).map((item) => item.key))
  const shards = 7
  const seen = new Set()
  let counted = 0
  for (let shard = 0; shard < shards; shard += 1) {
    for (const item of collect({ shard, shards })) {
      counted += 1
      assert.ok(!seen.has(item.key), item.key + ' appeared in two shards')
      seen.add(item.key)
      assert.equal(item.index % shards, shard, 'a shard must own the indices congruent to it')
    }
  }
  assert.equal(counted, whole.size)
  assert.equal(seen.size, whole.size)
  for (const key of whole) assert.ok(seen.has(key), key + ' was in no shard')
})

test('a shard is an exact slice of the whole enumeration, at the same indices', () => {
  const whole = collect({})
  const byIndex = new Map(whole.map((item) => [item.index, item]))
  const slice = collect({ shard: 2, shards: 5 })
  assert.deepEqual(slice.map((item) => item.key), whole.filter((item) => item.index % 5 === 2).map((item) => item.key))
  for (const item of slice) assert.equal(byIndex.get(item.index).key, item.key)
})

test('all-orientations mode multiplies each triple by eight distinct variants', () => {
  const n = deck.deck.cards.length
  const all = collect({ mode: 'all' })
  assert.equal(variantsPerDraw('all'), 8)
  assert.equal(all.length, ((n * (n - 1) * (n - 2)) / 6) * 8)
  assert.equal(all.length, totalDraws(deck, { mode: 'all' }))
  const groups = new Map()
  for (const item of all) {
    const ids = item.draw.map((c) => c.id).join('|')
    groups.set(ids, [...(groups.get(ids) ?? []), item])
  }
  assert.equal(groups.size, (n * (n - 1) * (n - 2)) / 6)
  for (const items of groups.values()) {
    assert.equal(items.length, 8)
    const orientations = new Set(items.map((item) => item.draw.map((c) => c.orientation).join('')))
    assert.equal(orientations.size, 8, 'the eight variants must be distinct')
  }
})

test('orientation is a pure function of the triple and slot, so sharding cannot change it', () => {
  for (const ordinal of [0, 1, 7, 219, 1759]) {
    for (const slot of [0, 1, 2]) {
      const expected = orientationFor(ordinal, slot, { mode: 'sampled', seed: 3, reversedChance: 0.5 })
      assert.equal(orientationFor(ordinal, slot, { mode: 'sampled', seed: 3, reversedChance: 0.5 }), expected)
      assert.ok(['upright', 'reversed'].includes(expected))
    }
  }
  assert.equal(orientationFor(0, 0, { mode: 'all', variant: 5 }), 'reversed')
  assert.equal(orientationFor(0, 1, { mode: 'all', variant: 5 }), 'upright')
  assert.equal(orientationFor(0, 2, { mode: 'all', variant: 5 }), 'reversed')
  assert.equal(orientationFor(99999, 2, { mode: 'all', variant: 5 }), 'reversed')
  const whole = collect({ mode: 'all' })
  for (const shard of [0, 1, 3]) {
    for (const item of collect({ mode: 'all', shard, shards: 4 })) {
      assert.equal(item.key, whole[item.index].key)
    }
  }
})

test('sampled mode honors the reversed chance at its extremes, and upright never reverses', () => {
  const never = collect({ mode: 'sampled', seed: 9, reversedChance: 0 })
  assert.ok(never.every((item) => item.draw.every((c) => c.orientation === 'upright')))
  const always = collect({ mode: 'sampled', seed: 9, reversedChance: 1 })
  assert.ok(always.every((item) => item.draw.every((c) => c.orientation === 'reversed')))
  assert.ok(collect({ mode: 'upright' }).every((item) => item.draw.every((c) => c.orientation === 'upright')))
})

test('the same seed reproduces the same sampled enumeration', () => {
  const a = collect({ mode: 'sampled', seed: 42, reversedChance: 0.5 }).map((item) => item.key)
  const b = collect({ mode: 'sampled', seed: 42, reversedChance: 0.5 }).map((item) => item.key)
  const c = collect({ mode: 'sampled', seed: 43, reversedChance: 0.5 }).map((item) => item.key)
  assert.deepEqual(a, b)
  assert.notDeepEqual(a, c)
})

test('a limit bounds the emitted draws after sharding, not before', () => {
  const limited = collect({ limit: 5 })
  assert.equal(limited.length, 5)
  const sharded = collect({ shard: 1, shards: 4, limit: 3 })
  assert.equal(sharded.length, 3)
  const whole = collect({})
  assert.deepEqual(sharded.map((item) => item.key), whole.filter((item) => item.index % 4 === 1).slice(0, 3).map((item) => item.key))
})

test('drawKey names each card by id and marks a reversal with r', () => {
  const [item] = collect({ mode: 'sampled', seed: 1, reversedChance: 1 })
  assert.equal(item.key, item.draw.map((c) => c.id + 'r').join('|'))
  const [upright] = collect({})
  assert.equal(upright.key, upright.draw.map((c) => c.id).join('|'))
})
