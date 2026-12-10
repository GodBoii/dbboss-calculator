const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { readFileSync } = require('node:fs')
const { gunzipSync } = require('node:zlib')

const modes = ['absent', 'present', 'single', 'allThree']
const digest = bytes => createHash('sha256').update(bytes).digest('hex')

function ledger(path) {
  const bytes = readFileSync(path)
  const [header, ...rows] = bytes.toString('utf8').replace(/^\uFEFF/, '').trim().split(/\r?\n/).map(JSON.parse)
  return { header, rows, digest: digest(bytes) }
}

function validPick(digits, length) {
  return Array.isArray(digits) && digits.length === length && new Set(digits).size === length &&
    digits.every(digit => Number.isInteger(digit) && digit >= 0 && digit <= 9)
}

function score(panel, { absent, present, single }) {
  assert(validPick(absent, 2) && validPick(present, 2) && validPick([single], 1))
  const contains = digit => panel.includes(String(digit))
  const hits = { absent: absent.every(digit => !contains(digit)), present: present.every(contains), single: contains(single) }
  return { ...hits, allThree: Object.values(hits).every(Boolean) }
}

function aggregate(rows) {
  return { panels: rows.length, ...Object.fromEntries(modes.map(mode => [mode, rows.filter(row => row.hits[mode]).length])) }
}

function summarize(before, after) {
  const { header } = before
  assert(header.releasedOpenSingle && header.presentPolicy === 'production-pool' && !header.closeOnly && !header.closeAfterOpen)
  assert(after.header.closeAfterOpen && ['sha256', 'start', 'end'].every(key => after.header[key] === header[key]))
  const bytes = readFileSync(header.source)
  assert.equal(digest(bytes), header.sha256)
  const { charts } = JSON.parse(gunzipSync(bytes))
  const seen = new Set()
  const post = new Map(after.rows.map(row => [`${row.market}|${row.date}`, row]))
  assert.equal(post.size, after.rows.length)
  const daily = new Map()
  for (const row of before.rows) {
    const { market, date, side, panel, baseline } = row
    const key = `${market}|${date}|${side}`
    assert(!seen.has(key) && ['open', 'close'].includes(side) && date >= header.start && date <= header.end)
    const actual = charts[market]?.find(([day]) => day === date)
    assert.equal(panel, actual?.[side === 'open' ? 1 : 2], key)
    assert(header.panels.includes(panel), key)
    seen.add(key)
    const entry = daily.get(date) ?? { open: [], closeBeforeOpen: [], closeAfterOpen: [] }
    const detail = { market, panel, pick: baseline, hits: score(panel, baseline) }
    if (side === 'open') entry.open.push(detail)
    else {
      entry.closeBeforeOpen.push(detail)
      const known = post.get(`${market}|${date}`)
      assert(known?.side === 'close' && known.knownOpenPanel === actual[1] && known.panel === panel, key)
      post.delete(`${market}|${date}`)
      const adjusted = { ...known.baseline, single: baseline.single }
      entry.closeAfterOpen.push({ market, panel, declaredOpen: actual[1], pick: adjusted, hits: score(panel, adjusted) })
    }
    daily.set(date, entry)
  }
  assert.equal(post.size, 0, 'Unpaired confirmed-Open forecast')
  const dates = [...daily.keys()].sort()
  const byDate = Object.fromEntries(dates.map(date => {
    const phases = daily.get(date)
    for (const [market, draws] of Object.entries(charts)) {
      if (!draws.some(([day, open, close]) => day === date && open && close)) continue
      for (const side of ['open', 'close']) assert(seen.has(`${market}|${date}|${side}`), 'Missing eligible panel')
    }
    return [date, { preOpen: aggregate([...phases.open, ...phases.closeBeforeOpen]),
      confirmedOpen: aggregate([...phases.open, ...phases.closeAfterOpen]),
      phases: Object.fromEntries(Object.entries(phases).map(([phase, rows]) => [phase, { ...aggregate(rows), rows }])) }]
  }))
  assert.equal(dates[0], header.start)
  assert.equal(dates.at(-1), header.end)
  return { chartSha256: header.sha256, forecastLedgerSha256: { before: before.digest, after: after.digest },
    capturedAt: header.capturedAt, start: header.start, end: header.end, daily: byDate }
}

if (require.main === module) {
  const [before, after] = process.argv.slice(2)
  assert(before && after, 'Use RELEASED_BEFORE_OPEN.jsonl CONFIRMED_OPEN.jsonl')
  console.log(JSON.stringify(summarize(ledger(before), ledger(after)), null, 2))
}
