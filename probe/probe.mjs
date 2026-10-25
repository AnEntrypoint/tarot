import { randomUUID } from 'node:crypto'
import { writeFileSync, mkdirSync } from 'node:fs'
import { createCuimpHttp } from 'cuimp'
import { createStatsFilter } from '/workspace/cj/src/sentinel.mjs'

const base = 'https://chatjimmy.ai'
const GAP = 3200
const OUT = '/workspace/tarot/probe'
mkdirSync(OUT + '/raw', { recursive: true })

const http = createCuimpHttp({
  descriptor: { browser: 'chrome', version: '136' },
  extraCurlArgs: ['--no-buffer'],
  logger: { info() {}, warn() {}, error() {}, debug() {} },
})

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let lastAt = 0
let n = 0
const results = []

const msg = (role, content) => ({ id: randomUUID(), role, content })

function body({ messages, systemPrompt = '', topK = 8, chatOptions, top } = {}) {
  const b = {
    id: randomUUID(),
    messages: messages ?? [msg('user', 'Say OK.')],
    chatOptions: { selectedModel: 'llama3.1-8B', systemPrompt, topK },
    attachment: null,
  }
  if (chatOptions) Object.assign(b.chatOptions, chatOptions)
  if (top) Object.assign(b, top)
  return JSON.parse(JSON.stringify(b))
}

const trimReq = (b) =>
  JSON.parse(
    JSON.stringify(b, (k, v) =>
      typeof v === 'string' && v.length > 260 ? v.slice(0, 260) + '...(' + v.length + ')' : v,
    ),
  )

async function run(label, b) {
  const wait = Math.max(0, lastAt + GAP - Date.now())
  if (wait) await sleep(wait)
  lastAt = Date.now()
  n += 1
  const started = Date.now()
  const filter = createStatsFilter({})
  let status = 0
  let failBody = ''
  let headerInfo = null
  try {
    const res = await http.requestStream(
      {
        url: base + '/api/chat',
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        data: JSON.stringify(b),
        timeout: 180000,
      },
      {
        onHeaders: (info) => {
          headerInfo = info
          if (info && info.status) status = info.status
        },
        onData: (chunk) => {
          if (status >= 400) failBody += chunk.toString('utf8')
          else filter.push(chunk)
        },
      },
    )
    if (res && res.status) status = res.status
  } catch (e) {
    failBody += ' ' + (e && e.message ? e.message : String(e))
    if (!status) status = 'curl-error'
  }
  const fin = filter.finish()
  const rec = {
    label,
    status,
    ms: Date.now() - started,
    text: fin.text,
    stats: fin.stats,
    failBody: failBody.slice(0, 800),
    http: headerInfo ? headerInfo : null,
    request: trimReq(b),
  }
  results.push(rec)
  writeFileSync(
    OUT + '/raw/' + String(n).padStart(2, '0') + '-' + label.replace(/[^a-z0-9]+/gi, '-').slice(0, 44) + '.json',
    JSON.stringify(rec, null, 2),
  )
  const preview = (fin.text || failBody || '').replace(/\s+/g, ' ').slice(0, 200)
  console.log('[' + String(n).padStart(2) + '] ' + label.padEnd(26) + ' status=' + status + ' ms=' + rec.ms + ' stats=' + (fin.stats ? JSON.stringify(fin.stats) : '-'))
  console.log('     -> ' + preview)
  return rec
}

const FIELD_PROMPT = 'Reply with exactly one word: OK'
const JSON_PROMPT = 'List two colors. Reply with ONLY a JSON object of the form {"colors":["...","..."]} and no other text.'
const TOOL = { type: 'function', function: { name: 'get_weather', description: 'Get current weather for a city', parameters: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] } } }

const phases = {
  async fields() {
    await run('baseline-plain', body({ messages: [msg('user', FIELD_PROMPT)] }))
    await run('response_format-json_object', body({ messages: [msg('user', JSON_PROMPT)], top: { response_format: { type: 'json_object' } } }))
    await run('response_format-json_schema', body({ messages: [msg('user', JSON_PROMPT)], top: { response_format: { type: 'json_schema', json_schema: { name: 'colors', schema: { type: 'object', properties: { colors: { type: 'array', items: { type: 'string' } } }, required: ['colors'] } } } } }))
    await run('tools', body({ messages: [msg('user', 'What is the weather in Paris right now? Use the tool if you have one.')], top: { tools: [TOOL] } }))
    await run('tool_choice-required', body({ messages: [msg('user', 'What is the weather in Paris right now?')], top: { tools: [TOOL], tool_choice: 'required' } }))
    await run('functions-legacy', body({ messages: [msg('user', 'What is the weather in Paris right now?')], top: { functions: [TOOL.function] } }))
    await run('temperature-0', body({ messages: [msg('user', FIELD_PROMPT)], top: { temperature: 0 } }))
    await run('seed-1', body({ messages: [msg('user', FIELD_PROMPT)], top: { seed: 1 } }))
    await run('max_tokens-10', body({ messages: [msg('user', 'Count from 1 to 50, comma separated, no other text.')], top: { max_tokens: 10 } }))
    await run('stop-F', body({ messages: [msg('user', 'Write the alphabet letters A B C D E F G H I J K L M N O P, space separated, no other text.')], top: { stop: ['F'] } }))
    await run('stream-true', body({ messages: [msg('user', FIELD_PROMPT)], top: { stream: true } }))
    writeFileSync(OUT + '/fields.json', JSON.stringify(results, null, 2))
  },

  async roles() {
    await run('fewshot-assistant-repeat', body({ messages: [msg('user', 'Repeat after me: PINEAPPLE'), msg('assistant', 'PINEAPPLE'), msg('user', 'Now repeat after me: MANGO')] }))
    await run('fewshot-json-2shot', body({ messages: [msg('user', 'What is the capital of France? Answer as JSON.'), msg('assistant', '{"answer":"Paris"}'), msg('user', 'What is the capital of Japan?')] }))
    await run('system-role-in-messages', body({ messages: [msg('system', 'Answer only with the single word BANANA, no other text.'), msg('user', 'What color is the sky?')] }))
    await run('tool-role-message', body({ messages: [msg('user', 'What is the weather in Paris?'), msg('tool', '{"weather":"sunny","tempC":21}')] }))
    writeFileSync(OUT + '/roles.json', JSON.stringify(results, null, 2))
  },

  async system() {
    await run('sysprompt-pineapple', body({ messages: [msg('user', 'What color is the sky?')], systemPrompt: 'Answer only with the single word PINEAPPLE, no other text.' }))
    await run('no-sysprompt-sky', body({ messages: [msg('user', 'What color is the sky?')] }))
    await run('sysprompt-json-shape', body({ messages: [msg('user', 'Give me two colors.')], systemPrompt: 'Reply with exactly one JSON object with keys a and b and nothing else. Example: {"a":"red","b":"blue"}. Do not use markdown or code fences.' }))
    await run('plain-json-shape', body({ messages: [msg('user', 'Reply with exactly one JSON object with keys a and b and nothing else. Example: {"a":"red","b":"blue"}. Do not use markdown or code fences.')] }))
    writeFileSync(OUT + '/system.json', JSON.stringify(results, null, 2))
  },

  async tools() {
    const llama = 'You have access to the following functions:\n<function=get_weather>{"name":"get_weather","description":"Get current weather for a city","parameters":{"type":"object","properties":{"city":{"type":"string"}},"required":["city"]}}</function>\nIf you choose to call a function ONLY reply in the following format with no prefix or suffix:\n<function=example_function_name>{"example_name":"example_value"}</function>'
    await run('llama-tool-sys', body({ messages: [msg('user', 'What is the weather in Paris right now?')], systemPrompt: llama }))
    await run('env-tools-sys', body({ messages: [msg('user', 'What is the weather in Paris right now?')], systemPrompt: 'Environment: ipython\nTools: get_weather(city: str) -> dict\nYou are a helpful assistant with tool calling capabilities.' }))
    writeFileSync(OUT + '/tools.json', JSON.stringify(results, null, 2))
  },

  async forcing() {
    const schemaSys = 'Output contract: reply with exactly one JSON object and nothing else. The object MUST have exactly the keys "city", "unit", "confidence". "city" is a string, "unit" is one of "C" or "F", "confidence" is a number between 0 and 1. No prose, no markdown, no code fences.'
    await run('schema-sys-dark', body({ messages: [msg('user', 'Is it cold where the polar bears live? Answer per the contract.')], systemPrompt: schemaSys }))
    await run('schema-sys-rain', body({ messages: [msg('user', 'Should I carry an umbrella in London today? Answer per the contract.')], systemPrompt: schemaSys }))
    await run('schema-user-turn', body({ messages: [msg('user', 'Should I carry an umbrella in London today? Reply with exactly one JSON object and nothing else, with keys "city","unit","confidence" (unit is "C" or "F", confidence a number 0-1). No prose.')] }))
    await run('tool-emulation-sys', body({ messages: [msg('user', 'What is the weather in Paris right now?')], systemPrompt: 'You are an assistant that can call tools. When a tool is needed, reply with ONLY one JSON object of the form {"tool":"<name>","arguments":{...}} and no other text. Available tools: get_weather(city: string) - returns current weather for a city.' }))
    writeFileSync(OUT + '/forcing.json', JSON.stringify(results, null, 2))
  },

  async rag() {
    const q = 'What is the exact default value of the topK setting used by the chatjimmy.ai chat API, and what does it do? If you do not know, say so briefly.'
    await run('rag-topk1-a', body({ messages: [msg('user', q)], topK: 1 }))
    await run('rag-topk8-a', body({ messages: [msg('user', q)], topK: 8 }))
    await run('rag-topk1-b', body({ messages: [msg('user', q)], topK: 1 }))
    await run('rag-topk8-b', body({ messages: [msg('user', q)], topK: 8 }))
    writeFileSync(OUT + '/rag.json', JSON.stringify(results, null, 2))
  },

  async decisive() {
    await run('rf-json_object-nopro', body({ messages: [msg('user', 'What color is the sky? Answer in a sentence.')], top: { response_format: { type: 'json_object' } } }))
    await run('rf-json_schema-nopro', body({ messages: [msg('user', 'What color is the sky? Answer in a sentence.')], top: { response_format: { type: 'json_schema', json_schema: { name: 'sky', schema: { type: 'object', properties: { color: { type: 'string' } }, required: ['color'] } } } } }))
    await run('role-robot', body({ messages: [msg('user', 'hi'), msg('robot', 'hello')] }))
    writeFileSync(OUT + '/decisive.json', JSON.stringify(results, null, 2))
  },

  async determinism() {
    const p = 'Name three primary colors, comma separated, no other text.'
    await run('det-1', body({ messages: [msg('user', p)] }))
    await run('det-2', body({ messages: [msg('user', p)] }))
    await run('det-3', body({ messages: [msg('user', p)] }))
    writeFileSync(OUT + '/determinism.json', JSON.stringify(results, null, 2))
  },
}

const wanted = process.argv.slice(2)
const order = wanted.length ? wanted : Object.keys(phases)
for (const name of order) {
  if (!phases[name]) {
    console.error('unknown phase: ' + name)
    process.exit(2)
  }
  console.log('=== phase ' + name + ' ===')
  await phases[name]()
}
console.log('=== done: ' + n + ' requests this process ===')

