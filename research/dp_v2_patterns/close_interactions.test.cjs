const assert = require('node:assert/strict')
const { test } = require('node:test')
require('../dp_panel_v3/ts-loader.cjs')
const { buildPanelTypeForecaster } = require('../../src/lib/combined-panel-type.ts')
const { record } = require('../digit_context_v1/forward_open_single.cjs')

const prior = [
  ['2026-11-29', '112', '123'],
  ['2026-12-06', '123', '155'],
  ['2026-12-13', '112', '122'],
]
function forecast(market, panel, rows = prior, day = '2026-12-20') {
  const history = rows.map(row => record('Sridevi', row))
  const make = buildPanelTypeForecaster({ Sridevi: history }, day, 'Sunday', panel, { market, rows: [] })
  return [make('open', 0.27), make('close', 0.24)]
}

test('only earlier, in-window, non-triple Closes inform the Sunday adjustment', () => {
  const extras = [
    ['2025-12-14', '112', '122'],
    ['2026-11-22', '112', '111'],
    ['2026-12-20', '112', '122'],
    ['2026-12-27', '112', '122'],
  ]
  for (const panel of [null, '112', '123']) {
    const actual = forecast('Sridevi', panel, [...prior, ...extras])
    // A historical triple Close can still provide an eligible Open.
    assert.deepEqual(actual[1], forecast('Sridevi', panel)[1])
  }
})

test('declaring Open leaves Open odds alone and respects market-specific Close effects', () => {
  const milan = forecast('Milan Day', '112')
  const rajdhani = forecast('Rajdhani Day', '112')
  assert.deepEqual(milan[0], forecast('Milan Day', null)[0])
  assert(milan[1].dpProbability > rajdhani[1].dpProbability)
  assert(forecast('Milan Day', '123')[1].dpProbability < forecast('Rajdhani Day', '123')[1].dpProbability)
  assert.deepEqual(forecast('Milan Day', '111')[1], forecast('Rajdhani Day', '111')[1])
  assert.deepEqual(forecast('Milan Day', '112', [], '2025-12-21'),
    forecast('Rajdhani Day', '112', [], '2025-12-21'))
})

test('only Sundays matching the declared Open type enter the additional update', () => {
  const market = 'Sridevi'
  const panel = '112'
  const original = forecast('Outside fitted markets', panel)[1].dpProbability
  const effect = require('../../src/lib/combined-close-interactions.json')[market]
  const odds = original / (1 - original) * Math.exp(0.5 * effect * 0.75)
  const expected = (160 * odds / (1 + odds) + 1) / 162
  assert(Math.abs(forecast(market, panel)[1].dpProbability - expected) < 1e-12)
})
