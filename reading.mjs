import { readFile } from 'node:fs/promises'

export const positions = ['Situation', 'Action', 'Outcome']
export const letters = ['S', 'A', 'O']

export const loadDeck = async (path) => {
  const deck = JSON.parse(await readFile(path, 'utf8'))
  return { deck, byName: new Map(deck.cards.map((c) => [c.name.toLowerCase(), c])), byId: new Map(deck.cards.map((c) => [c.id, c])) }
}

export const makeRandom = (seedValue) => {
  if (seedValue === null || seedValue === undefined) return Math.random
  let state = Number(seedValue) >>> 0
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 4294967296
  }
}

const pickThree = (cards, random) => {
  const pool = [...cards]
  const chosen = []
  for (let i = 0; i < 3; i += 1) chosen.push(pool.splice(Math.floor(random() * pool.length), 1)[0])
  return chosen
}

const resolveNamed = (spec, { byName, byId }) =>
  spec.split(/[:|,]/).map((raw) => {
    const key = raw.trim().toLowerCase()
    const card = byName.get(key) ?? byId.get(key)
    if (!card) throw new Error('unknown card: ' + raw.trim())
    return card
  })

export const deal = (deck, { random = Math.random, named = null, reversedChance = 0 } = {}) => {
  const cards = named ? resolveNamed(named, deck) : pickThree(deck.deck.cards, random)
  if (cards.length !== 3) throw new Error('a 3-card draw needs exactly 3 cards')
  return cards.map((card, i) => ({
    ...card,
    letter: letters[i],
    position: positions[i],
    orientation: random() < reversedChance ? 'reversed' : 'upright',
  }))
}

export const signElements = {
  Aries: 'Fire', Leo: 'Fire', Sagittarius: 'Fire',
  Taurus: 'Earth', Virgo: 'Earth', Capricorn: 'Earth',
  Gemini: 'Air', Libra: 'Air', Aquarius: 'Air',
  Cancer: 'Water', Scorpio: 'Water', Pisces: 'Water',
}

export const rankLabel = (card) => (card.rank === null || card.rank === undefined ? null : String(card.rank))

export const keywordsFor = (card, limit = Infinity) =>
  ((card.orientation === 'reversed' ? card.waite_reversed : card.waite_upright) ?? []).slice(0, limit)

export const elementFor = (card) => {
  if (card.element) return card.element
  const attribution = card.gd_attribution ?? ''
  const named = elements.find((name) => new RegExp('\\b' + name + '\\b').test(attribution))
  if (named) return named
  const sign = signs.find((name) => attribution.includes(name))
  return sign ? signElements[sign] : null
}

export const factLine = (card, { keywords = Infinity } = {}) => {
  const kind = card.arcana === 'major' ? `Major ${card.major_number}` : `${card.suit} rank ${rankLabel(card)}`
  const element = elementFor(card) ? ` | ${elementFor(card)}` : ''
  const goldenDawn = card.gd_title || card.gd_attribution ? ` | GD: ${[card.gd_title, card.gd_attribution].filter(Boolean).join(', ')}` : ''
  const orientation = card.orientation === 'reversed' ? ' (reversed)' : ''
  const waite = keywordsFor(card, keywords).join(', ')
  return `${card.letter} ${card.name}${orientation} | ${kind}${element}${goldenDawn}${waite ? ` | Waite: ${waite}` : ''}`
}

export const promptFor = (draw, { keywords = Infinity } = {}) => ({
  systemPrompt: 'Facts:\n' + draw.map((card) => factLine(card, { keywords })).join('\n'),
  prompt:
    'Draw: ' +
    draw.map((card) => `${card.name}${card.orientation === 'reversed' ? ' reversed' : ''} (${card.letter})`).join(', ') +
    '.\nWrite one sentence per card using only the facts above, at most 12 words each, each starting ' +
    "'S:', 'A:', 'O:'.\nThen 'READ: ' plus one sentence of at most 25 words about the draw as a whole.\n" +
    'Do not state any relation between the cards.',
})

const groupBy = (draw, keyOf) => {
  const groups = new Map()
  for (const card of draw) {
    const key = keyOf(card)
    if (key === null || key === undefined) continue
    groups.set(key, [...(groups.get(key) ?? []), card])
  }
  return [...groups.entries()].filter(([, cards]) => cards.length > 1)
}

const minorRanks = (draw) => draw.filter((c) => c.arcana === 'minor').map((c) => Number(c.rank)).filter((n) => Number.isFinite(n))

const isConsecutive = (numbers) => {
  const [a, b, c] = [...numbers].sort((x, y) => x - y)
  return numbers.length === 3 && b - a === 1 && c - b === 1
}

export const correlations = (draw) => {
  const majors = draw.filter((c) => c.arcana === 'major')
  const minors = draw.filter((c) => c.arcana === 'minor')
  const reversed = draw.filter((c) => c.orientation === 'reversed')
  const suits = groupBy(draw, (c) => c.suit)
  const ranks = groupBy(draw, (c) => rankLabel(c))
  const sequence = minorRanks(draw)

  return [
    {
      rule: 'suit-repeat',
      applies: suits.length > 0,
      detail: suits.length
        ? suits.map(([suit, cards]) => `${suit} in ${cards.map((c) => c.position).join(' and ')}`).join('; ')
        : 'no two cards share a suit',
      sourced: 'Ace of Cups is the Root of the Powers of Water (Book 78)',
    },
    {
      rule: 'rank-recurrence',
      applies: ranks.length > 0,
      detail: ranks.length
        ? ranks.map(([rank, cards]) => `rank ${rank} recurs in ${cards.map((c) => c.position).join(' and ')}`).join('; ')
        : 'no rank appears twice',
      sourced: "Waite's only rank device: Recurrence of Cards in Dealing (PKT section 5)",
    },
    {
      rule: 'major-weighting',
      applies: majors.length > 0 && minors.length > 0,
      detail:
        majors.length && minors.length
          ? `${majors.map((c) => c.name).join(' and ')} outrank ${minors.map((c) => c.name).join(' and ')}`
          : `${majors.length} major(s), ${minors.length} minor(s), so the weighting does not arise`,
      sourced: 'Trumps represent more powerful and compelling forces than the small cards (PKT section 8)',
    },
    {
      rule: 'element-sequence',
      applies: draw.some((c) => elementFor(c)),
      detail: draw.map((c) => `${c.position} ${elementFor(c) ?? 'no element attributed'}`).join(' - '),
      sourced: 'attributions from Book 78; the sequence-as-device is not Waite',
    },
    {
      rule: 'reversals',
      applies: reversed.length > 0,
      detail: reversed.length
        ? `${reversed.length} card(s) reversed, so the reversed keywords are in play`
        : 'no card reversed, so the upright meanings apply',
      sourced: 'Waite documents inversion as a reader option (PKT section 8); an unresolved disagreement',
    },
    {
      rule: 'rank-sequence-claim',
      applies: isConsecutive(sequence),
      detail: isConsecutive(sequence)
        ? `minor ranks ${sequence.slice().sort((a, b) => a - b).join(', ')} are consecutive, which is NOT a Waite rule and must not be presented as one`
        : 'no consecutive minor ranks',
      sourced: 'no numeric-progression rule exists in Waite (PKT section 5)',
    },
  ]
}

export const orientationModes = ['upright', 'all', 'sampled']

const hash = (seed, index) => {
  let state = (seed ^ Math.imul(index + 1, 2654435761)) >>> 0
  state = (state ^ (state >>> 15)) >>> 0
  state = Math.imul(state, 2246822519) >>> 0
  return (state ^ (state >>> 13)) >>> 0
}

export const orientationFor = (ordinal, slot, { mode = 'upright', variant = 0, seed = 0, reversedChance = 0.5 } = {}) => {
  if (mode === 'upright') return 'upright'
  if (mode === 'all') return (variant >> slot) & 1 ? 'reversed' : 'upright'
  return hash(seed, ordinal * 3 + slot) % 1000 < reversedChance * 1000 ? 'reversed' : 'upright'
}

export const variantsPerDraw = (mode) => (mode === 'all' ? 8 : 1)

export const drawKey = (draw) => draw.map((card) => `${card.id}${card.orientation === 'reversed' ? 'r' : ''}`).join('|')

export const totalDraws = (deck, { mode = 'upright' } = {}) => {
  const n = deck.deck.cards.length
  return Math.floor((n * (n - 1) * (n - 2)) / 6) * variantsPerDraw(mode)
}

export function* enumerateDraws(deck, { shard = 0, shards = 1, mode = 'upright', seed = 0, reversedChance = 0.5, limit = null } = {}) {
  const cards = deck.deck.cards
  const variants = variantsPerDraw(mode)
  let index = 0
  let emitted = 0
  for (let i = 0; i < cards.length; i += 1) {
    for (let j = i + 1; j < cards.length; j += 1) {
      for (let k = j + 1; k < cards.length; k += 1) {
        for (let bit = 0; bit < variants; bit += 1, index += 1) {
          if (index % shards !== shard) continue
          const ordinal = Math.floor(index / variants)
          const draw = [cards[i], cards[j], cards[k]].map((card, slot) => ({
            ...card,
            letter: letters[slot],
            position: positions[slot],
            orientation: orientationFor(ordinal, slot, { mode, variant: bit, seed, reversedChance }),
          }))
          emitted += 1
          yield { index, key: drawKey(draw), draw }
          if (limit !== null && emitted >= limit) return
        }
      }
    }
  }
}

export const suits = ['Wands', 'Cups', 'Swords', 'Pentacles']
export const elements = ['Fire', 'Water', 'Air', 'Earth']
export const planets = ['Sun', 'Moon', 'Mercury', 'Venus', 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune', 'Pluto']
export const signs = ['Aries', 'Taurus', 'Gemini', 'Cancer', 'Leo', 'Virgo', 'Libra', 'Scorpio', 'Sagittarius', 'Capricorn', 'Aquarius', 'Pisces']
export const majorNames = ['The Fool', 'The Magician', 'The High Priestess', 'The Empress', 'The Emperor', 'The Hierophant', 'The Lovers', 'The Chariot', 'Strength', 'The Hermit', 'Wheel of Fortune', 'Justice', 'The Hanged Man', 'Death', 'Temperance', 'The Devil', 'The Tower', 'The Star', 'The Moon', 'The Sun', 'Judgement', 'The World']
export const rankNames = ['Ace', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Page', 'Knight', 'Queen', 'King']

const kindOf = (term) => {
  if (suits.includes(term)) return 'suit'
  if (elements.includes(term)) return 'element'
  if (planets.includes(term)) return 'planet'
  if (signs.includes(term)) return 'sign'
  return 'card'
}

export const tarotVocabulary = [
  ...suits, ...elements, ...planets, ...signs, ...majorNames,
  ...suits.flatMap((suit) => rankNames.map((rank) => `${rank} of ${suit}`)),
]

export const bareName = (name) => (name.startsWith('The ') ? name.slice(4) : null)

export const injectedText = (draw, options = {}) => draw.map((card) => factLine(card, options)).join('\n')

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const scan = (text, vocabulary) => {
  let remaining = text
  const hits = new Map()
  for (const term of [...vocabulary].sort((a, b) => b.length - a.length)) {
    const pattern = new RegExp('\\b' + escape(term) + '\\b', 'gi')
    const found = remaining.match(pattern)
    if (!found) continue
    remaining = remaining.replace(pattern, ' ')
    hits.set(term, found.length)
  }
  return hits
}

export const fabrications = (draw, replyText, { vocabulary = tarotVocabulary, ...facts } = {}) => {
  const allowed = new Set([...scan(injectedText(draw, facts), vocabulary).keys(), ...draw.map((c) => bareName(c.name)).filter(Boolean)])
  const found = []
  for (const [term, occurrences] of scan(replyText, vocabulary)) {
    if (!allowed.has(term)) found.push({ term, kind: kindOf(term), occurrences })
  }
  return found
}

export const parseReply = (text) => {
  const out = { sentences: {}, reading: null, raw: text }
  const reading = text.match(/READ:\s*([\s\S]+)/i)
  if (reading) out.reading = reading[1].trim().split('\n')[0].trim()
  letters.forEach((letter, i) => {
    const match = text.match(new RegExp(letter + ':\\s*([^\\n]+)', 'i'))
    if (match) out.sentences[positions[i]] = match[1].trim()
  })
  return out
}

const factMarkers = /\||GD:|Waite:|rank \d|Major \d/

const contentWords = (text) => [...new Set(text.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w.length > 3))]

export const isEcho = (sentence, card) => {
  if (!sentence) return false
  if (factMarkers.test(sentence)) return true
  const keywords = new Set(keywordsFor(card).flatMap((k) => k.toLowerCase().split(/\s+/)).filter((w) => w.length > 3))
  const words = contentWords(sentence)
  if (keywords.size === 0 || words.length === 0) return false
  return words.filter((w) => keywords.has(w)).length / words.length >= 0.9
}

export const assess = (draw, replyText, options = {}) => {
  const parsed = parseReply(replyText)
  const echoes = Object.entries(parsed.sentences)
    .filter(([position, sentence]) => isEcho(sentence, draw[positions.indexOf(position)]))
    .map(([position]) => position)
  const invented = fabrications(draw, replyText, options)
  return {
    parsed,
    echoes,
    invented,
    missing: positions.filter((position) => !parsed.sentences[position]),
    usable:
      positions.every((position) => parsed.sentences[position]) &&
      Boolean(parsed.reading) &&
      echoes.length === 0 &&
      invented.length === 0,
  }
}
