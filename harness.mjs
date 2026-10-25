import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { createChatClient } from '/workspace/cj/src/client.mjs'

const [, , variantsPath, outPath] = process.argv
const variants = JSON.parse(await readFile(variantsPath, 'utf8'))
const notices = []
const client = createChatClient({ onNotice: (n) => notices.push(n), minIntervalMs: Number(process.env.CJ_MIN_INTERVAL_MS || 0) })

const parseJson = (text) => {
  const trimmed = text.trim().replace(/^[\s\S]*?```(?:json)?\s*/, '').replace(/\s*```\s*$/, '') || text.trim()
  for (const candidate of [text.trim(), trimmed]) {
    try {
      return JSON.parse(candidate)
    } catch {
      continue
    }
  }
  return null
}

const results = []
for (const variant of variants) {
  const started = Date.now()
  const record = { id: variant.id, hypothesis: variant.hypothesis, topK: variant.topK ?? 8, systemPrompt: variant.systemPrompt ?? '', prompt: variant.prompt, messages: variant.messages }
  try {
    const result = await client.chat({
      model: 'llama3.1-8B',
      messages: variant.messages ?? [{ role: 'user', content: variant.prompt }],
      systemPrompt: variant.systemPrompt ?? '',
      topK: variant.topK ?? 8,
    })
    record.latencyMs = Date.now() - started
    record.reply = result.text
    record.chars = result.text.length
    record.tokens = result.stats?.total_tokens ?? null
    record.decodeRate = result.stats?.decode_rate ?? null
    record.json = parseJson(result.text)
    record.jsonValid = record.json !== null
    record.topLevelKeys = record.json && typeof record.json === 'object' ? Object.keys(record.json) : []
  } catch (error) {
    record.latencyMs = Date.now() - started
    record.error = String(error.message)
  }
  results.push(record)
  console.log(JSON.stringify({ id: record.id, jsonValid: record.jsonValid, chars: record.chars, tokens: record.tokens, keys: record.topLevelKeys.length, latencyMs: record.latencyMs, error: record.error }))
}

await mkdir(outPath.slice(0, outPath.lastIndexOf('/')), { recursive: true })
await writeFile(outPath, JSON.stringify({ ranAt: new Date().toISOString(), notices, results }, null, 2))
client.destroy()
console.log(JSON.stringify({ wrote: outPath, count: results.length, notices }))
