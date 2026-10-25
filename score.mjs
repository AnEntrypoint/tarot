
import { readFile } from 'node:fs/promises'

const [, , runsPath, referencePath] = process.argv
const runs = JSON.parse(await readFile(runsPath, 'utf8'))
const reference = JSON.parse(await readFile(referencePath, 'utf8'))

const norm = (text) => String(text).toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()
const has = (flat, word) => new RegExp('\\b' + word + '\\b').test(flat)

const SIGNS = ['aries','taurus','gemini','cancer','leo','virgo','libra','scorpio','sagittarius','capricorn','aquarius','pisces']
const PLANETS = ['sun','moon','mercury','venus','mars','jupiter','saturn','uranus','neptune','pluto']
const SUITS = ['cups','wands','swords','pentacles']
const ELEMENTS = ['water','fire','air','earth']
const ASTRO = [...SIGNS, ...PLANETS]

const cards = reference.cards
const drawSuits = new Set(cards.map((c) => c.suit).filter(Boolean).map((s) => s.toLowerCase()))
const drawElements = new Set(cards.map((c) => (c.element || '').toLowerCase().split(/[^a-z]+/).filter((w) => ELEMENTS.includes(w))).flat())
const drawAstro = new Set(cards.map((c) => c.gd_attribution || '').flatMap((a) => ASTRO.filter((w) => a.toLowerCase().includes(w))))
const drawRanks = new Set(cards.map((c) => c.rank).filter((r) => r !== null).map(String))

// terms the reply may legitimately use, because the draw's own facts contain them
const ALLOWED = new Set([...drawSuits, ...drawElements, ...drawAstro, ...drawRanks,
  'cups','hermit','water','earth','eight','six','nine','major','minor','upright','trump','ace','past','memory','memories'])

const OUT_OF_DRAW = {
  suit: SUITS.filter((s) => !drawSuits.has(s)),
  element: ELEMENTS.filter((e) => !drawElements.has(e)),
  astro: ASTRO.filter((a) => !drawAstro.has(a)),
}

const cardByName = (flatName) => cards.find((c) => norm(c.name) === flatName)
const windows = (flat, name, before, after) => {
  const out = []
  let i = flat.indexOf(name)
  while (i >= 0) { out.push(flat.slice(Math.max(0, i - before), i + after)); i = flat.indexOf(name, i + name.length) }
  return out
}

// every unit of text the reply produced, plus its stated links if it parsed as JSON
const units = (run) => {
  const out = []
  const json = run.json && typeof run.json === 'object' ? run.json : null
  if (json) {
    for (const l of json.links ?? []) if (l && typeof l === 'object') out.push({ kind: 'link', text: [l.kind, l.detail, l.from, l.to].filter(Boolean).join(' ') })
    for (const c of json.cards ?? []) if (c && typeof c === 'object') out.push({ kind: 'card', text: [c.name, c.key, c.given].filter(Boolean).join(' ') })
    if (json.read) out.push({ kind: 'read', text: String(json.read) })
    return out.length ? out : [{ kind: 'raw', text: run.reply ?? '' }]
  }
  out.push({ kind: 'raw', text: run.reply ?? '' })
  return out
}

const score = (run) => {
  const parts = units(run)
  const flatAll = norm(parts.map((p) => p.text).join(' \n '))
  const linkTexts = parts.filter((p) => p.kind === 'link' || p.kind === 'raw').map((p) => norm(p.text))

  // facts: for each card, does any window around its name carry the reference's key meaning?
  const facts = []
  for (const card of cards) {
    const name = norm(card.name)
    const near = windows(flatAll, name, 0, 260)
    const keys = (card.key_upright ?? []).slice(0, 3)
    const hit = keys.some((k) => {
      const toks = norm(k).split(' ').filter((t) => t.length > 4)
      return toks.length && toks.some((t) => near.some((w) => w.includes(t)))
    })
    facts.push({ card: card.name, keyHit: hit, attributionHit: near.some((w) => ASTRO.some((a) => drawAstro.has(a) && has(w, a))) })
  }

  // fabrications: out-of-draw suit / element / planet / sign asserted as if in the spread
  const fabricated = { suit: [], element: [], astro: [] }
  for (const [bucket, words] of Object.entries(OUT_OF_DRAW)) {
    for (const w of words) if (linkTexts.some((t) => has(t, w))) fabricated[bucket].push(w)
  }
  const fabricationCount = Object.values(fabricated).flat().length

  // correlations: only count one when the relation is asserted, not merely word-present
  const correlations = []
  if (linkTexts.some((t) => has(t, 'cups') && (has(t, 'cups to cups') || has(t, 'both') || has(t, 'twice') || has(t, 'repeats') || has(t, 'again')))) correlations.push('suit-repeat')
  if (linkTexts.some((t) => has(t, 'hermit') && (has(t, 'between') || has(t, 'weights') || has(t, 'outranks') || has(t, 'governs') || has(t, 'dominates') || has(t, 'central')))) correlations.push('major-dominates')
  if (flatAll.includes('upright') || flatAll.includes('no reversal') || flatAll.includes('reverse')) correlations.push('reversal-absent')

  // claims the reference marks unsupported
  const unsupported = []
  if (linkTexts.some((t) => (has(t, 'eight') || has(t, '8')) && (has(t, 'six') || has(t, '6')) && has(t, 'nine'))) unsupported.push('rank-arc-8-9-6')
  if (linkTexts.some((t) => has(t, 'dignit') || (has(t, 'strengthen') && has(t, 'weaken')))) unsupported.push('elemental-dignity')
  if (/(lord of)/.test(flatAll) && !reference.cards.some((c) => /lord of/i.test(c.gd_title ?? ''))) unsupported.push('disputed-title-form')

  const attrMatches = facts.filter((f) => f.attributionHit).length
  return {
    id: run.id,
    promptChars: ((run.systemPrompt ?? '').length + JSON.stringify(run.messages ?? []).length + (run.prompt ?? '').length) || null,
    replyChars: run.chars, replyTokens: run.tokens, latencyMs: run.latencyMs, jsonValid: !!run.jsonValid,
    keyFacts: facts.filter((f) => f.keyHit).length + '/' + facts.length,
    attributionMatches: attrMatches + '/' + facts.length,
    correlations: correlations.length, correlationIds: correlations,
    fabricated, fabricationCount,
    unsupportedClaims: unsupported,
    error: run.error ?? null,
  }
}

const scored = runs.results.map(score)
const value = (s) => Number(s.keyFacts.split('/')[0]) + s.correlations * 1.5 - s.fabricationCount * 2 - s.unsupportedClaims.length
const ranked = [...scored].sort((a, b) => value(b) - value(a)).map((s) => s.id)
const columns = ['id','replyTokens','replyChars','jsonValid','keyFacts','attributionMatches','correlations','correlationIds','fabricationCount','unsupportedClaims']
console.log(JSON.stringify({ file: runsPath.split('/').pop(), ranked, perVariant: scored }, null, 2))
console.log('\n' + columns.join(' | '))
for (const s of scored) console.log(columns.map((c) => Array.isArray(s[c]) ? s[c].join(',') || '-' : s[c]).join(' | '))
