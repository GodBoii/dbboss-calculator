import { NextRequest, NextResponse } from "next/server";

import { deliverResultEvent, retryPendingResultEvents } from "@/lib/live-results/push-delivery";
import { parseHomepageResults, sourceHash } from "@/lib/live-results/source-parser";
import { getSupabaseAdmin } from "@/lib/live-results/supabase-server";
import { activePhase, resultDateForMarket } from "@/lib/live-results/time";
import type { Market, MarketResult, ParsedSourceResult, ResultPhase } from "@/lib/live-results/types";
import { boardConfirmsLiveResult, readResultBoard } from "@/lib/result-availability";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

const SOURCE_URL = "https://dpbossss.boston/";
const DATED_BOARD_MARKETS = new Set(["supreme-day", "supreme-night"]);

function authorized(request: NextRequest) {
  const secret = process.env.RESULT_MONITOR_SECRET;
  return Boolean(secret && request.headers.get("authorization") === `Bearer ${secret}`);
}

type Candidate = {
  market_id: string;
  phase: ResultPhase;
  result_date: string;
  source_hash: string;
  consecutive_observations: number;
  first_seen_at: string;
};

type SavedResult = Pick<MarketResult, "id" | "market_id" | "result_date" | "status"> & {
  source_hash: string;
  result_events: { phase: string; source_hash: string }[];
};

async function confirmCandidate(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  previousCandidate: Candidate | undefined,
  existing: SavedResult | undefined,
  market: Market,
  phase: ResultPhase,
  parsed: ParsedSourceResult,
  resultDate: string,
) {
  const hash = sourceHash(market.id, resultDate, parsed.rawValue);
  const unchanged = previousCandidate?.source_hash === hash;
  // Pending pushes have their own retry queue. A missing event must still
  // be repaired, and a different candidate must reset the observation streak.
  if (unchanged && previousCandidate.consecutive_observations >= 2 && existing?.source_hash === hash
    && existing.result_events.some(event => event.phase === phase && event.source_hash === hash)) return false;

  const now = new Date().toISOString();
  const count = unchanged ? Math.min(previousCandidate.consecutive_observations + 1, 10) : 1;
  const firstSeen = unchanged ? previousCandidate.first_seen_at : now;
  const candidate = await supabase.from("monitor_candidates").upsert({
    market_id: market.id,
    result_date: resultDate,
    phase,
    raw_source_value: parsed.rawValue,
    source_hash: hash,
    consecutive_observations: count,
    first_seen_at: firstSeen,
    last_seen_at: now,
  }, { onConflict: "market_id,result_date,phase" });
  if (candidate.error) throw candidate.error;
  if (count < 2) return false;

  if(phase === "open" && existing && existing.status !== "open") return false;
  let result: Pick<MarketResult, "id">;
  if(existing && existing.source_hash === hash) result = existing;
  else {
    const corrected = Boolean(existing && existing.status !== "open");
    const values = {status:phase === "open" ? "open" : corrected ? "corrected" : "closed",
      open_panel:parsed.openPanel,open_digit:parsed.openDigit,jodi:parsed.jodi,close_panel:parsed.closePanel,close_digit:parsed.closeDigit,
      raw_source_value:parsed.rawValue,source_hash:hash,confirmed_at:now,corrected_at:corrected ? now : null};
    const write = existing
      ? supabase.from("market_results").update(values).eq("id",existing.id).eq("source_hash",existing.source_hash)
      : supabase.from("market_results").upsert({...values,market_id:market.id,result_date:resultDate,source_url:SOURCE_URL,first_detected_at:firstSeen},
          {onConflict:"market_id,result_date",ignoreDuplicates:true});
    const saved = await write.select("id").maybeSingle();
    if(saved.error) throw saved.error;
    if(!saved.data) return false;
    result = saved.data;
  }
  // Re-create an event after a crash between saving the result and its event.
  const event = await supabase.from("result_events").upsert({result_id:result.id,phase,source_hash:hash,payload:parsed,detected_at:firstSeen,confirmed_at:now},
    {onConflict:"result_id,phase,source_hash",ignoreDuplicates:true}).select("id").maybeSingle();
  if(event.error) throw event.error;
  const found = event.data ? event : await supabase.from("result_events").select("id")
    .eq("result_id",result.id).eq("phase",phase).eq("source_hash",hash).maybeSingle();
  if(found.error) throw found.error;
  if(found.data) await deliverResultEvent(found.data.id,market,phase,parsed);
  return Boolean(event.data);
}

async function runMonitor(request: NextRequest) {
  if (!authorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = getSupabaseAdmin();
  let runId: number | null = null;
  try {
    const marketsQuery = await supabase.from("markets").select("*").eq("is_active", true).order("sort_order");
    if (marketsQuery.error) throw marketsQuery.error;
    const markets = (marketsQuery.data ?? []) as Market[];

    const asOf = new Date();
    const active = markets
      .map((market) => ({ market, phase: activePhase(market, asOf) }))
      .filter((item): item is { market: Market; phase: ResultPhase } => item.phase !== null);

    const run = await supabase.from("monitor_runs").insert({
      status: "running",
      active_markets: active.map(({ market, phase }) => `${market.id}:${phase}`),
    }).select("id").single();
    if (run.error) throw run.error;
    runId = run.data.id;

    if (!active.length) {
      await retryPendingResultEvents(markets);
      await supabase.from("monitor_runs").update({ status: "success", completed_at: new Date().toISOString() }).eq("id", runId);
      return NextResponse.json({ ok: true, activeMarkets: 0, confirmedEvents: 0 });
    }

    const dates = [...new Set(active.map(({ market, phase }) => resultDateForMarket(market, phase, asOf)))];
    const [candidates, results, response] = await Promise.all([
      supabase.from("monitor_candidates")
        .select("market_id,result_date,phase,source_hash,consecutive_observations,first_seen_at")
        .in("result_date", dates).returns<Candidate[]>(),
      supabase.from("market_results")
        .select("id,market_id,result_date,status,source_hash,result_events(phase,source_hash)")
        .in("result_date", dates).returns<SavedResult[]>(),
      fetch(SOURCE_URL, {
        cache: "no-store",
        headers: {
          Accept: "text/html,application/xhtml+xml",
          "User-Agent": "LakshmiBossResultMonitor/1.0 (+result verification)",
        },
        signal: AbortSignal.timeout(15_000),
      }),
      retryPendingResultEvents(markets),
    ]);
    if (candidates.error) throw candidates.error;
    if (results.error) throw results.error;
    if (!response.ok) throw new Error(`Result source returned HTTP ${response.status}`);
    const html = await response.text();
    if (html.length > 3_000_000) throw new Error("Result source response exceeded the safe size limit");
    const parsed = parseHomepageResults(html);
    // The homepage can still show a prior draw without its date.
    const board = active.some(({ market, phase }) =>
      DATED_BOARD_MARKETS.has(market.id) && parsed.get(market.homepage_name)?.phase === phase
    ) ? await readResultBoard(new Date(), request.signal) : null;
    const confirmations = await Promise.all(
      active.map(async ({ market, phase }) => {
        const result = parsed.get(market.homepage_name);
        if (!result || result.phase !== phase) return false;
        const resultDate = resultDateForMarket(market, phase, asOf);
        if (DATED_BOARD_MARKETS.has(market.id) &&
          (!board || !boardConfirmsLiveResult(board, market.display_name, resultDate, result))) return false;
        const candidate = candidates.data.find(row => row.market_id === market.id && row.result_date === resultDate && row.phase === phase);
        const existing = results.data.find(row => row.market_id === market.id && row.result_date === resultDate);
        return confirmCandidate(supabase, candidate, existing, market, phase, result, resultDate);
      }),
    );
    const confirmedEvents = confirmations.filter(Boolean).length;

    await supabase.from("monitor_runs").update({
      status: "success",
      completed_at: new Date().toISOString(),
      source_http_status: response.status,
      source_cache_status: response.headers.get("cf-cache-status"),
      source_age_seconds: Number(response.headers.get("age")) || null,
      parsed_market_count: parsed.size,
      confirmed_event_count: confirmedEvents,
    }).eq("id", runId);
    return NextResponse.json({ ok: true, activeMarkets: active.length, parsedMarkets: parsed.size, confirmedEvents });
  } catch (error) {
    console.error("[result-monitor] Monitor run failed", error);
    if (runId !== null) {
      await supabase.from("monitor_runs").update({
        status: "internal_error",
        completed_at: new Date().toISOString(),
        error_message: error instanceof Error ? error.message.slice(0, 1000) : "Unknown monitor error",
      }).eq("id", runId);
    }
    return NextResponse.json({ error: "Monitor run failed." }, { status: 500 });
  }
}

export const GET = runMonitor;
export const POST = runMonitor;
