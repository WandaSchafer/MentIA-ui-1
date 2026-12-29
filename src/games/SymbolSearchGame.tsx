import React, { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "../ui";
import { useSound } from "../hooks/useSound";
import { GameProps, num, seededRandom, strings, TICK_MS, useActiveClock, useCountdown } from "./common";

/** Grilla de la búsqueda: `targets` casillas con el objetivo y el resto con distractores, siempre igual para un seed. */
export function searchGrid(seed: number, size: number, targets: number, target: string, distractors: string[], rows = size) {
  const random = seededRandom(seed);
  const cells = size * rows;
  const count = Math.max(1, Math.min(targets, cells - 1));
  const pool = distractors.filter((s) => s !== target);
  const others = pool.length ? pool : ["·"];
  const positions = new Set(random.shuffle(Array.from({ length: cells }, (_, i) => i)).slice(0, count));
  return Array.from({ length: cells }, (_, i) => (positions.has(i) ? target : random.pick(others)));
}

interface Phase { target: string; grid: string[] }

function lookalikesOf(value: unknown, target: string): string[] {
  if (!value || typeof value !== "object") return [];
  return strings((value as Record<string, unknown>)[target]);
}

/**
 * Las consignas de una partida (E2-26). Cada una tiene su objetivo y su grilla. Los objetivos de las otras consignas
 * entran como distractores, así hay que soltar la regla anterior; con `similar`, también los parecidos al objetivo.
 * Con `distractorKinds` se limita cuántos símbolos distintos de distractor hay.
 */
export function huntPhases(item: GameProps["item"], cols: number, rows: number): Phase[] {
  const phases = Math.max(1, Math.floor(num(item.params.phases, 1)));
  const fallback = typeof item.content.target === "string" && item.content.target ? item.content.target : "★";
  const listed = strings(item.content.targets);
  const targets = listed.length ? listed : [fallback];
  const symbols = strings(item.content.symbols).filter((s) => !targets.includes(s));
  const kinds = num(item.params.distractorKinds, 0);
  const similar = item.params.similar === true;
  const count = num(item.params.targets, 3);
  if (phases === 1 && !listed.length && !kinds && !similar) {
    // Partida de siempre: misma grilla que antes para el mismo seed.
    return [{ target: fallback, grid: searchGrid(item.seed, cols, count, fallback, strings(item.content.symbols), rows) }];
  }
  return Array.from({ length: phases }, (_, i) => {
    const target = targets[i % targets.length];
    const random = seededRandom(item.seed + i * 7919);
    const rivals = phases > 1 ? targets.filter((t) => t !== target) : [];
    const alike = similar ? lookalikesOf(item.content.lookalikes, target) : [];
    const rest = random.shuffle(symbols.filter((s) => !alike.includes(s)));
    // Primero los que más confunden (parecidos y objetivos de otras consignas), después el resto hasta completar.
    let pool = [...alike, ...rivals, ...rest];
    if (kinds > 0) pool = pool.slice(0, Math.max(kinds, alike.length + rivals.length));
    return { target, grid: searchGrid(item.seed + i * 7919, cols, count, target, pool, rows) };
  });
}

/**
 * Caza de símbolos (SYMBOL_SEARCH): hay que tocar todas las veces que aparece el símbolo pedido. La consigna puede
 * cambiar (`phases`): al cambiar hay una pausa con aviso y una grilla nueva. Con tiempo, cada consigna tiene su parte
 * del tiempo y cada error puede restar (`penaltyMs`); sin tiempo (`timed: false`), se termina con «Listo».
 */
export function SymbolSearchGame({ item, paused, onDone, supervised = false }: GameProps) {
  const square = Math.max(3, Math.min(8, num(item.params.gridSize, 4)));
  const cols = Math.max(2, Math.min(8, num(item.params.gridCols, square)));
  const rows = Math.max(2, Math.min(8, num(item.params.gridRows, square)));
  const timed = item.params.timed !== false;
  const phases = useMemo(() => huntPhases(item, cols, rows), [item, cols, rows]);
  const phaseMs = num(item.params.timeLimitMs, 20000) / phases.length;
  const penaltyMs = num(item.params.penaltyMs, 0);
  const switchPauseMs = num(item.params.switchPauseMs, 1000);
  const names = useMemo(() => {
    const value = item.content.names;
    return value && typeof value === "object" ? value as Record<string, unknown> : {};
  }, [item]);
  const sound = useSound(supervised);

  const [phase, setPhase] = useState(0);
  const [switching, setSwitching] = useState(false);
  const [tapped, setTapped] = useState<Set<number>>(new Set());
  const [penalty, setPenalty] = useState(0);
  const totals = useRef({ hits: 0, misses: 0, falseAlarms: 0, targets: 0, elapsed: 0 });
  const finished = useRef(false);
  const ended = useRef(-1);
  const current = phases[phase];
  const goal = current.grid.filter((s) => s === current.target).length;
  const running = !finished.current && !switching;
  const clock = useActiveClock(running, paused);
  const remaining = useCountdown(phaseMs, timed && running, paused, () => endPhase(tapped), phase);
  const left = Math.max(0, remaining - penalty);

  const nameOf = (symbol: string) => (typeof names[symbol] === "string" ? names[symbol] as string : null);

  useEffect(() => {
    if (timed && running && left <= 0 && remaining > 0) endPhase(tapped);
  });
  useEffect(() => () => sound.stop(), [sound.stop]);

  function endPhase(marks: Set<number>) {
    if (finished.current || ended.current === phase) return;
    ended.current = phase;
    const hits = [...marks].filter((i) => current.grid[i] === current.target).length;
    const t = totals.current;
    t.hits += hits;
    t.falseAlarms += marks.size - hits;
    t.misses += goal - hits;
    t.targets += goal;
    t.elapsed += clock.current;
    clock.current = 0;
    if (phase + 1 < phases.length) {
      const next = phases[phase + 1].target;
      setSwitching(true);
      sound.tone("notice");
      const name = nameOf(next);
      void sound.say(`Cambió la consigna. Ahora buscá: ${name ?? next}.`);
      window.setTimeout(() => {
        setTapped(new Set());
        setPenalty(0);
        setPhase(phase + 1);
        setSwitching(false);
      }, switchPauseMs);
      return;
    }
    finished.current = true;
    onDone({
      isCorrect: t.misses === 0 && t.falseAlarms === 0,
      accuracy: Math.max(0, (t.hits - t.falseAlarms) / Math.max(1, t.targets)),
      responseTimeMs: Math.round(t.elapsed / phases.length + TICK_MS),
      metrics: { hits: t.hits, misses: t.misses, falseAlarms: t.falseAlarms },
    });
  }

  function tap(index: number) {
    if (paused || switching || finished.current || tapped.has(index)) return;
    const next = new Set(tapped).add(index);
    setTapped(next);
    if (current.grid[index] !== current.target && penaltyMs > 0) setPenalty((p) => p + penaltyMs);
    // Al encontrar todos sin errores la consigna termina sola: no hace falta tocar «Listo».
    if ([...next].filter((i) => current.grid[i] === current.target).length === goal
      && [...next].every((i) => current.grid[i] === current.target)) endPhase(next);
  }

  const found = [...tapped].filter((i) => current.grid[i] === current.target).length;
  const targetName = nameOf(current.target);
  if (switching) {
    const next = phases[phase + 1]?.target ?? current.target;
    return (
      <div className="phase-stage search-switch" role="status" aria-live="assertive">
        <strong>¡Cambió la consigna!</strong>
        <span className="search-target" aria-hidden="true"><span>{next}</span></span>
        <span>Ahora buscá: {nameOf(next) ?? next}</span>
      </div>
    );
  }
  return (
    <div className="phase-stage">
      <div className="search-header">
        <span className="search-target" aria-label={`Buscá: ${targetName ?? current.target}`}><span aria-hidden="true">{current.target}</span></span>
        <div className="flex flex-col gap-1 min-w-0">
          <strong>{targetName ? `Buscá: ${targetName}` : `Tocá todos los ${current.target}`}</strong>
          <span className="text-sm text-secondary">
            Encontraste {found} de {goal}{phases.length > 1 ? ` · Consigna ${phase + 1} de ${phases.length}` : ""}
          </span>
        </div>
        {timed && <span className="game-timer ml-auto" aria-label="Tiempo restante">{Math.ceil(left / 1000)} s</span>}
      </div>
      <div className="search-grid" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
        data-size={Math.max(cols, rows)} data-large={supervised || undefined}>
        {current.grid.map((symbol, i) => {
          const mark = tapped.has(i) ? (symbol === current.target ? "hit" : "miss") : undefined;
          return (
            <button key={`${phase}-${i}`} className="search-cell" data-mark={mark} disabled={paused} onClick={() => tap(i)}
              aria-pressed={tapped.has(i)} aria-label={`Casilla ${i + 1}: ${symbol}`}>
              <span aria-hidden="true">{symbol}</span>
            </button>
          );
        })}
      </div>
      <Button variant="secondary" block disabled={paused} onClick={() => endPhase(tapped)}>Listo, no hay más</Button>
    </div>
  );
}
