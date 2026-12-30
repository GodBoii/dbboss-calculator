import { type NextRequest } from 'next/server'
import { assembleChart } from '@/lib/assemble-chart'
import { ANALYSIS_MARKET_URLS } from '@/lib/analysis-markets'
import { fetchIndependentChartRows } from '@/lib/panel-history-supplement'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

async function fetchChart(url: URL, market: string, signal: AbortSignal, headers: HeadersInit) {
  const knownChart = url.href === ANALYSIS_MARKET_URLS[market]
  const options = { cache: 'no-store', headers } as const
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(9000)])
  try {
    const response = await fetch(url.href, {
      ...options,
      signal: knownChart ? AbortSignal.any([deadline, AbortSignal.timeout(5000)]) : deadline,
    })
    if (response.ok || !knownChart) return response
    await response.body?.cancel()
  } catch (error) {
    if (!knownChart || deadline.aborted) throw error
  }
  // Use the worker's direct provider only for a matching configured market path.
  return fetch('https://dpbossss.com' + url.pathname, { ...options, signal: deadline, redirect: 'error' })
}

/**
 * Thin CORS-bypass proxy for Matka panel data.
 * The browser cannot directly fetch the chart provider due to CORS.
 * Older clients and research scripts still request assembled JSON.
 *
 * GET /api/scrape?url=<encoded_market_url>&market=<market_name>
 */
export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams
  const targetUrl = searchParams.get('url')
  const marketName = searchParams.get('market') ?? 'Unknown'

  if (!targetUrl) {
    return Response.json({ error: 'Missing url parameter' }, { status: 400 })
  }

  // Security: Only allow the trusted chart host and its current redirect target.
  let parsedUrl: URL
  try {
    parsedUrl = new URL(targetUrl)
  } catch {
    return Response.json({ error: 'Invalid URL' }, { status: 400 })
  }

  if (parsedUrl.protocol !== 'https:' || (parsedUrl.hostname !== 'dpbossss.boston' && parsedUrl.hostname !== 'dpboss.tax')) {
    return Response.json({ error: 'URL not allowed' }, { status: 403 })
  }

  try {
    const sourceOnly = searchParams.get('format') === 'source'
    if (sourceOnly && targetUrl !== ANALYSIS_MARKET_URLS[marketName]) {
      return Response.json({ error: 'Unknown chart' }, { status: 400 })
    }
    const independent = sourceOnly ? null : fetchIndependentChartRows(marketName, { signal: request.signal })
      .catch(() => null)
    const response = await fetchChart(parsedUrl, marketName, request.signal, {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.5',
      Connection: 'keep-alive',
    })

    if (!response.ok) {
      return Response.json(
        { error: `Target site returned ${response.status}` },
        { status: 502 }
      )
    }

    const html = await response.text()
    if (!independent) {
      // Never serve upstream markup as an executable same-origin document.
      return new Response(html, {
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Content-Security-Policy': "default-src 'none'; sandbox",
          'X-Content-Type-Options': 'nosniff',
          'X-Scraped-At': new Date().toISOString(),
          'Cache-Control': 'no-store',
          'Vercel-CDN-Cache-Control': searchParams.has('fresh') ? 'no-store' : 'public, max-age=30',
        },
      })
    }
    const { panels, audit } = await assembleChart(html, marketName, parsedUrl.pathname, independent, request.signal)
    return Response.json(
      {
        market: marketName,
        panels,
        count: panels.length,
        scrapedAt: new Date().toISOString(),
        historySources: {
          primary: new URL(response.url).hostname,
          ...audit,
        },
      },
      {
        headers: {
          'Cache-Control': 'no-store, max-age=0',
        },
      }
    )
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error'
    return Response.json({ error: `Fetch failed: ${message}` }, { status: 502 })
  }
}
