import { useState } from "react"
import { parsePatteBlock, sortManualRows, type ManualSort } from "@/lib/manual-patte"
import { repeatedDp, scorePanel } from "@/lib/repeated-dp"
import type { ManualImport, MarketSelection } from "@/lib/manual-dp"
import { useLiveOpens } from "./useLiveOpens"
import MarketPicker from "./MarketPicker"
import CopyPatte from "./CopyRepeatedPatte"
import styles from "./RepeatedDpSection.module.css"

const examples = ["112 445 000 110", "445 011 330 112"]
type Source = Omit<MarketSelection, "markets"> & {
  market: string
  panel: string | null
  shortHistory: boolean
}
type Block = { id: number; text: string; source?: Source }
const initialBlocks: Block[] = [{ id: 1, text: "" }, { id: 2, text: "" }]

function sourceLabel(source: Source) {
  return [source.market, source.model, source.side === "open" ? "Open" : "Close", source.date].join(" · ")
}

function isLateClose(source: Source) {
  return source.side === "close" && source.market === "Main Bazar"
}

function useBlockFeed(blocks: Block[], date: string, active: boolean, lateOnly = false) {
  const sources = blocks.flatMap(({ source }) =>
    source?.date === date && (!lateOnly || isLateClose(source)) ? [source] : [])
  const markets = [...new Set(sources.map(source => source.market))]
  const side = sources.some(source => source.side === "close") ? "close" : "open"
  return useLiveOpens(date, markets, active && markets.length > 0, side)
}

function focusBlock(id: number) {
  requestAnimationFrame(() => {
    const field = document.getElementById(`patte-block-${id}`)
    field?.focus({ preventScroll: true })
    field?.scrollIntoView({ block: "nearest" })
  })
}

export default function ManualPatteBlocks({ active, date, today, side }: {
  active: boolean; date: string; today: string; side: MarketSelection["side"]
}) {
  const [picking, setPicking] = useState(false)
  const [blocks, setBlocks] = useState(initialBlocks)
  const [undo, setUndo] = useState<{ blocks: typeof blocks; message: string }>()
  const [pasteError, setPasteError] = useState<number>()
  const [sort, setSort] = useState<ManualSort>("most")
  const [filter, setFilter] = useState("all")
  const yesterday = new Date(Date.parse(today) - 86400000).toISOString().slice(0, 10)
  const live = useBlockFeed(blocks, today, active)
  const late = useBlockFeed(blocks, yesterday, active, true)
  const parsed = blocks.map(block => {
    const market = block.source?.market
    const duplicate = market && blocks.some(other => other.id !== block.id && other.source?.market === market)
    const name = market ? duplicate ? `${market} (#${block.id})` : market : "Block " + block.id
    return { ...block, name, ...parsePatteBlock(block.text) }
  })
  const used = parsed.filter(block => block.panels.length)
  const invalid = parsed.some(block => block.invalid.length)
  const ready = used.length >= 2 && !invalid
  const rows = ready ? sortManualRows(repeatedDp(Object.fromEntries(
    used.map(({ name, panels }) => [name, panels]),
  )), sort) : []
  const draws = used.flatMap(({ name, source }) => {
    if (!source) return []
    const { date, side, market } = source
    const feed = date === today ? live : date === yesterday && isLateClose(source) ? late : null
    const panel = feed?.[side][market] ?? source.panel
    return [{ ...scorePanel(name, panel, rows), source, stale: feed?.stale, pending: date === today }]
  })
  const counts = [...new Set(rows.map(row => row.markets.length))].sort((a, b) => a - b)
  const effectiveFilter = counts.includes(Number(filter)) ? filter : "all"
  const visible = rows.filter(row => effectiveFilter === "all" || row.markets.length === Number(effectiveFilter))

  const empty = blocks.every(block => !block.text)

  function update(next: typeof blocks, message?: string) {
    setUndo(message ? { blocks, message } : undefined)
    setPasteError(undefined)
    setFilter("all")
    setBlocks(next)
  }

  function edit(id: number, text: string, message?: string) {
    update(blocks.map(block => block.id === id ? { id, text } : block), message)
  }

  function apply(selection: MarketSelection, { lists, shortHistory, panels }: ManualImport) {
    const next = [...blocks]
    const { date, model, side, markets } = selection
    for (const market of markets) {
      const source = { market, date, model, side, panel: panels[market], shortHistory }
      let index = next.findIndex(block => block.source?.market === market && block.source.date === date &&
        block.source.model === model && block.source.side === side)
      if (index < 0) index = next.findIndex(block => !block.text.trim())
      const data = { source, text: lists[market].join(" ") }
      if (index < 0) next.push({ ...data, id: next[next.length - 1].id + 1 })
      else next[index] = { ...data, id: next[index].id }
    }
    const count = selection.markets.length
    update(next, `Loaded ${count} ${count === 1 ? "market" : "markets"}`)
    setPicking(false)
    requestAnimationFrame(() => document.getElementById("load-dp")?.scrollIntoView({ block: "nearest" }))
  }

  async function paste(id: number) {
    const field = document.getElementById(`patte-block-${id}`)
    if (!(field instanceof HTMLTextAreaElement)) return
    field.focus()
    field.scrollIntoView({ block: "nearest" })
    try {
      const text = await navigator.clipboard.readText()
      if (!field.isConnected || field.value) return
      if (text.trim()) {
        setBlocks(current => current.map(block => block.id === id ? { id, text } : block))
        setUndo(undefined)
        setFilter("all")
        setPasteError(undefined)
        return
      }
    } catch {
      // Browsers may require pasting directly into the focused field.
    }
    if (field.isConnected && !field.value) setPasteError(id)
  }

  if (picking && active) return (
    <section className={styles.manual} aria-label="Load market rankings">
      <MarketPicker date={date} today={today} side={side} apply={apply} cancel={() => setPicking(false)} />
    </section>
  )

  return (
    <section className={styles.manual} aria-label="Manual patte comparison">
      <div className={styles.toolbar}>
        <h2>Find repeated patte</h2>
        {empty ? <button type="button" onClick={() => {
          update(blocks.map((block, i) => ({ ...block, text: examples[i] ?? "" })))
        }}>Try example</button> : <button type="button" onClick={() => {
          update(initialBlocks, "All blocks cleared")
        }}>Clear all</button>}
      </div>
      <button type="button" id="load-dp" className={styles.load} onClick={() => setPicking(true)}>
        Load top 30 DP from markets
      </button>
      {ready && rows.length ? <div className={styles.toolbar}>
        <button type="button" onClick={() => document.getElementById("manual-repeats")?.scrollIntoView()}>
          View {rows.length} {rows.length === 1 ? "repeat" : "repeats"} ↓
        </button>
      </div> : <p>Choose V1 or V2, or paste your own lists below.</p>}
      {undo && <div className={styles.toolbar}>
        <span role="status">{undo.message}</span>
        <button type="button" onClick={() => update(undo.blocks)}>Undo</button>
      </div>}
      {draws.length > 0 && (
        <table aria-label="Actual manual results" className={styles.opens}>
          <thead><tr><th>Market</th><th>Actual</th><th>DP hit</th></tr></thead>
          <tbody aria-live="polite">{draws.map(({ market, source, panel, digit, count, hit, pending }) => (
            <tr key={market} data-hit={hit}>
              <th scope="row">{market}
                <small>{source.model} · {source.side === "open" ? "Open" : "Close"}</small>
                <small>{source.date === today ? "Today" : source.date}</small>
              </th>
              <td>{panel ? `${panel}–${digit}` : pending ? "Pending" : "Missing"}</td>
              <td>{!panel || !ready ? "—" : hit ? `${count}× hit` : count
                ? <span className={styles.elsewhere}>{count}× elsewhere</span> : "No hit"}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
      {draws.some(draw => draw.stale) && <p>Live updates delayed. Retrying automatically.</p>}
      {used.some(block => block.source?.shortHistory) && <p>Some rankings use less than 28 months of history.</p>}
      <details>
        <summary>Formats &amp; matching rules</summary>
        <p>Use 3-digit SP, DP or TP patte only. Separate them with spaces, commas, dashes or new lines. Leave out headings and amounts.</p>
        <p>011 and 110 match. Each patta counts once per block. Nothing is sent to WhatsApp.</p>
        <p>A hit means the actual patta repeated and appeared in that market’s block. Editing an imported list turns it into an unlinked manual block.</p>
      </details>
      {parsed.map(({ id, text, panels, source, invalid: errors }, index) => (
        <div key={id} className={styles.block}>
          <div className={styles.toolbar}>
            <label htmlFor={`patte-block-${id}`}>Block {id}</label>
            <span id={`patte-count-${id}`}>{panels.length > 0 && `·  ${panels.length} unique`}</span>
            {text ? <button type="button" aria-label={`Clear block ${id}`} onClick={() => {
              edit(id, "", `Block ${id} cleared`)
              focusBlock(id)
            }}>Clear</button> : <button type="button" aria-label={`Paste into block ${id}`} onClick={() => paste(id)}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                <rect x="8" y="2" width="8" height="5" rx="2" />
                <path d="M8 4H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-2M8 12h8M8 16h6" />
              </svg>Paste
            </button>}
            {blocks.length > 2 && <button type="button" aria-label={`Remove block ${id}`} onClick={() => {
              update(blocks.filter(block => block.id !== id), `Block ${id} removed`)
              focusBlock((blocks[index + 1] ?? blocks[index - 1]).id)
            }} className={styles.remove}>×</button>}
          </div>
          {source && <div className={styles.source}>{sourceLabel(source)}</div>}
          <textarea id={`patte-block-${id}`} value={text} rows={source ? 5 : 2} spellCheck={false} autoComplete="off"
            placeholder={examples[index % 2]}
            aria-invalid={!!errors.length} aria-describedby={`patte-count-${id} patte-status-${id}`}
            onChange={event => edit(id, event.currentTarget.value)} />
          <div id={`patte-status-${id}`} aria-live="polite">
            {errors.length > 0 && <p>Use 3 digits per patta. Check {errors.slice(0, 4).map(token => token.slice(0, 24)).join(", ")}{errors.length > 4 && "…"}.</p>}
            {pasteError === id && <p>Couldn’t read the clipboard. Paste directly into this block.</p>}
          </div>
        </div>
      ))}
      <button type="button" className={styles.add} onClick={() => {
        const id = blocks[blocks.length - 1].id + 1
        update([...blocks, { id, text: "" }])
        focusBlock(id)
      }}><span aria-hidden="true">+</span> Add block</button>
      {!ready ? !empty && <p role="status">{invalid ? "Fix the highlighted entries to see repeats."
        : "Add a list to another block to compare."}</p>
        : !rows.length ? <p role="status">No repeats across these {used.length} blocks.</p>
        : <>
          <h3 id="manual-repeats" role="status">{visible.length === rows.length ? rows.length : `${visible.length} of ${rows.length}`} repeated {rows.length === 1 ? "patta" : "patte"}</h3>
          <div className={styles.controls}>
            <label>Sort by <select value={sort} onChange={event => setSort(event.currentTarget.value as ManualSort)}>
              <option value="most">Most blocks</option>
              <option value="least">Fewest blocks</option>
              <option value="patta">Patta ↑</option>
            </select></label>
            <label>Show <select value={effectiveFilter} onChange={event => setFilter(event.currentTarget.value)}>
              <option value="all">All repeats</option>
              {counts.map(n => <option key={n} value={n}>{n} blocks only</option>)}
            </select></label>
          </div>
          <CopyPatte key={visible.map(row => row.panel + ":" + row.markets.length).join(",")}
            rows={visible} groupLabel="Copy manual results" />
          <table aria-label="Repeated manual patte">
            <thead><tr><th>Patta</th><th>Found in</th><th>Count</th></tr></thead>
            <tbody>{visible.map(({ panel, markets }) => {
              const matches = draws.filter(draw => draw.panel === panel)
              const hits = matches.filter(draw => draw.hit)
              const others = matches.filter(draw => !draw.hit)
              return (
                <tr key={panel} data-all={markets.length === used.length} data-hit={hits.length > 0}>
                  <th scope="row">{panel}</th>
                  <td>{markets.join(", ")}
                    {hits.length > 0 && <strong>Hit in {hits.map(draw => draw.market).join(", ")}</strong>}
                    {others.length > 0 && <strong className={styles.elsewhere}>
                      Drawn in {others.map(draw => draw.market).join(", ")} outside this list
                    </strong>}
                  </td>
                  <td>{markets.length}×</td>
                </tr>
              )
            })}</tbody>
          </table>
        </>}
    </section>
  )
}
