"use client";

import { Fragment, useEffect, useState } from "react";
import type { AltLine, CheckReading, CheckWorth, PropsData, PropPick, DayResult, Learning, NightRecord, SeasonRecord, SeasonClv, Scorecard, ScorecardSignal, ScorecardSides } from "@/lib/types";

const DASHBOARD_URL =
  "https://public.tableau.com/app/profile/sidharth.subramanian7031/viz/NBAPlayerPropModel/Dashboard1";
const GITHUB_URL = "https://github.com/SidSub1041/NBA-Player-Prop-Model";
const DEFAULT_HITRATE_THRESHOLD = 0.56;

/* ── Season + date helpers ────────────────────────────────────────── */

/** 2026-10-20 -> "2026-27". Seasons start in October (same rule as src/config.py). */
function seasonForDate(iso: string): string {
  const [y, m] = iso.split("-").map(Number);
  const start = m >= 10 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

function previousSeason(season: string): string {
  const start = parseInt(season.slice(0, 4), 10) - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

function localISODate(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function fmtDate(iso: string): string {
  return new Date(iso + "T00:00:00")
    .toLocaleDateString("en-US", { month: "short", day: "numeric" })
    .toUpperCase();
}

function fmtDayDate(iso: string): string {
  return new Date(iso + "T00:00:00")
    .toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })
    .toUpperCase()
    .replace(",", " ·");
}

function fmtLongDate(iso: string): string {
  return new Date(iso + "T00:00:00")
    .toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" })
    .toUpperCase();
}

/** Run timestamp in the viewer's own timezone; null if the payload's ISO string is unusable. */
function fmtRunTime(iso: string | undefined): string | null {
  if (!iso) return null;
  // Payloads from before the timezone fix carried a naive timestamp that was
  // actually UTC (the CI runner's clock); pin it so it isn't read as local time.
  const hasOffset = /(Z|[+-]\d{2}:?\d{2})$/.test(iso);
  const d = new Date(hasOffset ? iso : iso + "Z");
  if (Number.isNaN(d.getTime())) return null;
  return d
    .toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZoneName: "short" })
    .toUpperCase();
}

/* ── Formatting helpers ───────────────────────────────────────────── */

const STAT_LABELS: Record<string, string> = {
  points: "PTS",
  rebounds: "REB",
  assists: "AST",
  "pts+ast": "PTS+AST",
  "pts+reb": "PTS+REB",
  "reb+ast": "REB+AST",
  pra: "PRA",
};

function statLabel(stat: string): string {
  return STAT_LABELS[stat] ?? stat.toUpperCase();
}

function fmtUnits(u: number): string {
  return `${u >= 0 ? "+" : ""}${u.toFixed(2)}u`;
}

function unitsColor(u: number): string {
  return u > 0 ? "var(--over)" : u < 0 ? "#f87171" : "var(--text)";
}

/** Colors the raw hit rate against the model's own A+ threshold (never the rounded display value). */
function hitrateColor(hitrate: number, threshold: number): string {
  return hitrate >= threshold ? "var(--over)" : hitrate >= 0.5 ? "var(--under)" : "#f87171";
}

/** An edge in probability points (+6.1), from a probability difference. */
function fmtEdgePts(edge: number): string {
  const pts = edge * 100;
  return `${pts >= 0 ? "+" : ""}${pts.toFixed(1)}`;
}

/** Green from 3 points (an A), amber from 1.5 (a B+), muted below — the same bars the grade uses. */
function edgeColor(edge: number): string {
  const pts = edge * 100;
  return pts >= 3 ? "var(--over)" : pts >= 1.5 ? "var(--under)" : "var(--text-muted)";
}

function fmtPct(p: number | null | undefined): string {
  return p == null ? "—" : `${Math.round(p * 100)}%`;
}

/** The edge of a pick: the blended probability (model and market) minus the price's break-even, from the stored value or its parts. */
function pickEdge(pick: PropPick): number | null {
  if (pick.edge_value != null) return pick.edge_value;
  if (pick.p_hat != null && pick.breakeven_price != null) return pick.p_hat - pick.breakeven_price;
  if (pick.p_model != null && pick.p_market != null) return pick.p_model - pick.p_market;
  return null;
}

interface ResultsSummary {
  totalPicks: number;
  hits: number;
  misses: number;
  voided: number;
  gradedDays: number;
  rate: number;
  allUnits: number;
  lastGraded: DayResult | null;
}

function aggregateResults(results: DayResult[]): ResultsSummary {
  const decided = results.filter((r) => r.total_picks > 0);
  const totalPicks = decided.reduce((s, r) => s + r.total_picks, 0);
  const hits = decided.reduce((s, r) => s + r.hits, 0);
  const misses = decided.reduce((s, r) => s + r.misses, 0);
  const voided = results.reduce((s, r) => s + (r.voided ?? 0), 0);
  return {
    totalPicks,
    hits,
    misses,
    voided,
    gradedDays: results.filter((r) => r.total_picks > 0 || (r.voided ?? 0) > 0).length,
    rate: totalPicks > 0 ? Math.round((hits / totalPicks) * 100) : 0,
    allUnits: results.reduce((s, r) => s + (r.units ?? 0), 0),
    lastGraded: decided.length > 0 ? decided[decided.length - 1] : null,
  };
}

/* ── Shared bits ──────────────────────────────────────────────────── */

function BallLogo({ size, ink }: { size: number; ink: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" fill="none" aria-hidden="true">
      <circle cx="50" cy="50" r="45" fill="var(--accent)" />
      <path
        d="M5 50 H95 M50 5 V95 M18 15 C40 40 40 60 18 85 M82 15 C60 40 60 60 82 85"
        stroke={ink}
        strokeWidth="4"
        fill="none"
      />
    </svg>
  );
}

function PlayerSilhouette({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="#8a7458" aria-hidden="true">
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7" />
    </svg>
  );
}

function ArrowIcon({ size }: { size: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="var(--accent)"
      strokeWidth="3"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M5 12h14M13 6l6 6-6 6" />
    </svg>
  );
}

function GradeBadge({ grade, small }: { grade: string; small?: boolean }) {
  const cls: Record<string, string> = {
    "A+": "grade-a-plus",
    A: "grade-a",
    "A-": "grade-a-minus",
    "B+": "grade-b-plus",
    B: "grade-b",
    C: "grade-c",
    D: "grade-d",
    F: "grade-d",
  };
  return (
    <span
      className={`inline-block font-bold ${small ? "px-2 py-0.5 text-xs" : "px-3 py-1.5 text-sm"} ${cls[grade] ?? "grade-d"}`}
    >
      {grade.replace("-", "−")}
    </span>
  );
}

function EdgeTag({ edge }: { edge: string }) {
  const known = edge === "over" || edge === "under";
  const over = edge === "over";
  return (
    <span
      className="font-display inline-flex items-center gap-1.5 px-4 py-2 text-xl tracking-widest"
      style={{
        background: known ? (over ? "var(--over)" : "var(--under)") : "var(--card-hover)",
        color: known ? (over ? "var(--over-ink)" : "var(--under-ink)") : "var(--text)",
      }}
    >
      {known && (
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="3.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          {over ? <path d="M12 20V5M6 11l6-6 6 6" /> : <path d="M12 4v15M6 13l6 6 6-6" />}
        </svg>
      )}
      {known ? (over ? "OVER" : "UNDER") : edge.toUpperCase()}
    </span>
  );
}

function SectionHead({ title, tag }: { title: string; tag: string }) {
  return (
    <div className="flex items-baseline gap-5">
      <h2 className="font-display text-5xl sm:text-6xl tracking-wide leading-none">{title}</h2>
      <div className="court-rule hidden sm:block h-1 flex-grow" />
      <div className="hidden sm:block text-[13px] font-bold tracking-widest text-[var(--text-muted)]">
        {tag}
      </div>
    </div>
  );
}

function EmptyState({ title, body }: { title: string; body: string }) {
  return (
    <div className="bg-[var(--card)] border border-[var(--border)] p-12 text-center flex flex-col gap-2">
      <div className="font-display text-4xl tracking-wide">{title}</div>
      <div className="text-sm text-[var(--text-muted)]">{body}</div>
    </div>
  );
}

/* ── The line a pick is measured against: sportsbooks first, DFS apps as backup ── */

/** A pick published on a shopped number (boards before round 20): its regular line is the consensus it was shopped from. */
function shoppedOld(pick: PropPick): boolean {
  return !!pick.line_shopped && pick.vegas_line != null && pick.vegas_line !== pick.line;
}

/** The regular ("pick'em") line a pick is shown and graded on — never an alternate number. */
function pickLine(pick: PropPick): number | null {
  if (shoppedOld(pick)) return pick.vegas_line ?? null;
  return pick.line !== undefined ? pick.line ?? null : pick.ud_line;
}

function pickPrice(pick: PropPick, edge: string): string | null {
  if (shoppedOld(pick)) return (edge === "under" ? pick.vegas_under_odds : pick.vegas_over_odds) ?? null;
  if (pick.line !== undefined) return (edge === "under" ? pick.under_odds : pick.over_odds) ?? null;
  return (edge === "under" ? pick.ud_under_odds : pick.ud_over_odds) ?? null;
}

/** The other number beside a pick: round 20's alt_line, or the shopped number an older board published. */
function pickAlt(pick: PropPick, edge: string): AltLine | null {
  if (pick.alt_line && pick.alt_line.line != null) return pick.alt_line;
  if (!shoppedOld(pick)) return null;
  return {
    book: (edge === "under" ? pick.under_book : pick.over_book) ?? null,
    line: pick.line ?? null,
    price: (edge === "under" ? pick.under_odds : pick.over_odds) ?? null,
    kind: "shopped",
    p_model: pick.p_model ?? null,
    p_market: pick.p_market ?? null,
    p_hat: pick.p_hat ?? null,
    breakeven: pick.breakeven_price ?? null,
    edge: pick.edge_value ?? null,
  };
}

function LineOdds({ pick, edge }: { pick: PropPick; edge: string }) {
  const price = pickPrice(pick, edge);
  const fromBooks = pick.line_source === "vegas";
  const fromDfs = pick.line_source === "dfs";
  const book = shoppedOld(pick)
    ? pick.vegas_book ?? null
    : pick.line_book ?? (pick.line_source === "underdog" || pick.line === undefined ? "Underdog" : null);
  const udPrice = edge === "under" ? pick.ud_under_odds : pick.ud_over_odds;
  return (
    <div className="ml-auto flex flex-col items-end gap-1">
      <div className="text-right">
        <div className="text-[13px] font-bold text-[var(--text)]">{price ?? "—"}</div>
        <div className="text-[11px] text-[var(--text-faint)] whitespace-nowrap">
          {pickLine(pick) === null
            ? "no line"
            : fromBooks
              ? `best · ${book ?? "books"}`
              : fromDfs
                ? `${book ?? "DFS"} · dfs backup`
                : "underdog backup"}
        </div>
        {pick.is_valid && pick.published_at && fmtRunTime(pick.published_at) && (
          <div className="text-[11px] text-[var(--text-faint)] whitespace-nowrap" title="the line and price are as they were when the pick went up; a published pick stays on the board">
            posted {fmtRunTime(pick.published_at)}
          </div>
        )}
      </div>
      {fromBooks && pick.ud_line != null && (
        <div className="text-right">
          <div className="text-[13px] font-bold text-[var(--text-muted)]">
            {pick.ud_line === pick.line ? "" : `${edge === "under" ? "U" : "O"} ${pick.ud_line} `}
            {udPrice ?? "—"}
          </div>
          <div className="text-[11px] text-[var(--text-faint)]">underdog</div>
        </div>
      )}
    </div>
  );
}

/* ── On hold: no line right now ────────────────────────────────────── */

function OnHoldPanel({ picks }: { picks: PropPick[] }) {
  if (picks.length === 0) return null;
  return (
    <div className="bg-[var(--card)] border border-[var(--border)] p-5 flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <div className="font-display text-2xl tracking-wide whitespace-nowrap">ON HOLD</div>
        <div className="text-[12px] font-semibold tracking-wider text-[var(--text-muted)]">
          NO LINE RIGHT NOW · RE-CHECKED THROUGH THE AFTERNOON
        </div>
      </div>
      <div className="flex flex-col divide-y divide-[var(--border-soft)]">
        {picks.map((p) => (
          <div
            key={`hold-${p.player_name}-${p.stat}-${p.edge.toLowerCase()}`}
            className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2 text-sm"
          >
            <span className="font-semibold">{p.player_name}</span>
            <span className="text-[var(--text-muted)]">
              {p.team} vs {p.opponent}
            </span>
            <span className="font-display tracking-wide">
              {statLabel(p.stat)} {p.edge.toUpperCase()}
            </span>

            <span className="sm:ml-auto text-[12px] text-[var(--text-faint)]">{p.hold_reason ?? "Awaiting line"}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ── Cut by the model: passed the matchup, failed the price ────────── */

function DemotedPanel({ picks }: { picks: PropPick[] }) {
  if (picks.length === 0) return null;
  return (
    <div className="bg-[var(--card)] border border-[var(--border)] p-5 flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <div className="font-display text-2xl tracking-wide whitespace-nowrap">CUT BY THE MODEL</div>
        <div className="text-[12px] font-semibold tracking-wider text-[var(--text-muted)]">
          PASSED THE MATCHUP · −EV AT THE PRICE
        </div>
      </div>
      <div className="flex flex-col divide-y divide-[var(--border-soft)]">
        {picks.map((p) => (
          <div
            key={`cut-${p.player_name}-${p.stat}-${p.edge.toLowerCase()}`}
            className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2 text-sm"
          >
            <span className="font-semibold">{p.player_name}</span>
            <span className="text-[var(--text-muted)]">
              {p.team} vs {p.opponent}
            </span>
            <span className="font-display tracking-wide">
              {statLabel(p.stat)} {pickLine(p) ?? "—"} {p.edge.toUpperCase()}
            </span>
            <span className="sm:ml-auto text-[12px] text-[var(--text-faint)]">{p.learn_note ?? ""}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ── Pick card ────────────────────────────────────────────────────── */

function ModelRow({ pick, mode }: { pick: PropPick; mode?: string }) {
  if (pick.p_hit == null) return null;
  const ev = pick.ev ?? null;
  return (
    <div className="flex items-center gap-3 -mt-2">
      <div className="text-[11px] font-bold tracking-widest text-[var(--text-muted)] w-20 shrink-0">MODEL</div>
      <div className="text-sm font-bold text-[var(--text)]">{Math.round(pick.p_hit * 100)}% to hit</div>
      {ev !== null && (
        <div className="text-xs font-bold" style={{ color: ev >= 0 ? "var(--over)" : "#f87171" }}>
          · EV {ev >= 0 ? "+" : ""}
          {Math.round(ev * 100)}%
        </div>
      )}
      {mode !== "active" && <div className="text-[11px] text-[var(--text-faint)]">· learning (shadow)</div>}
    </div>
  );
}

/** What a failed guard says on the card: the number that failed it. */
function guardLabel(guard: string, pick: PropPick, edge: string): string {
  switch (guard) {
    case "price":
      return `price ${pickPrice(pick, edge) ?? "—"}`;
    case "books":
      return `${pick.line_books ?? 0} book${(pick.line_books ?? 0) === 1 ? "" : "s"}`;
    case "line_size":
      return `line ${pickLine(pick) ?? "—"}`;
    case "minutes":
      return pick.proj_minutes != null ? `${Math.round(pick.proj_minutes)} min` : "minutes";
    case "passing":
      return "no passing data";
    case "blowout":
      return pick.spread != null ? `blowout risk · spread ${Math.abs(pick.spread)}` : "blowout risk";
    default:
      return guard;
  }
}

/** American odds -> implied probability (vig in); null when unpriced. */
function impliedOf(price: string | null | undefined): number | null {
  if (price == null) return null;
  const o = Number(String(price).replace("+", ""));
  if (!Number.isFinite(o) || Math.abs(o) < 100) return null;
  return o > 0 ? 100 / (o + 100) : -o / (-o + 100);
}

/** The de-vigged market probability of the pick's side at its regular line, from the consensus prices an older shopped board kept. */
function marketAtRegular(pick: PropPick, edge: string): number | null {
  const po = impliedOf(pick.vegas_over_odds);
  const pu = impliedOf(pick.vegas_under_odds);
  if (po == null && pu == null) return null;
  const a = po ?? pu!;
  const b = pu ?? po!;
  return (edge === "under" ? b : a) / (a + b);
}

/** The alternate number beside the pick: the number and price only — no model verdict, never the line the pick is published or graded on. */
function AltRow({ pick }: { pick: PropPick }) {
  const edge = pick.edge.toLowerCase();
  const alt = pickAlt(pick, edge);
  if (!alt || alt.line == null) return null;
  const where = alt.kind === "alternate" ? "alternate" : alt.kind === "lagging" ? "off the consensus" : "shopped";
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <div className="text-[11px] font-bold tracking-widest text-[var(--text-muted)] w-20 shrink-0">ALT LINE</div>
      <div className="text-sm font-semibold text-[var(--text)] whitespace-nowrap" title="the same side at another number one book hangs">
        {edge === "under" ? "U" : "O"} {alt.line} {alt.price ?? "—"}
      </div>
      <div className="text-sm text-[var(--text-muted)] whitespace-nowrap">
        · {alt.book ?? "one book"} {where}
      </div>
      <span
        className="text-[11px] font-semibold tracking-wider px-1.5 py-0.5 border border-[var(--border-strong)] text-[var(--text-muted)] whitespace-nowrap"
        title="the pick, its grade and its result are on the regular line above"
      >
        for reference · graded on {pickLine(pick) ?? "the regular line"}
      </span>
    </div>
  );
}

/** Shown while the model's probabilities do not predict results — the season record, in its own words. */
function CalibrationWarning({ rec, market }: { rec: SeasonRecord | null; market?: boolean }) {
  if (!rec || rec.rate == null || rec.hits + rec.misses < 50) return null;
  const units = `${rec.units >= 0 ? "+" : ""}${rec.units.toFixed(1)}u`;
  if (market) {
    return (
      <div className="mt-3 max-w-2xl border-2 border-[var(--under)] bg-[var(--bg)] text-[var(--text)] px-4 py-3" role="note">
        <div className="text-[11px] font-bold tracking-widest text-[var(--under)]">REBUILT MODEL · NOT YET PROVEN</div>
        <div className="text-sm leading-snug mt-1">
          This season&apos;s picks are {rec.record} ({Math.round(rec.rate * 100)}%, {units}), nearly all from the old projection model, which did
          not predict results. Picks now start from the sportsbooks&apos; own fair price and need the checklist behind them; no check has yet
          proved it beats that price (see the scorecard below). Treat the board as a shortlist and cross-check every pick.
        </div>
      </div>
    );
  }
  return (
    <div className="mt-3 max-w-2xl border-2 border-[var(--under)] bg-[var(--bg)] text-[var(--text)] px-4 py-3" role="note">
      <div className="text-[11px] font-bold tracking-widest text-[var(--under)]">CALIBRATION WARNING</div>
      <div className="text-sm leading-snug mt-1">
        This season&apos;s picks are {rec.record} ({Math.round(rec.rate * 100)}%, {units}). The model&apos;s probabilities have not predicted
        results, and a market-anchored rebuild is under way: the scorecard below tests every check against the sportsbooks&apos; price each
        night. Treat the board as a watchlist, not a bet sheet, and cross-check every pick.
      </div>
    </div>
  );
}

/** A factor vs the league as a signed percentage: 1.034 -> "+3%". */
function fmtFactor(f: number): string {
  const pct = Math.round((f - 1) * 100);
  return `${pct > 0 ? "+" : pct < 0 ? "−" : "±"}${Math.abs(pct)}%`;
}

/** Assists from passing: passes made -> potential assists -> conversion, and the opponent's shooting and ball movement. */
function PassingRow({ pick }: { pick: PropPick }) {
  const pa = pick.passing;
  if (!pa || pick.stat !== "assists" || pa.passes == null || pa.pot_ast == null || pa.conv == null) return null;
  const chip = "text-[11px] font-semibold tracking-wider px-1.5 py-0.5 border border-[var(--border-strong)] text-[var(--text-muted)] whitespace-nowrap";
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <div className="text-[11px] font-bold tracking-widest text-[var(--text-muted)] w-20 shrink-0">PASSING</div>
      <div className="text-sm font-semibold text-[var(--text)] whitespace-nowrap" title="passes made a game at tonight's projected minutes">
        {pa.passes.toFixed(0)} passes
      </div>
      <div className="text-sm font-semibold text-[var(--text)] whitespace-nowrap" title="potential assists: passes that lead to a shot within one dribble">
        · {pa.pot_ast.toFixed(1)} potential
      </div>
      <div
        className="text-sm font-semibold text-[var(--text-muted)] whitespace-nowrap"
        title="share of potential assists that become assists: mostly the teammates' shooting, so it is pulled toward the league rate (scaled by his team's shooting)"
      >
        · {fmtPct(pa.conv)} made{pa.conv_seen != null ? ` (${fmtPct(pa.conv_seen)} so far)` : ""}
      </div>
      {pick.proj_mu != null && (
        <div className="text-sm font-bold text-[var(--text)] whitespace-nowrap" title="the projection tonight, with the matchup">
          → {pick.proj_mu.toFixed(1)} AST
          {pick.proj_mu_box != null && <span className="font-semibold text-[var(--text-muted)]"> (box {pick.proj_mu_box.toFixed(1)})</span>}
        </div>
      )}
      {pa.opp_shooting != null && Math.abs(pa.opp_shooting - 1) >= 0.005 && (
        <span className={chip} title={`${pick.opponent}'s FG% allowed on the shots his team's passes create, vs the league (shrunk)`}>
          {pick.opponent} shooting {fmtFactor(pa.opp_shooting)}
        </span>
      )}
      {pa.opp_share != null && Math.abs(pa.opp_share - 1) >= 0.005 && (
        <span className={chip} title={`share of the makes ${pick.opponent} allows that are assisted, vs the league (shrunk)`}>
          ball movement {fmtFactor(pa.opp_share)}
        </span>
      )}
    </div>
  );
}

/** The edge model's row: model vs market at the pick's line, the line's move since it opened, failed guards. */
/** Round 30: the four bands a check's score out of 30 falls in, toward the pick's side. */
const CHECK_BANDS = [
  { min: 23, range: "23–30", name: "FOR", says: "behind the pick", mark: "▲", color: "var(--over)" },
  { min: 15, range: "15–22", name: "HIGH NEUTRAL", says: "neutral, tilted toward the pick", mark: "◆", color: "#facc15" },
  { min: 8, range: "8–14", name: "LOW NEUTRAL", says: "neutral, tilted against the pick", mark: "◆", color: "#fb923c" },
  { min: 1, range: "1–7", name: "AGAINST", says: "against the pick", mark: "▼", color: "#f87171" },
];

/** A check's score for the pick's side, or null when the board carries none (boards from before round 30). */
function checkScore(check: CheckReading, side: string): number | null {
  if (check.value == null || !check.score) return null;
  return side === "under" ? check.score.under : check.score.over;
}

/** How a number of checks reads once checks carry weights: 3 stays 3, 2.38 becomes 2.4. */
function fmtSupport(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

/**
 * One check as a chip, coloured by its score out of 30 toward the pick's side: green ▲ 23+ (it counts for the pick),
 * yellow ◆ 15–22 (neutral, tilted toward it), orange ◆ 8–14 (neutral, tilted against it), red ▼ 7 or less (it counts
 * against). A check with no data is shown too, dashed and grey. A board from before round 30 has no scores: its chips
 * keep the arrow of their lean and show no number.
 */
function CheckChip({ check, side }: { check: CheckReading; side: string }) {
  if (check.value == null) {
    return (
      <span
        className="inline-flex items-center gap-1 text-[11px] font-semibold tracking-wider px-1.5 py-0.5 border border-dashed border-[var(--border)] text-[var(--text-faint)] whitespace-nowrap"
        title={`${check.label}: no data${check.missing ? ` — ${check.missing}` : ""}`}
      >
        {check.label} <span className="font-normal">· no data</span>
        {check.missing && <span className="sr-only"> — {check.missing}</span>}
      </span>
    );
  }
  const score = checkScore(check, side);
  const flat = check.value === 0;                                   // a reading of exactly zero tilts neither way
  const band =
    score != null
      ? flat
        ? null
        : CHECK_BANDS.find((b) => score >= b.min) ?? CHECK_BANDS[3]
      : check.lean == null
        ? null
        : check.lean === side
          ? CHECK_BANDS[0]
          : CHECK_BANDS[3];
  const says = band ? band.says : "neutral";
  const color = !check.counts ? "var(--text-faint)" : band ? band.color : "var(--text-muted)";
  const weight = check.weight ?? null;
  const why = !check.counts
    ? weight === 0
      ? " (not counted: for this stat the check has pointed the wrong way)"
      : " (not counted: the scorecard says this check has pointed the wrong way)"
    : weight != null && weight !== 1
      ? ` (a lean counts ${weight.toFixed(2)} for this stat)`
      : "";
  return (
    <span
      className="inline-flex items-center gap-1 text-[11px] font-semibold tracking-wider px-1.5 py-0.5 border whitespace-nowrap"
      style={{ color, borderColor: check.counts && band ? band.color : "var(--border)", textDecoration: check.counts ? "none" : "line-through" }}
      title={`${check.label}: ${says}${score != null ? ` (${score} of 30)` : ""}${check.detail ? ` — ${check.detail}` : ""}${why}`}
    >
      <span aria-hidden="true">{band ? band.mark : "–"}</span>
      {check.label}
      {score != null && <span className="font-bold tabular-nums">{score}</span>}
      <span className="sr-only"> {says}{why}</span>
    </span>
  );
}

/** The key to the chips, once above the board — built from the same bands the chips use. */
function CheckLegend() {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-semibold tracking-wider text-[var(--text-faint)]">
      <span>EACH CHECK IS SCORED OUT OF 30 TOWARD THE PICK:</span>
      {CHECK_BANDS.map((b) => (
        <span key={b.name} className="whitespace-nowrap" style={{ color: b.color }}>
          {b.mark} {b.range} {b.name}
        </span>
      ))}
      <span>ONLY FOR AND AGAINST COUNT</span>
      <span>STRUCK THROUGH = NOT COUNTED FOR THIS STAT</span>
    </div>
  );
}

/** Round 23: the market-anchored pick — the books' fair price against the best price, and the checklist behind the side. */
function MarketRows({ pick }: { pick: PropPick }) {
  const edge = pick.edge.toLowerCase();
  const e = pick.edge_value ?? null;
  const line = pickLine(pick);
  const sup = pick.support;
  const checks = pick.checks ?? [];
  const moved = pick.open_line != null && line != null && pick.open_line !== line;
  const move = pick.line_move ?? 0;
  const moveColor = move > 0 ? "var(--over)" : move < 0 ? "#f87171" : "var(--text-muted)";
  const guards = pick.guards ?? [];
  const supportOk = sup != null && sup.net >= sup.need;
  // every check that applies to the stat is shown: the ones with a reading first, then the ones without data
  const readings = [...checks.filter((c) => c.value != null), ...checks.filter((c) => c.value == null)];
  return (
    <div className="flex flex-col gap-2 -mt-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <div className="text-[11px] font-bold tracking-widest text-[var(--text-muted)] w-20 shrink-0">PRICE</div>
        <div
          className="text-sm font-bold text-[var(--text)] whitespace-nowrap"
          title={`the sportsbooks' own probability with the vig taken out: the median of ${pick.fair_books ?? 0} books`}
        >
          FAIR {fmtPct(pick.p_fair)}
        </div>
        {pick.breakeven_price != null && (
          <div className="text-sm font-semibold text-[var(--text-muted)] whitespace-nowrap" title="the break-even probability of the best price on offer">
            · NEEDS {fmtPct(pick.breakeven_price)}
          </div>
        )}
        {e != null && (
          <div
            className="text-sm font-bold whitespace-nowrap"
            style={{ color: e >= 0 ? "var(--over)" : "#f87171" }}
            title="the fair probability minus the price's break-even, in points: positive means the best price beats the market's own fair price"
          >
            · EDGE {fmtEdgePts(e)}
          </div>
        )}
        {moved && pick.open_line != null && line != null && (
          <span
            className="inline-flex items-center gap-1 text-[11px] font-semibold tracking-wider px-1.5 py-0.5 border border-[var(--border-strong)] text-[var(--text-muted)] whitespace-nowrap"
            title={move > 0 ? "the market moved toward the pick since it opened" : move < 0 ? "the market moved against the pick since it opened" : "line moved"}
          >
            opened {pick.open_line} → {line}
            <span style={{ color: moveColor }} aria-label={move > 0 ? "toward the pick" : move < 0 ? "against the pick" : "moved"}>
              {line > pick.open_line ? "↑" : "↓"}
            </span>
          </span>
        )}
      </div>
      {sup != null && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <div className="text-[11px] font-bold tracking-widest text-[var(--text-muted)] w-20 shrink-0">CHECKS</div>
          <div className="text-sm font-bold whitespace-nowrap" style={{ color: supportOk ? "var(--over)" : "var(--text-muted)" }}>
            {fmtSupport(sup.for)} FOR · {fmtSupport(sup.against)} AGAINST
          </div>
          <div className="text-xs text-[var(--text-faint)] whitespace-nowrap">
            {edge === "over" ? "an over" : "an under"} needs {sup.need} more for than against
          </div>
          <div className="basis-full h-0" />
          <div className="flex flex-wrap items-center gap-1.5 sm:pl-[92px]">
            {readings.length > 0 ? (
              readings.map((c) => <CheckChip key={c.key} check={c} side={edge} />)
            ) : (
              <span className="text-xs text-[var(--text-faint)]">no checks on file for this prop</span>
            )}
          </div>
          {checks.some((c) => c.value == null && c.missing) && (
            <>
              <div className="basis-full h-0" />
              <div className="text-xs text-[var(--text-faint)] sm:pl-[92px]">
                {checks
                  .filter((c) => c.value == null && c.missing)
                  .map((c) => `${c.label}: ${c.missing}`)
                  .join(" · ")}
              </div>
            </>
          )}
        </div>
      )}
      <PassingRow pick={pick} />
      <AltRow pick={pick} />
      {guards.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 sm:pl-[92px]">
          {guards.map((g) => (
            <span
              key={g}
              className="text-[11px] font-semibold tracking-wider px-1.5 py-0.5 bg-[var(--card-hover)] border border-[var(--border)] text-[var(--text-muted)] whitespace-nowrap"
              title={g === "blowout" ? "no overs in a game with a spread this large: starters sit the fourth quarter of a blowout" : `guard: ${g}`}
            >
              {guardLabel(g, pick, edge)}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function EdgeRow({ pick }: { pick: PropPick }) {
  if (pick.support != null) return <MarketRows pick={pick} />;
  if (pick.p_model == null) return null;
  const edge = pick.edge.toLowerCase();
  const e = pickEdge(pick);
  const line = pickLine(pick);
  const moved = pick.open_line != null && line != null && pick.open_line !== line;
  const move = pick.line_move ?? 0;
  const moveColor = move > 0 ? "var(--over)" : move < 0 ? "#f87171" : "var(--text-muted)";
  const guards = pick.guards ?? [];
  // an older board that published a shopped number stored its probabilities at THAT number: at the regular line only the market and the price are known
  const old = shoppedOld(pick);
  const market = old ? marketAtRegular(pick, edge) : pick.p_market;
  const needs = old ? impliedOf(pickPrice(pick, edge)) : pick.breakeven_price;
  return (
    <div className="flex flex-col gap-2 -mt-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <div className="text-[11px] font-bold tracking-widest text-[var(--text-muted)] w-20 shrink-0">EDGE</div>
        {!old && <div className="text-sm font-bold text-[var(--text)] whitespace-nowrap">MODEL {fmtPct(pick.p_model)}</div>}
        <div className="text-sm font-semibold text-[var(--text-muted)] whitespace-nowrap">{old ? "" : "· "}MARKET {fmtPct(market)}</div>
        {!old && pick.p_hat != null && (
          <div className="text-sm font-semibold text-[var(--text)] whitespace-nowrap" title="the probability the pick is judged on: model and market blended">
            · BLEND {fmtPct(pick.p_hat)}
          </div>
        )}
        {needs != null && (
          <div className="text-sm font-semibold text-[var(--text-muted)] whitespace-nowrap" title="the break-even probability of the price taken">
            · NEEDS {fmtPct(needs)}
          </div>
        )}
        {!old && e != null && (
          <div className="text-sm font-bold whitespace-nowrap" style={{ color: edgeColor(e) }} title="the blended probability (model and market) minus the price's break-even, in points">
            · EDGE {fmtEdgePts(e)}
          </div>
        )}
        {moved && pick.open_line != null && line != null && (
          <span
            className="inline-flex items-center gap-1 text-[11px] font-semibold tracking-wider px-1.5 py-0.5 border border-[var(--border-strong)] text-[var(--text-muted)] whitespace-nowrap"
            title={move > 0 ? "the market moved toward the pick since it opened" : move < 0 ? "the market moved against the pick since it opened" : "line moved"}
          >
            opened {pick.open_line} → {line}
            <span style={{ color: moveColor }} aria-label={move > 0 ? "toward the pick" : move < 0 ? "against the pick" : "moved"}>
              {line > pick.open_line ? "↑" : "↓"}
            </span>
          </span>
        )}
      </div>
      <PassingRow pick={pick} />
      <AltRow pick={pick} />
      {guards.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 sm:pl-[92px]">
          {guards.map((g) => (
            <span
              key={g}
              className="text-[11px] font-semibold tracking-wider px-1.5 py-0.5 bg-[var(--card-hover)] border border-[var(--border)] text-[var(--text-muted)] whitespace-nowrap"
              title={`guard: ${g}`}
            >
              {guardLabel(g, pick, edge)}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/** A compact list of plays that are on the board's margin (capped, paused), one line each with its reason. */
function CompactPanel({ title, tag, picks, prefix, note }: { title: string; tag: string; picks: PropPick[]; prefix: string; note: (p: PropPick) => string }) {
  if (picks.length === 0) return null;
  return (
    <div className="bg-[var(--card)] border border-[var(--border)] p-5 flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <div className="font-display text-2xl tracking-wide whitespace-nowrap">{title}</div>
        <div className="text-[12px] font-semibold tracking-wider text-[var(--text-muted)]">{tag}</div>
      </div>
      <div className="flex flex-col divide-y divide-[var(--border-soft)]">
        {picks.map((p) => {
          const e = pickEdge(p);
          return (
            <div
              key={`${prefix}-${p.player_name}-${p.stat}-${p.edge.toLowerCase()}`}
              className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2 text-sm"
            >
              <span className="font-semibold">{p.player_name}</span>
              <span className="text-[var(--text-muted)]">
                {p.team} vs {p.opponent}
              </span>
              <span className="font-display tracking-wide">
                {statLabel(p.stat)} {pickLine(p) ?? "—"} {p.edge.toUpperCase()}
              </span>
              {e != null && (
                <span className="text-xs font-bold" style={{ color: edgeColor(e) }}>
                  {fmtEdgePts(e)}
                </span>
              )}
              <GradeBadge grade={p.grade} small />
              <span className="sm:ml-auto text-[12px] text-[var(--text-faint)]">{note(p)}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function PickCard({ pick, hrThreshold, mode, rank }: { pick: PropPick; hrThreshold: number; mode?: string; rank?: number }) {
  const edge = pick.edge.toLowerCase();
  const hr = pick.hitrate !== null ? Math.round(pick.hitrate * 100) : null;
  return (
    <div className="bg-[var(--card)] border border-[var(--border)] p-6 flex flex-col gap-4">
      <div className="flex items-center gap-4">
        {rank != null && (
          <div className="font-display text-2xl leading-none text-[var(--wood)] w-7 shrink-0" title={`#${rank} on the board`}>
            {String(rank).padStart(2, "0")}
          </div>
        )}
        <div className="w-12 h-12 shrink-0 rounded-full bg-[var(--card-hover)] border-2 border-[var(--border-strong)] flex items-center justify-center">
          <PlayerSilhouette size={26} />
        </div>
        <div className="flex flex-col gap-0.5 min-w-0 flex-grow overflow-hidden">
          <div className="font-display text-2xl sm:text-3xl tracking-wide leading-none whitespace-nowrap overflow-hidden text-ellipsis">
            {pick.player_name.toUpperCase()}
          </div>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] font-semibold text-[var(--text-muted)]">
            <span className="bg-[var(--card-hover)] border border-[var(--border-strong)] px-2 py-0.5 tracking-wider">
              {pick.team}
            </span>
            <span>vs</span>
            <span className="bg-[var(--card-hover)] border border-[var(--border-strong)] px-2 py-0.5 tracking-wider">
              {pick.opponent}
            </span>
            <span className="whitespace-nowrap">· {pick.position}</span>
            {rank === 1 && (
              <span className="text-[11px] font-bold tracking-wider px-1.5 py-0.5 bg-[var(--accent)] text-[var(--bg)] whitespace-nowrap">
                TOP PLAY
              </span>
            )}
            {pick.injury && (
              <span className="text-[11px] font-bold tracking-wider px-1.5 py-0.5 border border-[var(--under)] text-[var(--under)] whitespace-nowrap">
                {pick.injury.toUpperCase()}
              </span>
            )}
          </div>
        </div>
        <GradeBadge grade={pick.grade} />
      </div>
      <div className="flex items-center gap-4 bg-[var(--card-inset)] px-5 py-4">
        <div className="font-display text-4xl tracking-wide leading-none">
          {statLabel(pick.stat)} {pickLine(pick) ?? "—"}
        </div>
        <EdgeTag edge={edge} />
        <LineOdds pick={pick} edge={edge} />
      </div>
      <div className="flex items-center gap-3">
        <div className="text-[11px] font-bold tracking-widest text-[var(--text-muted)] w-20 shrink-0">
          HIT RATE
        </div>
        {hr !== null && pick.hitrate !== null ? (
          <>
            <div className="flex-grow h-2 bg-[var(--card-hover)] overflow-hidden">
              <div className="h-2 bg-[var(--accent)]" style={{ width: `${hr}%` }} />
            </div>
            <div className="text-sm font-bold" style={{ color: hitrateColor(pick.hitrate, hrThreshold) }}>
              {hr}%
            </div>
          </>
        ) : (
          <div className="flex-grow text-sm font-bold text-[var(--text-faint)]">N/A</div>
        )}
        {pick.hitrate_source === "gamelog_vs_line" && pick.games_hit != null && pick.games_played ? (
          <div className="text-xs text-[var(--text-faint)] whitespace-nowrap">
            · {pick.games_hit}/{pick.games_played} vs line
          </div>
        ) : pick.hitrate_source === "season_avg_estimate" ? (
          <div className="text-xs text-[var(--text-faint)] whitespace-nowrap">· est. (no line)</div>
        ) : (
          pick.season_avg !== null && (
            <div className="text-xs text-[var(--text-faint)]">· avg {pick.season_avg}</div>
          )
        )}
      </div>
      {pick.support != null || pick.p_model != null ? <EdgeRow pick={pick} /> : <ModelRow pick={pick} mode={mode} />}
    </div>
  );
}

/* ── Archived (last season) board — compact, off to the side ──────── */

function ArchivedBoard({ picks, date, season }: { picks: PropPick[]; date: string; season: string }) {
  return (
    <aside className="bg-[var(--card)] border border-[var(--border)] p-5 flex flex-col gap-3 opacity-80">
      <div className="flex items-baseline gap-2">
        <div className="text-[11px] font-bold tracking-widest text-[var(--text-muted)]">
          LAST SEASON&apos;S FINAL BOARD
        </div>
        <div className="ml-auto text-[11px] text-[var(--text-faint)]">
          {season} · {fmtDate(date)}
        </div>
      </div>
      {picks.length === 0 ? (
        <div className="text-sm text-[var(--text-faint)]">No plays on the final slate.</div>
      ) : (
        <div className="flex flex-col divide-y divide-[var(--border-soft)]">
          {picks.map((p) => {
            const edge = p.edge.toLowerCase();
            return (
              <div key={`${p.player_name}-${p.stat}-${edge}`} className="flex items-center gap-3 py-2 text-sm">
                <div className="font-semibold min-w-0 flex-grow overflow-hidden whitespace-nowrap text-ellipsis">
                  {p.player_name}
                </div>
                <div className="font-display tracking-wide text-base text-[var(--text-muted)]">
                  {statLabel(p.stat)} {pickLine(p) ?? "—"}
                </div>
                <div
                  className="text-[11px] font-bold tracking-widest"
                  style={{ color: edge === "over" ? "var(--over)" : "var(--under)" }}
                >
                  {edge.toUpperCase()}
                </div>
                <GradeBadge grade={p.grade} small />
              </div>
            );
          })}
        </div>
      )}
    </aside>
  );
}

/* ── The run: cumulative units line chart ─────────────────────────── */

function cumulative(results: DayResult[]) {
  let cum = 0;
  return results.map((r) => {
    cum += r.units ?? 0;
    return { date: r.date, cum };
  });
}

function UnitsChart({ results }: { results: DayResult[] }) {
  const W = 840;
  const H = 240;
  const PAD_L = 56;
  const PAD_R = 64;
  const PAD_T = 24;
  const PAD_B = 28;

  const pts = cumulative(results);
  if (pts.length === 0) return null;

  const lo = Math.min(0, ...pts.map((p) => p.cum));
  const hi = Math.max(0, ...pts.map((p) => p.cum));
  const span = Math.max(hi - lo, 1);
  const y = (v: number) => PAD_T + ((hi - v) / span) * (H - PAD_T - PAD_B);
  const x = (i: number) =>
    pts.length === 1 ? W / 2 : PAD_L + (i / (pts.length - 1)) * (W - PAD_L - PAD_R);

  const line = pts.map((p, i) => `${i === 0 ? "M" : "L"}${x(i)} ${y(p.cum)}`).join(" ");
  const area = `${line} L${x(pts.length - 1)} ${y(0)} L${x(0)} ${y(0)} Z`;
  const last = pts[pts.length - 1];
  const midIdx = Math.floor((pts.length - 1) / 2);
  const gridVals = hi === lo ? [hi] : [hi, (hi + lo) / 2, lo];
  const labelX = pts.length === 1 ? W / 2 + 10 : W - PAD_R + 8;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" aria-label="Cumulative units by day">
      {gridVals.map((v) => (
        <g key={v}>
          <path d={`M${PAD_L} ${y(v)} H${W - PAD_R}`} stroke="var(--border-soft)" strokeWidth="1" />
          <text x={PAD_L - 8} y={y(v) + 4} fill="var(--text-faint)" fontSize="11" textAnchor="end">
            {fmtUnits(v)}
          </text>
        </g>
      ))}
      <path d={`M${PAD_L} ${y(0)} H${W - PAD_R}`} stroke="#4e3d28" strokeWidth="1" />
      <path d={area} fill="var(--accent)" opacity="0.1" />
      <path d={line} stroke="var(--accent)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" fill="none" />
      {pts.map((p, i) => (
        <circle key={p.date} cx={x(i)} cy={y(p.cum)} r={i === pts.length - 1 ? 5 : 4} fill="var(--accent)" stroke="var(--card)" strokeWidth="2" />
      ))}
      <text x={labelX} y={y(last.cum) + 4} fill="var(--text)" fontSize="13" fontWeight="700" textAnchor="start">
        {fmtUnits(last.cum)}
      </text>
      <text x={x(0)} y={H - 6} fill="var(--text-faint)" fontSize="11" textAnchor="middle">
        {fmtDate(pts[0].date)}
      </text>
      {pts.length > 2 && (
        <text x={x(midIdx)} y={H - 6} fill="var(--text-faint)" fontSize="11" textAnchor="middle">
          {fmtDate(pts[midIdx].date)}
        </text>
      )}
      {pts.length > 1 && (
        <text x={x(pts.length - 1)} y={H - 6} fill="var(--text-faint)" fontSize="11" textAnchor="middle">
          {fmtDate(last.date)}
        </text>
      )}
    </svg>
  );
}

function MiniRun({ results }: { results: DayResult[] }) {
  const W = 300;
  const H = 64;
  const pts = cumulative(results);
  if (pts.length < 2) return null;
  const lo = Math.min(0, ...pts.map((p) => p.cum));
  const hi = Math.max(0, ...pts.map((p) => p.cum));
  const span = Math.max(hi - lo, 1);
  const y = (v: number) => 6 + ((hi - v) / span) * (H - 12);
  const x = (i: number) => 6 + (i / (pts.length - 1)) * (W - 12);
  const line = pts.map((p, i) => `${i === 0 ? "M" : "L"}${x(i)} ${y(p.cum)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" aria-label="Last season cumulative units">
      <path d={`M6 ${y(0)} H${W - 6}`} stroke="var(--border)" strokeWidth="1" />
      <path d={line} stroke="var(--accent)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" fill="none" />
      <circle cx={x(pts.length - 1)} cy={y(pts[pts.length - 1].cum)} r="4" fill="var(--accent)" stroke="var(--card)" strokeWidth="2" />
    </svg>
  );
}

/* ── Shot chart: one ball per graded pick ─────────────────────────── */

const SHOT_CHART_DAYS = 20;

function ShotChart({ results }: { results: DayResult[] }) {
  const allDays = results.filter((r) => r.total_picks > 0 || (r.voided ?? 0) > 0);
  const days = allDays.slice(-SHOT_CHART_DAYS);
  const truncated = allDays.length > days.length;
  if (days.length === 0) return null;
  return (
    <div className="bg-[var(--card)] border border-[var(--border)] p-7 flex flex-col gap-4">
      <div className="flex flex-wrap items-baseline gap-3">
        <div className="text-[15px] font-bold">Shot chart</div>
        <div className="text-xs text-[var(--text-faint)]">
          one ball per graded pick, by day
          {truncated ? ` · last ${SHOT_CHART_DAYS} graded days` : ""}
        </div>
        <div className="ml-auto flex items-center gap-4 text-xs text-[var(--text-muted)]">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-full bg-[var(--accent)] inline-block" />
            Make
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-full border-2 border-[var(--text-faint)] box-border inline-block" />
            Miss
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-full bg-[var(--border)] inline-block" />
            Void
          </span>
        </div>
      </div>
      <div className="flex items-end gap-8 overflow-x-auto px-2 pt-2">
        {days.map((d) => (
          <div key={d.date} className="flex flex-col-reverse items-center gap-1.5 shrink-0">
            <div className="text-[11px] text-[var(--text-faint)] mt-1.5 whitespace-nowrap">
              {fmtDate(d.date)}
            </div>
            {Array.from({ length: d.hits }).map((_, i) => (
              <div key={`h${i}`} className="w-[18px] h-[18px] rounded-full bg-[var(--accent)]" />
            ))}
            {Array.from({ length: d.misses }).map((_, i) => (
              <div key={`m${i}`} className="w-[18px] h-[18px] rounded-full border-2 border-[var(--text-faint)] box-border" />
            ))}
            {Array.from({ length: d.voided ?? 0 }).map((_, i) => (
              <div key={`v${i}`} className="w-[18px] h-[18px] rounded-full bg-[var(--border)]" />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

/* ── The Scorecard: every check, against the sportsbooks' price (round 22) ── */
const VERDICT_STYLE: Record<string, { text: string; color: string }> = {
  "beats the price": { text: "BEATS THE PRICE", color: "var(--over)" },
  "leans right": { text: "LEANS RIGHT", color: "var(--text)" },
  "no evidence": { text: "NO EVIDENCE", color: "var(--text-muted)" },
  negative: { text: "POINTS THE WRONG WAY", color: "#f87171" },
  "too little data": { text: "TOO LITTLE DATA", color: "var(--text-faint)" },
};

function fmtPerBet(v: number | null | undefined): string {
  if (v == null) return "—";
  return `${v >= 0 ? "+" : "−"}${Math.abs(v * 100).toFixed(1)}%`;
}

function SidesRow({ label, row }: { label: string; row: ScorecardSides }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_64px_64px] items-baseline gap-3 text-sm">
      <span className="min-w-0 text-[var(--text)]">
        {label} <span className="text-[var(--text-faint)] text-xs">{row.n.toLocaleString()}</span>
      </span>
      <span className="font-bold text-right" style={{ color: unitsColor(row.over_per_bet ?? 0) }}>{fmtPerBet(row.over_per_bet)}</span>
      <span className="font-bold text-right" style={{ color: unitsColor(row.under_per_bet ?? 0) }}>{fmtPerBet(row.under_per_bet)}</span>
    </div>
  );
}

/** The re-fitted price says which side has been overpriced once its interval clears zero. */
function verdictOf(sig: ScorecardSignal): { text: string; color: string } {
  if (sig.passes) return { text: "IN USE", color: "var(--over)" };
  if (sig.key === "price_refit" && sig.verdict === "leans right" && sig.ci) {
    return { text: sig.ci[1] < 0 ? "OVERS OVERPRICED" : "UNDERS OVERPRICED", color: "var(--text)" };
  }
  return VERDICT_STYLE[sig.verdict] ?? VERDICT_STYLE["no evidence"];
}

function SignalRow({ sig }: { sig: ScorecardSignal }) {
  const v = verdictOf(sig);
  const tested = sig.n_oos != null && sig.oos_nights != null;
  const showBets = sig.verdict === "beats the price" || sig.verdict === "leans right";
  return (
    <div className="flex flex-col gap-0.5 py-2 border-t border-[var(--border)] first:border-t-0">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-sm text-[var(--text)] min-w-0">{sig.label}</span>
        <span className="text-[11px] font-bold tracking-widest whitespace-nowrap" style={{ color: v.color }}>
          {v.text}
        </span>
      </div>
      <div className="text-xs text-[var(--text-faint)]">
        {tested ? (
          <>
            {sig.n.toLocaleString()} props · tested forward on {sig.oos_nights} {sig.oos_nights === 1 ? "night" : "nights"}
            {showBets && sig.bets && sig.bets.n > 0 && sig.bets.per_bet != null && (
              <> · betting it: {sig.bets.n} bets, {fmtPerBet(sig.bets.per_bet)} each</>
            )}
          </>
        ) : sig.n > 0 ? (
          <>{sig.n.toLocaleString()} props so far — not enough to test</>
        ) : (
          <>recorded from now on</>
        )}
      </div>
    </div>
  );
}

/** Round 31: what each check has been worth for points, rebounds and assists, and the weight it carries on the board. */
function WeightsPanel({ card }: { card: Scorecard }) {
  const groups = card.weights?.groups;
  if (!groups) return null;
  const cols = ["points", "rebounds", "assists"].filter((g) => groups[g]);
  if (cols.length === 0) return null;
  const keys: string[] = [];
  for (const g of cols) for (const k of Object.keys(groups[g].checks)) if (!keys.includes(k)) keys.push(k);
  const cell = (c: CheckWorth | undefined) => {
    if (!c) return <span className="text-[var(--text-faint)]">—</span>;
    const color = c.weight >= 1.5 ? "var(--over)" : c.weight <= 0.5 ? "#f87171" : "var(--text)";
    const f = c.followed;
    return (
      <div className="flex flex-col items-end">
        <span className="font-bold tabular-nums" style={{ color }}>
          ×{c.weight.toFixed(2)}
        </span>
        {f && f.bets > 0 && (
          <span className="text-[11px] text-[var(--text-faint)] whitespace-nowrap">
            {fmtPct(f.won)} won · {fmtPct(f.priced)} priced
          </span>
        )}
      </div>
    );
  };
  return (
    <div className="bg-[var(--card)] border border-[var(--border)] p-6 flex flex-col gap-4">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <div className="font-display text-2xl tracking-wide">WHAT EACH CHECK IS WORTH</div>
        <div className="text-[12px] font-semibold tracking-wider text-[var(--text-muted)]">REFITTED EVERY NIGHT</div>
      </div>
      <div className="text-sm text-[var(--text-muted)]">
        For each stat, how far players finished from their line when the check leaned, with the price taken into account. A check with no
        evidence either way counts ×1.00; one that has moved the result its way counts up to ×2.00; one that has pointed the wrong way counts
        down to ×0.00 and is struck through on the cards. Under each weight: how often the check&apos;s own lean won, and how often the price
        said it would.
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-[11px] font-bold tracking-widest text-[var(--text-muted)]">
              <th className="text-left font-bold py-1 pr-4">CHECK</th>
              {cols.map((g) => (
                <th key={g} className="text-right font-bold py-1 pl-4 whitespace-nowrap">
                  {groups[g].label.toUpperCase()} <span className="font-normal text-[var(--text-faint)]">{groups[g].n.toLocaleString()}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {keys.map((k) => (
              <tr key={k} className="border-t border-[var(--border)] align-top">
                <td className="py-2 pr-4 text-[var(--text)]">{cols.map((g) => groups[g].checks[k]?.label).find(Boolean) ?? k}</td>
                {cols.map((g) => (
                  <td key={g} className="py-2 pl-4 text-right">
                    {cell(groups[g].checks[k])}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ScorecardPanel({ card }: { card: Scorecard }) {
  const m = card.market;
  if (!m || !m.all) return null;
  const families: string[] = [];
  for (const s of card.signals) if (!families.includes(s.family)) families.push(s.family);
  const inUse = card.signals.filter((s) => s.passes).length;
  return (
    <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] gap-6 items-start">
      <div className="bg-[var(--card)] border border-[var(--border)] p-6 flex flex-col gap-5">
        <div className="font-display text-2xl tracking-wide">THE PRICE TO BEAT</div>
        <div className="text-sm text-[var(--text-muted)]">
          <span className="font-bold text-[var(--text)]">{card.n_props.toLocaleString()}</span> props with a line and a result over{" "}
          <span className="font-bold text-[var(--text)]">{card.nights}</span> nights, each on its regular line. The side the
          sportsbooks favoured won <span className="font-bold text-[var(--text)]">{fmtPct(m.favourite.hit)}</span> against a price of{" "}
          {fmtPct(m.favourite.priced)}; overs won <span className="font-bold text-[var(--text)]">{fmtPct(m.all.over_hit)}</span> against a
          price of {fmtPct(m.all.over_priced)}, and trailed their price on {m.overs_trailed_nights} of {m.nights} nights.
        </div>
        <div className="flex flex-col gap-1.5">
          <div className="grid grid-cols-[minmax(0,1fr)_64px_64px] gap-3 text-[11px] font-bold tracking-widest text-[var(--text-muted)]">
            <span>RETURN PER BET, BETTING EVERY PROP</span>
            <span className="text-right">OVER</span>
            <span className="text-right">UNDER</span>
          </div>
          <SidesRow label="Every prop" row={m.all} />
          {m.over_under.map((r) => (
            <SidesRow key={r.stat} label={r.label} row={r} />
          ))}
        </div>
        {card.published && (
          <div className="text-xs text-[var(--text-faint)]">
            The picks this board published: {card.published.n} decided, {fmtPct(card.published.hit)} won, {fmtPerBet(card.published.per_bet)} per bet.
          </div>
        )}
      </div>
      <div className="bg-[var(--card)] border border-[var(--border)] p-6 flex flex-col gap-4">
        <div className="flex items-baseline justify-between gap-3">
          <div className="font-display text-2xl tracking-wide">THE CHECKS</div>
          <div className="text-[12px] font-semibold tracking-wider text-[var(--text-muted)]">
            {inUse} OF {card.signals.length} IN USE
          </div>
        </div>
        <div className="text-sm text-[var(--text-muted)]">
          Each check answers one question — did the prop go over? — fitted on earlier nights and scored on later ones, beside the
          price. A check may move a pick&apos;s probability only after it beats the price on {card.bar.pass_min_nights} nights and{" "}
          {card.bar.pass_min_rows.toLocaleString()} props; until then the checklist only helps choose among fairly priced props, and a check
          that points the wrong way stops counting.
          {card.replayed != null && card.replayed > 0 && (
            <> For {card.replayed.toLocaleString()} props from boards older than the checklist, its checks were read back from that night&apos;s
            records.</>
          )}
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-5">
          {families.map((fam) => (
            <div key={fam} className="flex flex-col">
              <div className="text-[11px] font-bold tracking-widest text-[var(--text-muted)] pb-1">{fam.toUpperCase()}</div>
              {card.signals.filter((s) => s.family === fam).map((s) => (
                <SignalRow key={s.key} sig={s} />
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ── The Receipts (this season) ───────────────────────────────────── */

function SegmentList({ title, items, good }: { title: string; items: { segment: string; hits: number; misses: number }[]; good: boolean }) {
  if (!items.length) return null;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="text-[11px] font-bold tracking-widest text-[var(--text-muted)]">{title}</div>
      {items.map((s) => (
        <div key={s.segment} className="flex items-baseline justify-between gap-3 text-sm">
          <span className="text-[var(--text)] min-w-0">{s.segment}</span>
          <span className="font-bold whitespace-nowrap" style={{ color: good ? "var(--over)" : "#f87171" }}>
            {s.hits}-{s.misses}
          </span>
        </div>
      ))}
    </div>
  );
}

function FilmRoom({ learning }: { learning: Learning }) {
  const pm = learning.postmortem;
  const gain = learning.cv?.gain ?? null;
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      <div className="bg-[var(--card)] border border-[var(--border)] p-6 flex flex-col gap-5">
        <div className="flex items-baseline justify-between gap-3">
          <div className="font-display text-2xl tracking-wide">LAST NIGHT</div>
          {pm && <div className="text-[12px] font-semibold tracking-wider text-[var(--text-muted)]">{fmtDayDate(pm.date)}</div>}
        </div>
        {pm ? (
          <>
            <div className="flex flex-wrap gap-x-8 gap-y-2 text-sm">
              <div>
                <span className="font-bold">
                  {pm.published.hits ?? 0}-{pm.published.misses ?? 0}
                </span>{" "}
                <span className="text-[var(--text-muted)]">picks</span>
                {pm.published.units != null && (
                  <span className="font-bold ml-2" style={{ color: unitsColor(pm.published.units) }}>
                    {fmtUnits(pm.published.units)}
                  </span>
                )}
              </div>
              <div>
                <span className="font-bold">
                  {pm.all_props.hits}-{pm.all_props.misses}
                </span>{" "}
                <span className="text-[var(--text-muted)]">every prop with a line</span>
              </div>
            </div>
            <div className="text-[11px] text-[var(--text-faint)]">
              Segments cover every prop with a line that night, not only the picks. “Went right” means it would beat a −110 price.
              {pm.picks_cut_by_model ? ` The model cut ${pm.picks_cut_by_model} pick${pm.picks_cut_by_model === 1 ? "" : "s"} as −EV.` : ""}
            </div>
            <SegmentList title="WENT RIGHT" items={pm.went_right} good />
            <SegmentList title="WENT WRONG" items={pm.went_wrong} good={false} />
            {pm.biggest_misses.length > 0 && (
              <div className="flex flex-col gap-1.5">
                <div className="text-[11px] font-bold tracking-widest text-[var(--text-muted)]">BIGGEST MISSES</div>
                {pm.biggest_misses.slice(0, 3).map((m) => (
                  <div key={`${m.player}-${m.stat}`} className="text-sm text-[var(--text-muted)]">
                    <span className="text-[var(--text)]">{m.player}</span> · {statLabel(m.stat)} {m.edge} {m.line} → {m.actual}
                  </div>
                ))}
              </div>
            )}
          </>
        ) : (
          <div className="text-sm text-[var(--text-muted)]">The first post-mortem lands the morning after the next game day.</div>
        )}
      </div>
      <div className="bg-[var(--card)] border border-[var(--border)] p-6 flex flex-col gap-5">
        <div className="flex items-baseline justify-between gap-3">
          <div className="font-display text-2xl tracking-wide">WHAT IT LEARNED</div>
          <span
            className="font-display text-base tracking-widest px-2.5 py-0.5"
            style={{
              background: learning.mode === "active" ? "var(--over)" : "var(--card-hover)",
              color: learning.mode === "active" ? "var(--over-ink)" : "var(--text-muted)",
            }}
          >
            {learning.mode === "active" ? "ACTIVE" : "SHADOW"}
          </span>
        </div>
        <div className="text-sm text-[var(--text-muted)]">
          Trained on <span className="font-bold text-[var(--text)]">{learning.n_rows}</span> graded props over{" "}
          <span className="font-bold text-[var(--text)]">{learning.n_days}</span> nights
          {learning.cv?.effective_rows != null && (
            <>
              {" "}(recent nights count most: about {Math.round(learning.cv.effective_rows)} props over{" "}
              {learning.cv.effective_nights?.toFixed(1)} nights of real evidence)
            </>
          )}
          {gain !== null && (
            <>
              {" "}· {gain >= 0 ? `${(gain * 100).toFixed(1)}% better` : `${(-gain * 100).toFixed(1)}% worse`} than the{" "}
              {learning.cv?.baseline ?? "baseline"} on nights it never saw, predicting forward only
            </>
          )}
          .
        </div>
        {learning.mode !== "active" && learning.note && (
          <div className="text-xs text-[var(--text-faint)]">{learning.note} — until then it only shows its odds.</div>
        )}
        {learning.cv?.gate_check?.verdict && (
          <div className="text-xs text-[var(--text-faint)]">On past published picks: {learning.cv.gate_check.verdict}.</div>
        )}
        {learning.factors && learning.factors.length > 0 && (
          <div className="flex flex-col gap-1.5">
            <div className="text-[11px] font-bold tracking-widest text-[var(--text-muted)]">WHAT MOVES THE NEEDLE</div>
            {learning.factors.slice(0, 5).map((f) => (
              <div key={f.feature} className="flex items-baseline justify-between gap-3 text-sm">
                <span className="text-[var(--text)] min-w-0">{f.label}</span>
                <span className="font-bold whitespace-nowrap" style={{ color: f.weight > 0 ? "var(--over)" : "#f87171" }}>
                  {f.weight > 0 ? "▲" : "▼"} {f.effect}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function Receipts({ summary, results, clv }: { summary: ResultsSummary; results: DayResult[]; clv?: SeasonClv | null }) {
  const { totalPicks, hits, misses, voided, rate, allUnits, lastGraded } = summary;
  const hasClv = !!clv && clv.n > 0 && clv.avg_line != null;

  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-1 lg:grid-cols-[380px_minmax(0,1fr)] gap-6">
        <div className="bg-[var(--card)] border border-[var(--border)] p-8 flex flex-col justify-center gap-4">
          <div className="text-[13px] font-bold tracking-widest text-[var(--text-muted)]">
            HIT RATE
          </div>
          <div className="text-8xl font-bold leading-none">{rate}%</div>
          <div className="flex flex-col gap-2">
            <div className="h-2.5 bg-[var(--border)] overflow-hidden">
              <div className="h-2.5 bg-[var(--accent)]" style={{ width: `${rate}%` }} />
            </div>
            <div className="flex justify-between text-xs text-[var(--text-faint)]">
              <span>
                {hits} makes · {misses} misses
              </span>
              <span>
                {totalPicks} decided · {voided} voided
              </span>
            </div>
          </div>
          <div className="border-t border-[var(--border)] pt-4 flex flex-wrap gap-x-6 gap-y-3">
            <div className="flex flex-col gap-0.5">
              <div className="text-xl font-bold" style={{ color: unitsColor(allUnits) }}>
                {fmtUnits(allUnits)}
              </div>
              <div className="text-[11px] tracking-wider text-[var(--text-faint)]">SEASON</div>
            </div>
            {lastGraded && (
              <div className="flex flex-col gap-0.5">
                <div className="text-xl font-bold" style={{ color: unitsColor(lastGraded.units ?? 0) }}>
                  {fmtUnits(lastGraded.units ?? 0)}
                </div>
                <div className="text-[11px] tracking-wider text-[var(--text-faint)]">
                  {fmtDate(lastGraded.date)}
                </div>
              </div>
            )}
            <div className="flex flex-col gap-0.5">
              <div className="text-xl font-bold">{voided}</div>
              <div className="text-[11px] tracking-wider text-[var(--text-faint)]">VOIDED</div>
            </div>
            {hasClv && clv && clv.avg_line != null && (
              <div
                className="flex flex-col gap-0.5"
                title="Closing-line value: points in the pick's favour between the line taken and the line at tip-off, averaged over the picks with a close on file"
              >
                <div className="text-xl font-bold" style={{ color: unitsColor(clv.avg_line) }}>
                  CLV {clv.avg_line >= 0 ? "+" : ""}
                  {clv.avg_line.toFixed(1)} pts
                </div>
                <div className="text-[11px] tracking-wider text-[var(--text-faint)]">
                  BEAT THE CLOSE {clv.beat_close != null ? `${Math.round(clv.beat_close * 100)}%` : "—"} · {clv.n}
                </div>
              </div>
            )}
          </div>
        </div>
        <div className="bg-[var(--card)] border border-[var(--border)] p-7 flex flex-col gap-3">
          <div className="flex items-baseline gap-3">
            <div className="text-[15px] font-bold">The run</div>
            <div className="text-xs text-[var(--text-faint)]">cumulative units, flat 1u per pick</div>
          </div>
          <UnitsChart results={results} />
        </div>
      </div>
      <ShotChart results={results} />
    </div>
  );
}

/* ── Last season — compact side panel, never center stage ─────────── */

function LastSeasonPanel({ season, summary, results }: { season: string; summary: ResultsSummary; results: DayResult[] }) {
  return (
    <aside className="bg-[var(--card)] border border-[var(--border)] p-6 flex flex-col gap-4 opacity-80 self-start">
      <div className="text-[11px] font-bold tracking-widest text-[var(--text-muted)]">
        LAST SEASON · {season}
      </div>
      <div className="flex items-baseline gap-3">
        <div className="text-5xl font-bold leading-none">{summary.rate}%</div>
        <div className="text-xs text-[var(--text-faint)]">
          {summary.hits}–{summary.misses} · {summary.totalPicks} decided
        </div>
      </div>
      <div className="grid grid-cols-3 gap-3">
        <div className="flex flex-col gap-0.5">
          <div className="text-lg font-bold" style={{ color: unitsColor(summary.allUnits) }}>
            {fmtUnits(summary.allUnits)}
          </div>
          <div className="text-[10px] tracking-wider text-[var(--text-faint)]">UNITS</div>
        </div>
        <div className="flex flex-col gap-0.5">
          <div className="text-lg font-bold">{summary.gradedDays}</div>
          <div className="text-[10px] tracking-wider text-[var(--text-faint)]">DAYS GRADED</div>
        </div>
        <div className="flex flex-col gap-0.5">
          <div className="text-lg font-bold">{summary.voided}</div>
          <div className="text-[10px] tracking-wider text-[var(--text-faint)]">VOIDED</div>
        </div>
      </div>
      <MiniRun results={results} />
      <a
        href={DASHBOARD_URL}
        target="_blank"
        rel="noopener noreferrer"
        className="text-[11px] font-bold tracking-widest text-[var(--accent)]"
      >
        FULL HISTORY ON TABLEAU →
      </a>
    </aside>
  );
}

/* ── The System ───────────────────────────────────────────────────── */

const SYSTEM_STEPS = [
  { n: "01", title: "SCAN MATCHUPS", body: "Defense vs. position, every game tonight." },
  { n: "02", title: "FIND STARTERS", body: "Depth charts + injury report, live." },
  { n: "03", title: "MAP ZONES", body: "Shot zones and playtypes vs. the defense." },
  { n: "04", title: "SCORE IT", body: "80% of conditions must pass. Points props, scored on 3–7 of them, need a 60% majority." },
  { n: "05", title: "VERIFY HITS", body: "Season hit rate confirms it. __HR__% seals an A+." },
];

/** The edge model (round 18): a projection turned into a probability, priced against the market. */
const SYSTEM_STEPS_MARKET = [
  { n: "01", title: "START FROM THE PRICE", body: "Every sportsbook's two-way price on the regular line, vig taken out, and the median across books: the market's own fair probability. No projection moves it." },
  { n: "02", title: "FIND THE BEST PRICE", body: "The best price any book offers for each side, against that fair price. At least fair is an A; within half a point an A−, a point a B+, two points a B. Nothing further from fair is shown." },
  { n: "03", title: "RUN THE CHECKLIST", body: "Defense vs. position, shot zones and playtypes, hit rate against the line overall and at home or on the road, minutes trend, similar players against this opponent, rest and starters out — and passing for assists. Each is scored out of 30 toward the pick: 23 or more counts for it, 7 or less against it, and 8 to 22 is neutral. What a lean counts for is the check's own weight for the stat, refitted every night from results. An under needs __UNDER__ more for than against; an over __OVER__, because overs have been overpriced." },
  { n: "04", title: "SCORE EVERY CHECK", body: "Each night every check is tested against the price on every graded prop. A check moves a probability only after it beats the price on 25 nights; one that points the wrong way stops counting." },
  { n: "05", title: "CAP & CLOSE", body: "No overs in a game with a spread of __BLOWOUT__ or more: starters sit in a blowout. __PICKS__ plays, __PER_GAME__ per game, one per player. Every pick is graded on its regular line and scored against the closing line." },
];

const SYSTEM_STEPS_EDGE = [
  { n: "01", title: "PROJECT", body: "Two seasons of game logs, this season weighted by form, blended into tonight's mean and spread. Assists come from passing: passes made × shots they set up × the share that go in." },
  { n: "02", title: "ADJUST", body: "Defense vs. position, pace, shot zones allowed and playtypes, starters out — and for passers, the opponent's shooting defense and ball movement allowed." },
  { n: "03", title: "PRICE IT", body: "The best price at every book, de-vigged — and shifted to the pick's line when the market has moved since it opened." },
  { n: "04", title: "FIND THE EDGE", body: "Model and market blended, minus the price's break-even. __EDGE__ points is an A, __STRONG__ an A+. Price, books, line size and minutes guard it." },
  { n: "05", title: "CAP & CLOSE", body: "__PICKS__ plays, __PER_GAME__ per game, one per player. Every pick is scored against the closing line." },
];

/* ── Grade ranking for deduplication ──────────────────────────────── */

const GRADE_RANK: Record<string, number> = {
  "A+": 7, A: 6, "A-": 5, "B+": 4, B: 3, C: 2, D: 1, F: 0,
};

/** Best pick first: grade, then the edge over the market, then EV (learner ACTIVE only) or hit rate vs the line, conditions met, books on the line. */
function pickStrength(p: PropPick, active: boolean): number[] {
  return [
    GRADE_RANK[p.grade] ?? 0,
    pickEdge(p) ?? -9,
    active && p.ev != null ? p.ev : -9,
    p.hitrate ?? -1,
    p.pass_rate ?? 0,
    p.line_books ?? 0,
  ];
}

function rankPicks(picks: PropPick[], active: boolean): PropPick[] {
  return [...picks].sort((a, b) => {
    const x = pickStrength(a, active);
    const y = pickStrength(b, active);
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return y[i] - x[i];
    return 0;
  });
}

function deduplicatePicks(picks: PropPick[]): PropPick[] {
  const best = new Map<string, PropPick>();
  for (const p of picks) {
    const key = `${p.player_name}::${p.stat}::${p.edge.toLowerCase()}`;
    const existing = best.get(key);
    if (!existing || (GRADE_RANK[p.grade] ?? 0) > (GRADE_RANK[existing.grade] ?? 0)) {
      best.set(key, p);
    }
  }
  return Array.from(best.values());
}

/* ── Where it's ahead: every cut of the record that is ahead, sample sizes attached ── */

interface Positive {
  label: string;
  value: string;
  sub: string;
}

function positives(rec: SeasonRecord | null | undefined, lastSeason: { season: string; summary: ResultsSummary } | null): Positive[] {
  const out: Positive[] = [];
  if (rec) {
    for (const h of rec.highlights) {
      out.push({
        label: h.label.toUpperCase(),
        value: h.record,
        sub: `${h.rate != null ? `${Math.round(h.rate * 100)}%` : "—"} · ${fmtUnits(h.units)} · ${h.n} picks`,
      });
    }
    if (rec.best_night && rec.best_night.units > 0) {
      out.push({
        label: "BEST NIGHT",
        value: fmtUnits(rec.best_night.units),
        sub: `${rec.best_night.record} · ${fmtDate(rec.best_night.date)}`,
      });
    }
    if (rec.streak > 1) {
      out.push({ label: "STREAK", value: `${rec.streak} NIGHTS`, sub: "winning nights in a row" });
    }
  }
  if (lastSeason && lastSeason.summary.totalPicks > 0 && lastSeason.summary.allUnits > 0) {
    out.push({
      label: `LAST SEASON`,
      value: fmtUnits(lastSeason.summary.allUnits),
      sub: `${lastSeason.summary.hits}–${lastSeason.summary.misses} · ${lastSeason.summary.gradedDays} nights · ${lastSeason.season}`,
    });
  }
  return out.slice(0, 8);
}

/** Round 28: what a grade says on a market-model board — how far the price is from fair, how much of the checklist is behind it. */
const GRADE_NOTE: Record<string, string> = {
  "A+": "PRICE 2+ POINTS BETTER THAN FAIR · A CHECK TO SPARE",
  A: "PRICE AT LEAST FAIR · CHECKLIST MET",
  "A-": "CHECKLIST MET · PRICE WITHIN ½ POINT OF FAIR",
  "B+": "CHECKLIST MET, PRICE WITHIN 1 POINT — OR FAIR PRICE, ONE CHECK SHORT",
  B: "CHECKLIST MET, PRICE WITHIN 2 POINTS — OR FAIR PRICE, CHECKLIST NEUTRAL",
};

/* ── What's new: the rebuilt model, announced under the hero (round 25) ── */
const WHATS_NEW = [
  { n: "01", title: "STARTS FROM THE PRICE", body: "Every pick begins at the sportsbooks' own fair price: each book's two-way price with the vig taken out, then the median across books. No projection moves it." },
  { n: "02", title: "GRADED AGAINST THE FAIR PRICE", body: "An A needs the best price any book offers to be at least fair. A−, B+ and B sit within half a point, one point and two points of it. The grade says how far." },
  { n: "03", title: "THE CHECKLIST ON EVERY CARD", body: "Defense vs. position, shot zones and playtypes, hit rate, the home/away split, minutes, similar players, rest. An under needs one more check for than against; an over two." },
  { n: "04", title: "EVERY CHECK, TESTED NIGHTLY", body: "Two seasons of box scores are on file, and each check is scored against the price on every graded prop since opening week. A check that points the wrong way stops counting." },
];

function WhatsNew({ hasScorecard }: { hasScorecard: boolean }) {
  return (
    <div className="flex flex-col gap-4 px-6 lg:px-16 pt-10" aria-label="What's new">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <div className="flex items-center gap-3">
          <span className="font-display text-base tracking-widest px-2.5 py-0.5 bg-[var(--accent)] text-[var(--bg)]">NEW</span>
          <div className="font-display text-3xl sm:text-4xl tracking-wide leading-none">THE MODEL, REBUILT</div>
        </div>
        <div className="text-[12px] font-semibold tracking-wider text-[var(--text-muted)]">
          SINCE NOVEMBER 11 · PICKS START FROM THE MARKET&apos;S PRICE, NOT A PROJECTION
        </div>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
        {WHATS_NEW.map((t) => (
          <div key={t.n} className="bg-[var(--card)] border border-[var(--border)] border-t-[3px] border-t-[var(--accent)] px-6 py-5 flex flex-col gap-2">
            <div className="flex items-baseline gap-3">
              <span className="font-display text-2xl leading-none text-[var(--accent)]">{t.n}</span>
              <span className="text-xs font-bold tracking-[2px] text-[var(--text)]">{t.title}</span>
            </div>
            <div className="text-sm leading-snug text-[var(--text-muted)]">{t.body}</div>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap gap-x-6 gap-y-1 text-[12px] font-semibold tracking-wider">
        <a href="#board" className="text-[var(--accent)] hover:underline">TONIGHT&apos;S BOARD ↓</a>
        {hasScorecard && (
          <a href="#scorecard" className="text-[var(--accent)] hover:underline">THE SCORECARD ↓</a>
        )}
        <a href="#system" className="text-[var(--accent)] hover:underline">HOW A PICK IS MADE ↓</a>
      </div>
    </div>
  );
}

function WhatsWorking({ rec, items }: { rec: SeasonRecord | null | undefined; items: Positive[] }) {
  if (items.length === 0) return null;
  return (
    <div className="flex flex-col gap-4 px-6 lg:px-16 pt-10">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <div className="font-display text-3xl sm:text-4xl tracking-wide leading-none">WHERE IT&apos;S AHEAD</div>
        {rec && rec.nights > 0 && (
          <div className="text-[12px] font-semibold tracking-wider text-[var(--text-muted)]">
            SEASON {rec.season} · {rec.record} · {fmtUnits(rec.units)} · {rec.nights} {rec.nights === 1 ? "NIGHT" : "NIGHTS"} ·
            CUTS WITH {rec.min_sample}+ PICKS ABOVE {(rec.breakeven * 100).toFixed(1)}% (BREAK-EVEN AT −110) OR IN PROFIT
          </div>
        )}
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-5">
        {items.map((t) => (
          <div
            key={t.label}
            className="bg-[var(--card)] border border-[var(--border)] border-t-[3px] border-t-[var(--over)] px-6 py-5 flex flex-col gap-1.5"
          >
            <div className="text-xs font-bold tracking-[3px] text-[var(--text-muted)]">{t.label}</div>
            <div className="text-4xl font-bold leading-none text-[var(--over)]">{t.value}</div>
            <div className="text-xs text-[var(--text-faint)]">{t.sub}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ── Main page ────────────────────────────────────────────────────── */

type BoardState = "live" | "upcoming" | "stale" | "last-season";

export default function Home() {
  const [data, setData] = useState<PropsData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [today, setToday] = useState<string>("");

  useEffect(() => {
    setToday(localISODate(new Date()));
    const base = process.env.NEXT_PUBLIC_BASE_PATH || "";
    fetch(`${base}/data/latest.json`)
      .then((res) => {
        if (!res.ok) throw new Error("No data available yet");
        return res.json();
      })
      .then((d: PropsData) => setData(d))
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  if (loading || !today) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="animate-pulse text-[var(--text-muted)]">Loading model data...</div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-center space-y-2">
          <p className="text-red-400 font-medium">{error ?? "No data available"}</p>
          <p className="text-sm text-[var(--text-muted)]">
            Run the model to generate picks: <code>python main.py</code>
          </p>
        </div>
      </div>
    );
  }

  // ── Season framing ─────────────────────────────────────────────────
  const currentSeason = seasonForDate(today);
  const lastSeason = previousSeason(currentSeason);
  const boardSeason = data.season ?? seasonForDate(data.date);
  const boardState: BoardState =
    boardSeason !== currentSeason ? "last-season" : data.date === today ? "live" : data.date > today ? "upcoming" : "stale";
  // An off day: the run found the scoreboard empty, so the last board staying up is not a stuck run
  const noGamesToday = !!today && data.no_games_date === today && boardState !== "live";

  const learnerActive = data.learning?.mode === "active";
  const allPicks = rankPicks(deduplicatePicks([...data.valid_picks, ...(data.valid_combos ?? [])]), learnerActive);
  const boardPicks = boardState === "last-season" ? [] : allPicks;
  const archivedPicks = boardState === "last-season" ? allPicks : [];

  const results = data.model_results ?? [];
  const seasonOf = (r: DayResult) => r.season ?? seasonForDate(r.date);
  const thisSeasonResults = results.filter((r) => seasonOf(r) === currentSeason);
  const lastSeasonResults = results.filter((r) => seasonOf(r) === lastSeason);
  const summary = aggregateResults(thisSeasonResults);
  const lastSummary = aggregateResults(lastSeasonResults);
  const hasThisSeason = summary.totalPicks > 0 || summary.voided > 0;
  const hasLastSeason = lastSeasonResults.length > 0;
  const hrThreshold = data.thresholds?.hitrate ?? DEFAULT_HITRATE_THRESHOLD;
  const runTime = fmtRunTime(data.run_at_iso) ?? data.run_at;

  // ── The edge model (round 18): a board is an edge board once any prop was projected and priced ──
  const edgeBoard = data.model_version === "edge-1" || (data.all_props ?? []).some((p) => p.p_model != null);
  const pausedStats = data.paused_stats ?? [];
  const caps = data.caps ?? null;
  const maxPerGame = data.thresholds?.max_per_game ?? caps?.limits?.max_per_game ?? null;
  const capsLine =
    caps && caps.dropped > 0
      ? `${caps.kept} of ${caps.kept + caps.dropped} graded plays shown${maxPerGame != null ? ` (${maxPerGame} per game)` : ""}`
      : null;
  const marketBoard = data.model_version === "market-2";
  const systemSteps = (marketBoard ? SYSTEM_STEPS_MARKET : edgeBoard ? SYSTEM_STEPS_EDGE : SYSTEM_STEPS).map((s) => ({
    ...s,
    body: s.body
      .replace("__BLOWOUT__", String(data.thresholds?.blowout_spread ?? 12.5))
      .replace("__UNDER__", String(data.thresholds?.under_min_support ?? 1))
      .replace("__OVER__", String(data.thresholds?.over_min_support ?? 2))
      .replace("__HR__", String(Math.round(hrThreshold * 100)))
      .replace("__EDGE__", ((data.thresholds?.min_edge ?? 0.03) * 100).toFixed(0))
      .replace("__STRONG__", ((data.thresholds?.strong_edge ?? 0.06) * 100).toFixed(0))
      .replace("__PICKS__", String(data.thresholds?.max_picks ?? caps?.limits?.max_picks ?? 15))
      .replace("__PER_GAME__", String(maxPerGame ?? 3)),
  }));

  const heroBadge =
    boardState === "live"
      ? { text: "LIVE", bg: "var(--over)", ink: "var(--over-ink)" }
      : boardState === "upcoming"
        ? { text: `TOMORROW · ${fmtDayDate(data.date)}`, bg: "var(--accent)", ink: "var(--bg)" }
      : boardState === "stale"
        ? {
            text: noGamesToday ? `NO GAMES TODAY · LAST BOARD ${fmtDayDate(data.date)}` : `LAST RUN · ${fmtDayDate(data.date)}`,
            bg: "var(--under)",
            ink: "var(--under-ink)",
          }
        : { text: `SEASON ${currentSeason}`, bg: "var(--accent)", ink: "var(--bg)" };

  const rec = data.season_record ?? null;
  // Last night: the season record when the board carries one, else the graded history the page already has
  const lg = summary.lastGraded;
  const lastNight: NightRecord | null =
    rec?.last_night ??
    (lg
      ? {
          date: lg.date,
          hits: lg.hits,
          misses: lg.misses,
          units: lg.units ?? 0,
          rate: lg.total_picks > 0 ? lg.hits / lg.total_picks : null,
          record: `${lg.hits}–${lg.misses}`,
        }
      : null);
  const kpis = [
    {
      label: "PLAYS",
      value: boardState === "last-season" ? "—" : String(boardPicks.length),
      sub: boardState === "last-season" ? "no board yet" : "graded A or better · best first",
      color: "var(--text)",
    },
    {
      label: "LAST NIGHT",
      value: lastNight ? lastNight.record : "—",
      sub: lastNight
        ? `${lastNight.rate != null ? (lastNight.rate * 100).toFixed(1) : "—"}% · ${fmtUnits(lastNight.units)} at the prices · ${fmtDate(lastNight.date)}`
        : "no grades yet",
      color: lastNight ? unitsColor(lastNight.units) : "var(--text)",
    },
    {
      label: "SEASON",
      value: summary.totalPicks > 0 ? `${summary.hits}–${summary.misses}` : "—",
      sub: hasThisSeason
        ? `${summary.rate}% · ${fmtUnits(summary.allUnits)} flat 1u · ${summary.gradedDays} ${summary.gradedDays === 1 ? "night" : "nights"}`
        : "no grades yet",
      color: hasThisSeason ? unitsColor(summary.allUnits) : "var(--text)",
    },
    {
      label: "DAYS",
      value: summary.gradedDays > 0 ? String(summary.gradedDays) : "—",
      sub: "graded this season",
      color: "var(--text)",
    },
  ];
  const working = positives(rec, hasLastSeason ? { season: lastSeason, summary: lastSummary } : null);

  return (
    <main className="flex flex-col">
      {/* Nav */}
      <div className="flex items-center gap-4 px-6 lg:px-16 py-5 border-b border-[var(--border-soft)]">
        <BallLogo size={30} ink="var(--bg)" />
        <div className="font-display text-2xl tracking-widest hidden sm:block">PROP MODEL</div>
        <span className="font-display text-base tracking-widest bg-[var(--card)] border border-[var(--border)] px-3 py-1">
          {currentSeason}
        </span>
        <div className="ml-auto flex items-center gap-4 sm:gap-7">
          <a
            href={DASHBOARD_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[13px] font-semibold tracking-wider text-[var(--accent)]"
          >
            DASHBOARD
          </a>
          <a
            href={GITHUB_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[13px] font-semibold tracking-wider text-[var(--accent)]"
          >
            CODE
          </a>
        </div>
      </div>

      {/* Verification strip: board date, generation time, viewer date */}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-1 px-6 lg:px-16 py-2 bg-[var(--bg-deep)] border-b border-[var(--border-soft)] font-mono text-[11px] tracking-wider text-[var(--text-faint)]">
        <span>
          BOARD <span className="text-[var(--text-muted)]">{fmtLongDate(data.date)}</span> · SEASON{" "}
          <span className="text-[var(--text-muted)]">{boardSeason}</span>
        </span>
        {data.stats_season && data.stats_season !== boardSeason && (
          <span title={data.stats_season_reason ?? ""}>
            STATS <span className="text-[var(--text-muted)]">{data.stats_season}</span> · EARLY SEASON
          </span>
        )}
        <span>
          GENERATED <span className="text-[var(--text-muted)]">{runTime}</span>
        </span>
        {data.run_mode === "fill-holds" && (
          <span title="Afternoon re-check: every published pick was kept as it was (withdrawn only if the player was ruled OUT); everything else was re-priced and new picks filled the room the caps left.">
            LINES LOCKED <span className="text-[var(--text-muted)]">{data.lines_locked ?? 0} FROM THE MORNING BOARD</span>
          </span>
        )}
        <span>
          VIEWED <span className="text-[var(--text-muted)]">{fmtLongDate(today)}</span>
        </span>
      </div>

      {/* Hero */}
      <div className="hardwood relative overflow-hidden border-b-[6px] border-[var(--border-strong)]">
        <div
          className="absolute inset-0"
          style={{
            background:
              "linear-gradient(180deg, rgba(23,16,9,0.45) 0%, rgba(23,16,9,0.15) 45%, rgba(23,16,9,0.55) 100%)",
          }}
        />
        <svg
          width="760"
          height="760"
          viewBox="0 0 760 760"
          fill="none"
          aria-hidden="true"
          className="absolute opacity-50 -top-80 -right-44 pointer-events-none"
        >
          <circle cx="380" cy="380" r="330" stroke="#F2E8D8" strokeWidth="10" fill="none" />
          <circle cx="380" cy="380" r="110" stroke="#F2E8D8" strokeWidth="10" fill="none" />
          <path d="M50 380 H710" stroke="#F2E8D8" strokeWidth="10" />
        </svg>
        <div className="relative flex flex-col gap-5 px-6 lg:px-16 py-20 lg:py-24 max-w-4xl">
          <div className="flex items-center gap-2.5">
            <span className="bg-[var(--bg)] text-[var(--text)] text-xs font-bold tracking-[3px] px-3.5 py-1.5">
              DAILY MODEL
            </span>
            <span
              className="text-xs font-bold tracking-[3px] px-3.5 py-1.5"
              style={{ background: heroBadge.bg, color: heroBadge.ink }}
            >
              {heroBadge.text}
            </span>
          </div>
          <h1
            className="font-display text-7xl sm:text-8xl lg:text-9xl leading-[0.9] tracking-wide text-[var(--text-bright)]"
            style={{ textShadow: "0 4px 0 rgba(23,16,9,0.35)" }}
          >
            {boardState === "last-season" ? "NEW SEASON." : "DAILY PICKS:"}
          </h1>
          <div className="text-lg sm:text-xl font-semibold" style={{ textShadow: "0 1px 0 rgba(23,16,9,0.4)" }}>
            {boardState === "live" && `${data.candidates_analyzed} props scanned. ${boardPicks.length} on the board.`}
            {boardState === "upcoming" &&
              `${noGamesToday ? "No NBA games today. " : ""}Tomorrow's board, posted the night before: ${boardPicks.length} on it. Rebuilt about 9 AM ET and re-checked through the afternoon.`}
            {boardState === "stale" &&
              (noGamesToday
                ? `No NBA games today, so there is no new board. This one is from ${fmtDayDate(data.date)}. The next posts the night before the next game day (about 10:30 PM ET).`
                : `Board from ${fmtDayDate(data.date)}. The next board posts the night before each game day (about 10:30 PM ET).`)}
            {boardState === "last-season" &&
              `${currentSeason} picks post the morning of each game day. Last season's record is archived below.`}
          </div>
          {boardState !== "last-season" && <CalibrationWarning rec={rec} market={data.model_version === "market-2"} />}
          <div className="flex items-center gap-4 mt-2">
            <a
              href="#board"
              className="font-display inline-flex items-center gap-2.5 bg-[var(--bg)] text-[var(--text)] text-xl tracking-widest px-7 py-3.5"
            >
              SEE THE BOARD
              <ArrowIcon size={18} />
            </a>
            <div className="hidden sm:block text-[13px] font-semibold tracking-wider opacity-85">
              FREE. EVERY GAME DAY.
            </div>
          </div>
        </div>
      </div>

      {/* What's new: the rebuilt model */}
      {boardState !== "last-season" && data.model_version === "market-2" && <WhatsNew hasScorecard={!!data.scorecard?.market} />}

      {/* Where it's ahead: the positives, every one with its sample size */}
      {boardState !== "last-season" && <WhatsWorking rec={rec} items={working} />}

      {/* KPI row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-5 px-6 lg:px-16 pt-10 pb-2">
        {kpis.map((t) => (
          <div
            key={t.label}
            className="bg-[var(--card)] border border-[var(--border)] border-t-[3px] border-t-[var(--accent)] px-6 py-5 flex flex-col gap-1.5"
          >
            <div className="text-xs font-bold tracking-[3px] text-[var(--text-muted)]">{t.label}</div>
            <div className="text-4xl font-bold leading-none" style={{ color: t.color }}>
              {t.value}
            </div>
            <div className="text-xs text-[var(--text-faint)]">{t.sub}</div>
          </div>
        ))}
      </div>

      {/* The Board */}
      <div id="board" className="flex flex-col gap-7 px-6 lg:px-16 pt-16 pb-6">
        <SectionHead
          title="THE BOARD"
          tag={
            boardState === "last-season"
              ? `SEASON ${currentSeason} · NOT STARTED`
              : `${fmtDayDate(data.date)} · ${currentSeason}`
          }
        />
        {boardState !== "last-season" && (pausedStats.length > 0 || capsLine) && (
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1 -mt-3 text-[12px] font-semibold tracking-wider text-[var(--text-muted)]">
            {pausedStats.length > 0 && (
              <span
                className="px-2 py-0.5 border border-[var(--under)] text-[var(--under)] whitespace-nowrap"
                title="Evaluated and listed below the board, never published, until the stat earns its place back"
              >
                PAUSED: {pausedStats.map((s) => statLabel(s)).join(", ")}
              </span>
            )}
            {capsLine && (
              <span title="Board caps: the strongest edges first; the rest are listed under the board">{capsLine}</span>
            )}
          </div>
        )}
        {boardState === "last-season" ? (
          <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_380px] gap-6">
            <EmptyState
              title="FIRST TIP-OFF PENDING."
              body={`The ${currentSeason} board fills in the morning of the first game day.`}
            />
            <ArchivedBoard picks={archivedPicks} date={data.date} season={boardSeason} />
          </div>
        ) : boardPicks.length === 0 ? (
          <EmptyState
            title="NO PLAYS TONIGHT."
            body="Nothing cleared the bar today. Passing is a position."
          />
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {marketBoard && boardPicks.some((p) => (p.checks ?? []).some((c) => c.score != null)) && (
              <div className="lg:col-span-2">
                <CheckLegend />
              </div>
            )}
            {boardPicks.map((p, i) => {
              const seg = rec?.segments?.[`grade:${p.grade}`];
              return (
                <Fragment key={`${p.player_name}-${p.stat}-${p.edge.toLowerCase()}`}>
                  {(i === 0 || boardPicks[i - 1].grade !== p.grade) && (
                    <div className="lg:col-span-2 flex flex-wrap items-center gap-x-4 gap-y-1 pt-2">
                      <GradeBadge grade={p.grade} />
                      <div className="text-[12px] font-bold tracking-wider text-[var(--text-muted)] min-w-0 flex-1 basis-[240px]">
                        {boardPicks.filter((q) => q.grade === p.grade).length} {boardPicks.filter((q) => q.grade === p.grade).length === 1 ? "PLAY" : "PLAYS"}
                        {marketBoard && GRADE_NOTE[p.grade] ? ` · ${GRADE_NOTE[p.grade]}` : " · BEST FIRST"}
                        {seg && seg.n > 0 && (
                          <span className="font-semibold text-[var(--text-faint)]">
                            {" "}· THIS SEASON {seg.record} · {fmtUnits(seg.units)}
                          </span>
                        )}
                      </div>
                      {i === 0 && (
                        <div className="text-[11px] text-[var(--text-faint)]">
                          {edgeBoard
                            ? "RANKED BY EDGE OVER THE MARKET"
                            : learnerActive
                              ? "RANKED BY EXPECTED VALUE AT THE PRICE"
                              : "RANKED BY HIT RATE VS THE LINE, THEN CONDITIONS MET"}
                        </div>
                      )}
                    </div>
                  )}
                  <PickCard pick={p} hrThreshold={hrThreshold} mode={data.learning?.mode} rank={i + 1} />
                </Fragment>
              );
            })}
          </div>
        )}
        {boardState !== "last-season" && <OnHoldPanel picks={deduplicatePicks(data.on_hold ?? [])} />}
        {boardState !== "last-season" && <DemotedPanel picks={deduplicatePicks(data.demoted ?? [])} />}
        {boardState !== "last-season" && (
          <CompactPanel
            title="BELOW THE CAP"
            tag="GRADED PLAYS THE BOARD CAPS DROPPED · BEST FIRST"
            picks={deduplicatePicks(data.capped ?? [])}
            prefix="cap"
            note={(p) => p.cap_note ?? "capped"}
          />
        )}
        {boardState !== "last-season" && (
          <CompactPanel
            title="PAUSED"
            tag={`A-GRADE EDGES IN A PAUSED STAT${pausedStats.length ? ` (${pausedStats.map((s) => statLabel(s)).join(", ")})` : ""} · SHOWN, NEVER PUBLISHED`}
            picks={deduplicatePicks(data.paused ?? [])}
            prefix="paused"
            note={(p) => `${statLabel(p.stat)} paused`}
          />
        )}
      </div>

      {/* The Film Room: what the model learned from its own results */}
      {data.learning && (
        <div className="flex flex-col gap-7 px-6 lg:px-16 pt-16 pb-6">
          <SectionHead title="THE FILM ROOM" tag="LEARNS FROM EVERY PICK" />
          <FilmRoom learning={data.learning} />
        </div>
      )}

      {/* The Scorecard: every check against the price */}
      {data.scorecard?.market && boardState !== "last-season" && (
        <div id="scorecard" className="flex flex-col gap-7 px-6 lg:px-16 pt-16 pb-6">
          <SectionHead title="THE SCORECARD" tag="EVERY CHECK. AGAINST THE PRICE." />
          <ScorecardPanel card={data.scorecard} />
          <WeightsPanel card={data.scorecard} />
        </div>
      )}

      {/* The Receipts */}
      <div className="flex flex-col gap-7 px-6 lg:px-16 pt-16 pb-6">
        <SectionHead title="THE RECEIPTS" tag={`SEASON ${currentSeason} · EVERY PICK. GRADED.`} />
        <div className={`grid grid-cols-1 gap-6 ${hasLastSeason ? "lg:grid-cols-[minmax(0,1fr)_340px]" : ""}`}>
          <div className="min-w-0">
            {hasThisSeason ? (
              <Receipts summary={summary} results={thisSeasonResults} clv={rec?.clv ?? null} />
            ) : (
              <EmptyState
                title="NO GRADES YET THIS SEASON."
                body="Picks are graded the morning after each game day. The first receipts land after opening night."
              />
            )}
          </div>
          {hasLastSeason && (
            <LastSeasonPanel season={lastSeason} summary={lastSummary} results={lastSeasonResults} />
          )}
        </div>
        <a
          href={DASHBOARD_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="self-start font-display inline-flex items-center gap-2.5 bg-[var(--card)] border border-[var(--border)] text-[var(--text)] text-lg tracking-widest px-6 py-3"
        >
          FULL DASHBOARD ON TABLEAU
          <ArrowIcon size={16} />
        </a>
      </div>

      {/* The System */}
      <div id="system" className="flex flex-col gap-7 px-6 lg:px-16 pt-16 pb-10">
        <SectionHead title="THE SYSTEM" tag="NO GUESSWORK" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-5">
          {systemSteps.map((s) => (
            <div key={s.n} className="bg-[var(--card)] border border-[var(--border)] p-6 flex flex-col gap-3">
              <div className="font-display text-4xl text-[var(--wood)] leading-none">{s.n}</div>
              <div className="font-display text-2xl tracking-wide leading-none">{s.title}</div>
              <div className="text-[13px] leading-relaxed text-[var(--text-muted)]">{s.body}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Footer */}
      <div className="flex items-center gap-4 px-6 lg:px-16 py-7 border-t border-[var(--border-soft)] bg-[var(--bg-deep)]">
        <BallLogo size={20} ink="var(--bg-deep)" />
        <div className="text-xs text-[var(--text-faint)]">
          Runs every game day · Lines via The Odds API: sportsbooks first, DFS apps as backup
          {edgeBoard ? " · Every pick scored against the closing line" : ""} · Not financial advice
        </div>
        <a
          href={GITHUB_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="ml-auto text-xs font-semibold tracking-wider text-[var(--text-muted)]"
        >
          GITHUB
        </a>
      </div>
    </main>
  );
}
