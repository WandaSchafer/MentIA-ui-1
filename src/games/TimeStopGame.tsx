import React, { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "../ui";
import { useSound } from "../hooks/useSound";
import { GameProps, num, seededRandom } from "./common";
import { RoundDots } from "./PhaseBanner";

/** Error que cuenta como perfecto: compensa la demora de la pantalla y del toque. */
export const GRACE_SECONDS = 0.05;
/** Si no frena, el intento se cierra solo un rato después del objetivo. */
const OVERTIME_SECONDS = 3;
/** El botón siguiente aparece donde estaba «Frenar»: un doble toque no tiene que saltearse el resultado. */
const LOCK_MS = 450;

/** Puntaje de un intento, de 0 a 1: baja parejo con el error y llega a 0 en `tolerance`. */
export function stopScore(elapsed: number, target: number, tolerance: number): number {
  const error = Math.max(0, Math.abs(elapsed - target) - GRACE_SECONDS);
  return Math.max(0, 1 - error / tolerance);
}

/** Objetivo de cada intento: siempre el mismo o, con `varied`, uno de `pool` sin repetir el anterior. */
export function stopTargets(seed: number, attempts: number, fixed: number, varied: boolean, pool: number[]): number[] {
  if (!varied || pool.length < 2) return Array.from({ length: attempts }, () => fixed);
  const random = seededRandom(seed);
  const targets: number[] = [];
  while (targets.length < attempts) {
    const bag = random.shuffle(pool);
    if (bag[0] === targets[targets.length - 1]) bag.push(bag.shift()!);
    targets.push(...bag);
  }
  return targets.slice(0, attempts);
}

export const seconds = (value: number, digits = 2) => value.toFixed(digits).replace(".", ",");

function verdict(elapsed: number, target: number): string {
  const diff = elapsed - target;
  if (Math.abs(diff) <= GRACE_SECONDS) return "¡Justo!";
  return diff > 0 ? `Te pasaste por ${seconds(diff)} s` : `Te faltaron ${seconds(-diff)} s`;
}

/**
 * Rueda que se carga: se completa justo en el objetivo y, si se pasa, empieza una segunda vuelta en otro color.
 * Sin `value` (reloj tapado) queda vacía y quieta, para no dar ninguna pista de cuánto falta.
 */
function StopWheel({ value, target }: { value: number | null; target: number }) {
  const lap = value == null ? 0 : Math.min(1, value / target);
  const over = value == null ? 0 : Math.min(1, Math.max(0, value / target - 1));
  const arc = (part: number) => ({ pathLength: 100, strokeDasharray: `${part * 100} 100` });
  return (
    <svg className="stop-wheel" viewBox="0 0 100 100" aria-hidden="true" data-covered={value == null || undefined}>
      <circle className="stop-wheel-track" cx="50" cy="50" r="44" />
      {lap > 0 && <circle className="stop-wheel-fill" cx="50" cy="50" r="44" {...arc(lap)} />}
      {over > 0 && <circle className="stop-wheel-over" cx="50" cy="50" r="44" {...arc(over)} />}
    </svg>
  );
}

/**
 * Frená justo (TIME_STOP): una rueda se carga y hay que frenarla cuando se completa, en el segundo pedido. Con más nivel se tapa y
 * después el objetivo cambia en cada intento. Mide con el reloj del navegador (milésimas), no con los ticks de 0,1 s
 * de los otros juegos. Una pausa en medio de un intento lo reinicia.
 */
export function TimeStopGame({ item, paused, onDone, supervised = false }: GameProps) {
  const attempts = Math.max(1, num(item.params.attempts, 5));
  const tolerance = Math.max(0.1, num(item.params.toleranceSeconds, 1));
  const hideClock = item.params.hideClock === true;
  const visibleSeconds = num(item.params.visibleSeconds, 3);
  const targets = useMemo(() => {
    const raw = item.content.variedTargets;
    const pool = Array.isArray(raw) ? raw.filter((v): v is number => typeof v === "number" && v > 0) : [];
    return stopTargets(item.seed, attempts, num(item.content.targetSeconds, 7), item.params.varied === true, pool);
  }, [item, attempts]);
  const { tone } = useSound(supervised);

  const [index, setIndex] = useState(0);
  const [phase, setPhase] = useState<"ready" | "running" | "result">("ready");
  const [elapsed, setElapsed] = useState(0);
  const [restarted, setRestarted] = useState(false);
  const [locked, setLocked] = useState(false);
  const startedAt = useRef(0);
  const results = useRef<number[]>([]);
  const target = targets[index];

  function start() {
    startedAt.current = performance.now();
    setElapsed(0);
    setRestarted(false);
    setPhase("running");
  }

  function stop() {
    if (phase !== "running" || results.current.length > index) return;
    const value = Math.min((performance.now() - startedAt.current) / 1000, target + OVERTIME_SECONDS);
    results.current.push(value);
    setElapsed(value);
    setLocked(true);
    setPhase("result");
    tone(Math.abs(value - target) <= GRACE_SECONDS ? "success" : "tap");
  }
  const stopRef = useRef(stop);
  stopRef.current = stop;

  useEffect(() => {
    if (phase !== "running") return;
    if (paused) {
      setPhase("ready");
      setElapsed(0);
      setRestarted(true);
      return;
    }
    let frame = requestAnimationFrame(function draw() {
      const value = (performance.now() - startedAt.current) / 1000;
      if (value >= target + OVERTIME_SECONDS) { stopRef.current(); return; }
      setElapsed(value);
      frame = requestAnimationFrame(draw);
    });
    return () => cancelAnimationFrame(frame);
  }, [phase, paused, target]);

  useEffect(() => {
    if (!locked) return;
    const timer = setTimeout(() => setLocked(false), LOCK_MS);
    return () => clearTimeout(timer);
  }, [locked]);

  function next() {
    if (index + 1 < attempts) { setIndex(index + 1); start(); return; }
    const errors = results.current.map((value, i) => Math.abs(value - targets[i]));
    const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;
    const accuracy = mean(results.current.map((value, i) => stopScore(value, targets[i], tolerance)));
    onDone({
      isCorrect: accuracy >= 0.8,
      accuracy,
      responseTimeMs: Math.round(mean(results.current) * 1000),
      metrics: {
        attempts,
        perfect: errors.filter((e) => e <= GRACE_SECONDS).length,
        meanErrorMs: Math.round(mean(errors) * 1000),
      },
    });
  }

  const covered = phase === "running" && hideClock && elapsed >= visibleSeconds;
  return (
    <div className="phase-stage stop-game">
      <RoundDots total={attempts} current={index} label={`Intento ${index + 1} de ${attempts}`} />
      <p className="game-prompt">Intento {index + 1} de {attempts}. <strong>Frená en {target} segundos.</strong></p>
      <div className="stop-stage" data-phase={phase} data-covered={covered || undefined}>
        <StopWheel value={covered ? null : elapsed} target={target} />
        {/* El reloj no se anuncia a los lectores de pantalla: cambia en cada cuadro. */}
        <span className="stop-reading">
          <span className="stop-clock" aria-hidden="true">{covered ? "?" : seconds(elapsed)}</span>
          <span className="stop-target">{covered ? "Seguí contando" : `Objetivo ${seconds(target)}`}</span>
        </span>
      </div>
      <p className="stop-verdict" role="status">
        {phase === "result" ? verdict(elapsed, target)
          : phase === "ready" && restarted ? "Pausaste el juego: este intento empieza de nuevo."
          : phase === "ready" && hideClock ? `La rueda se tapa a los ${visibleSeconds} segundos.` : ""}
      </p>
      {phase === "ready" && <Button key="start" block disabled={paused} onClick={start}>Arrancar</Button>}
      {phase === "running" && (
        // Frena al apoyar el dedo, no al levantarlo. El teclado también frena al apretar.
        <button key="stop" type="button" className="stop-button" autoFocus disabled={paused}
          onPointerDown={(e) => { if (e.button === 0) stop(); }}
          onKeyDown={(e) => { if ((e.key === " " || e.key === "Enter") && !e.repeat) { e.preventDefault(); stop(); } }}
          onClick={(e) => { if (e.detail === 0) stop(); }}>
          Frenar
        </button>
      )}
      {phase === "result" && (
        <Button key="next" block disabled={paused || locked} onClick={next}>
          {index + 1 < attempts ? "Siguiente intento" : "Ver resultado"}
        </Button>
      )}
    </div>
  );
}
