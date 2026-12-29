import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useSound } from "../hooks/useSound";
import { GameProps, num, pickAvoiding, seededRandom } from "./common";

/** Pisos para que siga siendo jugable aunque el ritmo de la persona acorte los tiempos. */
const MIN_LIT_MS = 350;
const MIN_GAP_MS = 200;
/** Con dos luces hay más tiempo, pero menos del doble. */
const DOUBLE_FACTOR = 1.6;
/** Un toque que llega apenas tarde ya cuenta como luz perdida: no se castiga además como toque de más. */
const LATE_MS = 250;

export interface LightStep { cells: number[]; gapMs: number }

/** Pasos del juego hasta completar `lights` luces: sin repetir la casilla anterior y con pausas desparejas. */
export function lightSteps(seed: number, size: number, lights: number, doubleRatio: number, gapMs: number): LightStep[] {
  const random = seededRandom(seed);
  const all = Array.from({ length: size * size }, (_, i) => i);
  const steps: LightStep[] = [];
  let previous: number[] = [];
  for (let left = lights; left > 0;) {
    const cells = [pickAvoiding(random, all, previous)];
    if (left > 1 && random.next() < doubleRatio) cells.push(pickAvoiding(random, all, [...previous, ...cells]));
    steps.push({ cells, gapMs: Math.round(gapMs * (0.6 + 0.8 * random.next())) });
    previous = cells;
    left -= cells.length;
  }
  return steps;
}

/**
 * Tocá la luz (TAP_LIGHT): se enciende un cuadrado y hay que tocarlo antes de que se apague. Cuenta el momento en que
 * se apoya el dedo. Una pausa con una luz encendida la vuelve a mostrar al seguir.
 */
export function TapLightGame({ item, paused, onDone, supervised = false }: GameProps) {
  const size = Math.max(2, num(item.params.gridSize, 3));
  const lights = Math.max(1, num(item.params.lights, 20));
  const litMs = Math.max(MIN_LIT_MS, num(item.params.litMs, 1200));
  const gapMs = Math.max(MIN_GAP_MS, num(item.params.gapMs, 450));
  const symbol = typeof item.content.symbol === "string" ? item.content.symbol : "⭐";
  const steps = useMemo(
    () => lightSteps(item.seed, size, lights, num(item.params.doubleRatio, 0), gapMs),
    [item, size, lights, gapMs],
  );
  const { tone } = useSound(supervised);

  const [step, setStep] = useState(0);
  const [lit, setLit] = useState<number[]>([]);
  const [mark, setMark] = useState<{ cell: number; kind: "hit" | "bad"; id: number } | null>(null);
  const [caught, setCaught] = useState(0);
  const pending = useRef<number[]>(steps[0].cells);
  const litAt = useRef(0);
  const closed = useRef<{ cells: number[]; at: number }>({ cells: [], at: -Infinity });
  const stats = useRef({ hits: 0, misses: 0, falseAlarms: 0, times: [] as number[] });
  const finished = step >= steps.length;
  const showing = lit.length > 0;
  const report = useRef(onDone);
  report.current = onDone;

  function advance() {
    closed.current = { cells: steps[step].cells, at: performance.now() };
    pending.current = steps[step + 1]?.cells ?? [];
    setLit([]);
    setStep(step + 1);
  }
  const advanceRef = useRef(advance);
  advanceRef.current = advance;

  // Espera y enciende. En pausa se apaga; al seguir vuelve la espera y se encienden las que faltaban.
  useEffect(() => {
    if (finished) return;
    if (paused) { setLit([]); return; }
    if (showing) return;
    const timer = setTimeout(() => setLit(pending.current), steps[step].gapMs + (step === 0 ? 500 : 0));
    return () => clearTimeout(timer);
  }, [step, steps, showing, paused, finished]);

  // El tiempo de la luz corre desde que se dibuja, y no se reinicia al acertar la primera de dos.
  useLayoutEffect(() => {
    if (!showing || paused) return;
    litAt.current = performance.now();
    const ms = pending.current.length > 1 ? litMs * DOUBLE_FACTOR : litMs;
    const timer = setTimeout(() => {
      stats.current.misses += pending.current.length;
      advanceRef.current();
    }, ms);
    return () => clearTimeout(timer);
  }, [showing, paused, litMs]);

  useEffect(() => {
    if (!finished) return;
    const { hits, misses, falseAlarms, times } = stats.current;
    const accuracy = Math.max(0, (hits - falseAlarms) / (hits + misses));
    report.current({
      isCorrect: accuracy >= 0.8,
      accuracy,
      responseTimeMs: Math.round(times.length ? times.reduce((a, b) => a + b, 0) / times.length : litMs),
      metrics: { hits, misses, falseAlarms },
    });
  }, [finished, litMs]);

  function tap(cell: number) {
    if (paused || finished) return;
    const now = performance.now();
    if (showing && pending.current.includes(cell)) {
      stats.current.hits++;
      stats.current.times.push(now - litAt.current);
      litAt.current = now;
      pending.current = pending.current.filter((c) => c !== cell);
      setCaught((n) => n + 1);
      setMark({ cell, kind: "hit", id: now });
      tone("tap");
      if (pending.current.length) setLit(pending.current);
      else advance();
      return;
    }
    // La otra luz de un par ya tocada, o una que se apagó recién.
    if (showing && steps[step].cells.includes(cell)) return;
    if (closed.current.cells.includes(cell) && now - closed.current.at < LATE_MS) return;
    stats.current.falseAlarms++;
    setMark({ cell, kind: "bad", id: now });
  }

  if (finished) return null;
  const seen = steps.slice(0, step).reduce((n, s) => n + s.cells.length, 0);
  return (
    <div className="phase-stage">
      <div className="flex items-center justify-between text-sm">
        <span className="game-prompt text-left"><strong>Tocá la luz antes de que se apague.</strong></span>
        <span className="game-timer whitespace-nowrap shrink-0" aria-label="Luces atrapadas">{symbol} {caught}</span>
      </div>
      <div className="speed-progress" aria-hidden="true"><span style={{ width: `${(100 * seen) / lights}%` }} /></div>
      <div className="light-grid" style={{ gridTemplateColumns: `repeat(${size}, minmax(0, 1fr))` }} aria-label="Tabla de luces">
        {Array.from({ length: size * size }, (_, i) => {
          const on = lit.includes(i);
          const marked = mark?.cell === i ? mark : null;
          return (
            <button key={i} type="button" className="light-cell" disabled={paused}
              aria-label={on ? `Cuadrado ${i + 1}, encendido` : `Cuadrado ${i + 1}`} data-on={on || undefined}
              onPointerDown={(e) => { if (e.button === 0) tap(i); }}
              onClick={(e) => { if (e.detail === 0) tap(i); }}>
              {on && <span aria-hidden="true">{symbol}</span>}
              {!on && marked && <span key={marked.id} className="light-mark" data-kind={marked.kind} aria-hidden="true" />}
            </button>
          );
        })}
      </div>
    </div>
  );
}
