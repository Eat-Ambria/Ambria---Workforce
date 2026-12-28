import { useEffect, useRef, useState } from 'react'
import { translateToHindi, transliterateToHindi } from './translate'

// Hindi for text that is stored in English only (the equipment sheet's names,
// sizes and remarks), shown on the view-only page when it is read in Hindi.
//
//   kind 'text': translated by meaning ("Deep Freezer Metal")
//   kind 'name': written in Devanagari, not translated ("Karan" -> करण) —
//                a person's name has no meaning to translate
//
// Display only: nothing is written back. Each answer is kept on the device
// (localStorage), so a second visit shows Hindi at once and asks nobody.
// A failure leaves the English in place and is not retried this session.

const KEY = 'aw-hindi-text-v1'
let cache = null
const failed = new Set()
const inflight = new Map()

const store = () => {
  if (!cache) {
    try { cache = JSON.parse(localStorage.getItem(KEY) || '{}') || {} } catch { cache = {} }
  }
  return cache
}
const persist = () => { try { localStorage.setItem(KEY, JSON.stringify(cache)) } catch { /* full or private mode */ } }

const keyOf = (kind, text) => `${kind}|${String(text).trim()}`
// Worth asking for: a real English word in it. "350 L" or "100 L, SS" stays.
const wants = (text) => /[A-Za-z]{3,}/.test(text || '')

function fetchOne(kind, text) {
  const key = keyOf(kind, text)
  if (store()[key] != null || failed.has(key)) return Promise.resolve()
  if (inflight.has(key)) return inflight.get(key)
  const job = (async () => {
    try {
      const q = String(text).trim()
      const out = kind === 'name' ? await transliterateToHindi(q) : await translateToHindi(q)
      if (out) { store()[key] = out; persist() } else failed.add(key)
    } catch {
      failed.add(key)
    } finally {
      inflight.delete(key)
    }
  })()
  inflight.set(key, job)
  return job
}

// items: [kind, text] pairs to have ready. Returns tr(text, kind): the Hindi
// once it is in, the English until then (and whenever `on` is false).
export function useHindiText(items, on) {
  const [, bump] = useState(0)
  const latest = useRef(items)
  latest.current = items
  const sig = on ? items.map(([kind, text]) => (text ? keyOf(kind, text) : '')).join('\n') : ''

  useEffect(() => {
    if (!sig) return undefined
    let live = true
    const todo = latest.current.filter(([kind, text]) => text && wants(text) && store()[keyOf(kind, text)] == null && !failed.has(keyOf(kind, text)))
    const queue = [...todo]
    // four at a time: quick, without flooding the translator
    const worker = async () => {
      while (live && queue.length) {
        const [kind, text] = queue.shift()
        await fetchOne(kind, text)
        if (live) bump((n) => n + 1)
      }
    }
    Promise.all([worker(), worker(), worker(), worker()])
    return () => { live = false }
  }, [sig])

  return (text, kind = 'text') => {
    if (!on || !text) return text
    return store()[keyOf(kind, text)] || text
  }
}
