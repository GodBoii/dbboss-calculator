import {
  HISTORICAL_LOOKBACK_MONTHS,
  historicalCutoffISO,
  replayHistoryCutoffISO,
} from './prediction-contract'
import { indiaISODate } from './india-time'

/**
 * IndexedDB persistence layer for DBBoss Analysis.
 *
 * Panels include partial Open results. Market verification times live separately
 * so confirming a snapshot does not require rewriting unchanged rows.
 */

export interface PanelRecord {
  id: string // `${market}|${ISO calendar date}`; legacy ids are normalized on read.
  market: string
  dateRangeStart: string
  dateRangeEnd: string
  day: string
  openPanel: string
  openSutta: number
  jodi: string
  closePanel: string
  closeSutta: number
  savedAt: number // epoch ms
  openObservedAt?: number
  closeObservedAt?: number
  sourceJodi?: string // Retain a contradictory source value for diagnosis.
}

const DB_NAME = 'dbboss_v2'
const DB_VERSION = 3
const STORE_NAME = 'panels'
const VERIFICATION_STORE = 'historyVerification'
const DAILY_PICKS_STORE = 'dailyPicks'

export interface MarketHistorySnapshot {
  records: PanelRecord[]
  verifiedAt: number | null
}

export type VerifiedHistorySnapshot = MarketHistorySnapshot & { verifiedAt: number }

/** @deprecated Prefer HISTORICAL_LOOKBACK_MONTHS; retained for API compatibility. */
export const RECENT_HISTORY_DAYS = 853
export { HISTORICAL_LOOKBACK_MONTHS }

let dbPromise: Promise<IDBDatabase> | null = null

function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)

    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' })
        store.createIndex('market', 'market', { unique: false })
        store.createIndex('savedAt', 'savedAt', { unique: false })
      }
      if (!db.objectStoreNames.contains(VERIFICATION_STORE)) db.createObjectStore(VERIFICATION_STORE)
      db.createObjectStore(DAILY_PICKS_STORE)
    }

    request.onsuccess = () => {
      const db = request.result
      db.onversionchange = () => { db.close(); dbPromise = null }
      resolve(db)
    }
    request.onerror = () => { dbPromise = null; reject(request.error) }
    request.onblocked = () => { dbPromise = null; reject(new Error('Close other app tabs and retry opening saved history.')) }
  })

  return dbPromise
}

export async function getDailyPrediction(key: string): Promise<unknown> {
  const db = await openDB()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DAILY_PICKS_STORE, 'readonly')
    const request = tx.objectStore(DAILY_PICKS_STORE).get(key)
    tx.oncomplete = () => resolve(request.result)
    tx.onabort = () => reject(tx.error)
  })
}

export async function putDailyPrediction(key: string, entry: { requestedAt: string; date: string; picks: unknown }): Promise<void> {
  const db = await openDB()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DAILY_PICKS_STORE, 'readwrite')
    const store = tx.objectStore(DAILY_PICKS_STORE)
    const previous = store.get(key)
    previous.onsuccess = () => {
      if (!previous.result || previous.result.requestedAt <= entry.requestedAt) store.put(entry, key)
    }
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error)
  })
}

const DAY_OFFSETS: Record<string, number> = {
  Monday: 0,
  Tuesday: 1,
  Wednesday: 2,
  Thursday: 3,
  Friday: 4,
  Saturday: 5,
  Sunday: 6,
}

// Replay revisits the same chart weeks across markets and forecast dates.
const datesByWeekday = Array.from({ length: 7 }, () => new Map<string, string>())

/** Parse DD/MM/YYYY into a UTC date. */
export function parsePanelDate(dateStr: string): Date | null {
  // Handle formats: "DD/MM/YYYY", "DD-MM-YYYY", "DD/MM/YY"
  const match = /^(\d{1,2})[/-](\d{1,2})[/-](\d{2}|\d{4})$/.exec(dateStr)
  if (!match) return null
  const day = Number(match[1])
  const month = Number(match[2])
  let year = Number(match[3])
  if (year < 100) year += 2000
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date : null
}

export function getRecordISODate(record: Pick<PanelRecord, 'dateRangeStart' | 'day'>): string | null {
  if (!Object.hasOwn(DAY_OFFSETS, record.day)) return null
  const offset = DAY_OFFSETS[record.day]
  const dates = datesByWeekday[offset]
  const cached = dates.get(record.dateRangeStart)
  if (cached !== undefined) return cached
  const start = parsePanelDate(record.dateRangeStart)
  if (!start) return null
  start.setUTCDate(start.getUTCDate() + offset)
  const iso = start.toISOString().slice(0, 10)
  if (dates.size >= 2048) dates.clear()
  dates.set(record.dateRangeStart, iso)
  return iso
}

export class HistoryValidationError extends Error {
  constructor(public readonly market: string, message: string) { super(message); this.name = 'HistoryValidationError' }
}

/** Validate network/storage data, merge agreeing partials, and reject ambiguity. */
export function normalizeRecords(input: unknown, market: string, fetchedAt?: number): PanelRecord[] {
  const fail = (reason: string): never => { throw new HistoryValidationError(market, reason) }
  if (!Array.isArray(input)) return fail(`Invalid ${market} history response.`)
  const byDate = new Map<string, PanelRecord>()
  const legal = (panel: string) => /^\d{3}$/.test(panel) && [...panel].every((d,i,a) => i === 0 || (Number(a[i-1]) || 10) <= (Number(d) || 10))
  const sum = (panel: string) => panel ? [...panel].reduce((n,d) => n + Number(d),0) % 10 : -1
  for (const row of input) {
    if (!row || typeof row !== 'object' || row.market !== market) return fail(`Invalid market in ${market} history.`)
    if (typeof row.dateRangeStart !== 'string' || typeof row.day !== 'string' || typeof row.openPanel !== 'string' || typeof row.closePanel !== 'string') return fail(`Malformed ${market} history row.`)
    const iso = getRecordISODate(row)
    if (!iso) return fail(`Invalid ${market} history date or weekday.`)
    if ((!row.openPanel && !row.closePanel) || (row.openPanel && !legal(row.openPanel)) || (row.closePanel && !legal(row.closePanel))) return fail(`Invalid ${market} panel on ${iso}.`)
    const previous = byDate.get(iso)
    if (previous && ((previous.openPanel && row.openPanel && previous.openPanel !== row.openPanel) || (previous.closePanel && row.closePanel && previous.closePanel !== row.closePanel))) return fail(`Conflicting ${market} history on ${iso}`)
    const openPanel = row.openPanel || previous?.openPanel || ''
    const closePanel = row.closePanel || previous?.closePanel || ''
    const openSutta = sum(openPanel), closeSutta = sum(closePanel)
    const jodi = openPanel && closePanel ? `${openSutta}${closeSutta}` : ''
    const savedAt = fetchedAt ?? row.savedAt
    if (!Number.isFinite(savedAt) || savedAt < 0) return fail(`Invalid ${market} history timestamp.`)
    const sourceJodi = typeof row.sourceJodi === 'string' ? row.sourceJodi
      : typeof row.jodi === 'string' && row.jodi && row.jodi !== jodi ? row.jodi : previous?.sourceJodi
    const record: PanelRecord = {id:`${market}|${iso}`,market,dateRangeStart:row.dateRangeStart,
      dateRangeEnd:typeof row.dateRangeEnd === 'string' ? row.dateRangeEnd : row.dateRangeStart,
      day:row.day,openPanel,closePanel,openSutta,closeSutta,jodi,savedAt}
    if (sourceJodi) record.sourceJodi = sourceJodi
    if (fetchedAt === undefined) {
      if (typeof row.openObservedAt === 'number' && Number.isFinite(row.openObservedAt) && row.openObservedAt > 0) {
        record.openObservedAt = row.openObservedAt
      }
      if (typeof row.closeObservedAt === 'number' && Number.isFinite(row.closeObservedAt) && row.closeObservedAt > 0) {
        record.closeObservedAt = row.closeObservedAt
      }
    }
    byDate.set(iso, record)
  }
  return [...byDate.entries()].sort(([a],[b]) => a.localeCompare(b)).map(([,row]) => row)
}

function readStoredSnapshot(market: string, rows: unknown, checked: unknown): MarketHistorySnapshot {
  try {
    const records = filterRecordsByRecentHistory(normalizeRecords(rows, market))
    const verifiedAt = typeof checked === 'number' && Number.isFinite(checked) && checked > 0 ? checked : null
    return { records, verifiedAt }
  } catch (error) {
    if (!(error instanceof HistoryValidationError)) throw error
    return { records: [], verifiedAt: null }
  }
}

/** Read every required market from the same IndexedDB snapshot. */
export async function getMarketHistorySnapshots(markets: string[]): Promise<Record<string, MarketHistorySnapshot>> {
  const db = await openDB()
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_NAME, VERIFICATION_STORE], 'readonly')
    const panels = tx.objectStore(STORE_NAME).index('market')
    const verification = tx.objectStore(VERIFICATION_STORE)
    const reads = markets.map(market => ({
      market,
      rows: panels.getAll(market),
      checked: verification.get(market),
    }))
    tx.oncomplete = () => {
      try {
        resolve(Object.fromEntries(reads.map(({ market, rows, checked }) =>
          [market, readStoredSnapshot(market, rows.result, checked.result)])))
      } catch (error) { reject(error) }
    }
    tx.onabort = () => reject(tx.error ?? new Error('Could not read saved history.'))
  })
}

function samePanelRecord(previous: PanelRecord, incoming: PanelRecord): boolean {
  return previous.dateRangeStart === incoming.dateRangeStart && previous.dateRangeEnd === incoming.dateRangeEnd
    && previous.day === incoming.day && previous.openPanel === incoming.openPanel && previous.closePanel === incoming.closePanel
    && previous.openSutta === incoming.openSutta && previous.closeSutta === incoming.closeSutta && previous.jodi === incoming.jodi
    && previous.sourceJodi === incoming.sourceJodi && previous.openObservedAt === incoming.openObservedAt
    && previous.closeObservedAt === incoming.closeObservedAt
}

/** Reconcile complete verified responses with the device cache in one transaction. */
export async function saveHistorySnapshots(
  histories: Record<string, VerifiedHistorySnapshot>,
  signal: AbortSignal,
): Promise<{ saved: Record<string, VerifiedHistorySnapshot>; rejected: Record<string, string> }> {
  const db = await openDB()
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_NAME, VERIFICATION_STORE], 'readwrite')
    const panels = tx.objectStore(STORE_NAME)
    const byMarket = panels.index('market')
    const verification = tx.objectStore(VERIFICATION_STORE)
    const saved: Record<string, VerifiedHistorySnapshot> = {}
    const rejected: Record<string, string> = {}
    const abort = () => {
      try { tx.abort() }
      catch (error) {
        // A committed transaction can still have its completion event queued.
        if (!(error instanceof DOMException && error.name === 'InvalidStateError')) throw error
      }
    }
    signal.addEventListener('abort', abort, { once: true })
    tx.oncomplete = () => {
      signal.removeEventListener('abort', abort)
      resolve({ saved, rejected })
    }
    tx.onabort = () => {
      signal.removeEventListener('abort', abort)
      reject(signal.aborted ? signal.reason : tx.error ?? new Error('Could not save history. Previous data was kept.'))
    }
    for (const [market, incoming] of Object.entries(histories)) {
      const checked = verification.get(market)
      const rows = byMarket.getAll(market)
      rows.onsuccess = () => {
        try {
          const stored = readStoredSnapshot(market, rows.result, checked.result)
          if (stored.records.length && stored.verifiedAt !== null && stored.verifiedAt > incoming.verifiedAt) {
            saved[market] = { records: stored.records, verifiedAt: stored.verifiedAt }
            return
          }
          const latest = stored.records.at(-1)
          if (stored.verifiedAt !== null && latest && latest.id >= incoming.records[0].id) {
            const updated = incoming.records.find(row => row.id === latest.id)
            if (!updated || (latest.openPanel && !updated.openPanel) || (latest.closePanel && !updated.closePanel)) {
              rejected[market] = `${market} no longer returned its latest saved result. Saved history was kept.`
              return
            }
          }
          const existing = new Map<string, PanelRecord>(rows.result.map(row => [row.id, row]))
          const recent = indiaISODate(new Date(incoming.verifiedAt - 86_400_000))
          for (const row of incoming.records) {
            const previous = existing.get(row.id)
            const date = getRecordISODate(row)
            const observation = date && date >= recent ? incoming.verifiedAt : undefined
            const observed = { ...row }
            if (row.openPanel) observed.openObservedAt =
              (previous?.openPanel === row.openPanel ? previous.openObservedAt : undefined) ?? observation
            if (row.closePanel) observed.closeObservedAt =
              (previous?.closePanel === row.closePanel ? previous.closeObservedAt : undefined) ?? observation
            if (!previous || !samePanelRecord(previous, observed)) panels.put(observed)
            existing.delete(row.id)
          }
          for (const id of existing.keys()) panels.delete(id)
          verification.put(incoming.verifiedAt, market)
          saved[market] = incoming
        } catch (error) {
          tx.abort()
          reject(error)
        }
      }
    }
  })
}

export function filterRecordsByRecentHistory(
  records: PanelRecord[],
  months?: number,
): PanelRecord[] {
  const dated = records
    .map((record) => ({ record, isoDate: getRecordISODate(record) }))
    .filter((item): item is { record: PanelRecord; isoDate: string } => Boolean(item.isoDate))

  if (dated.length === 0) return records

  const newestISO = dated.reduce((max, item) => item.isoDate > max ? item.isoDate : max, dated[0].isoDate)
  const minISO = months === undefined ? replayHistoryCutoffISO(newestISO) : historicalCutoffISO(newestISO, months)
  return dated
    .filter((item) => item.isoDate >= minISO)
    .map((item) => item.record)
}

/** Store an array of panel records (upserts by id). */
export async function saveRecords(records: PanelRecord[]): Promise<void> {
  const db = await openDB()
  const markets = [...new Set(records.map(row => row.market))]
  const recentRecords = markets.flatMap(market => filterRecordsByRecentHistory(normalizeRecords(records.filter(row => row.market === market), market)))
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_NAME, VERIFICATION_STORE], 'readwrite')
    const store = tx.objectStore(STORE_NAME)
    try {
      for (const record of recentRecords) store.put(record)
      for (const market of markets) tx.objectStore(VERIFICATION_STORE).delete(market)
    }
    catch (error) { tx.abort(); reject(error) }
    tx.oncomplete = () => resolve()
    tx.onerror = (e) => reject((e.target as IDBTransaction).error)
    tx.onabort = () => reject(tx.error ?? new Error('History write was aborted.'))
  })
}

/** Retrieve all records for a given market, sorted chronologically (oldest first). */
export async function getRecordsByMarket(market: string): Promise<PanelRecord[]> {
  return (await getMarketHistorySnapshots([market]))[market].records
}

/** How many records do we have for this market? */
export async function getRecordCount(market: string): Promise<number> {
  const records = await getRecordsByMarket(market)
  return records.length
}

/** Delete all records for a market (force re-scrape). */
export async function clearMarket(market: string): Promise<void> {
  const db = await openDB()
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_NAME, VERIFICATION_STORE], 'readwrite')
    const store = tx.objectStore(STORE_NAME)
    tx.objectStore(VERIFICATION_STORE).delete(market)
    const index = store.index('market')
    const request = index.openCursor(IDBKeyRange.only(market))
    request.onsuccess = (e) => {
      const cursor = (e.target as IDBRequest<IDBCursorWithValue>).result
      if (cursor) {
        cursor.delete()
        cursor.continue()
      }
    }
    tx.oncomplete = () => resolve()
    tx.onerror = (e) => reject((e.target as IDBTransaction).error)
  })
}
