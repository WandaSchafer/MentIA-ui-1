import React, { useEffect, useMemo, useState } from "react";
import { Button } from "../ui";
import { toneForIndex } from "../audio/sound";
import { useSound } from "../hooks/useSound";
import { GameProps, modifierOf, num, pickAvoiding, roundLimitMs, seededRandom, useActiveClock, useCountdown } from "./common";
import { PhaseBanner, PhaseStage } from "./PhaseBanner";
import { scoreSequence } from "./sequenceScore";

const GAP_MS = 250;

/**
 * Colores seguros para daltonismo (Okabe-Ito) y cada uno con su forma: nunca se distingue solo por el color.
 * `plural` se usa en la consigna del filtro («sin los naranjas»).
 */
export const SEQUENCE_COLORS = [
  { key: "orange", color: "#E69F00", shape: "▲", name: "naranja", plural: "naranjas" },
  { key: "sky", color: "#56B4E9", shape: "●", name: "celeste", plural: "celestes" },
  { key: "green", color: "#009E73", shape: "■", name: "verde", plural: "verdes" },
  { key: "yellow", color: "#F0E442", shape: "★", name: "amarillo", plural: "amarillos" },
] as const;

export interface SequenceStep { cell: number; color: number | null }
export interface PositionSequence {
  steps: SequenceStep[];
  /** Color a ignorar (índice de SEQUENCE_COLORS) o null si no hay filtro. */
  ignored: number | null;
  /** Lo que hay que tocar, ya sin los ignorados y en el orden de respuesta. */
  expected: number[];
}

/**
 * Arma la secuencia de posiciones (E2-27). Nunca repite una posición dos veces seguidas. Con `colored`, cada paso
 * tiene un color; con `ignoreCount` > 0, exactamente esa cantidad sale del color a ignorar (y nunca todos).
 */
export function positionSequence(seed: number, cells: number, length: number, colored: boolean, ignoreCount: number,
  reverse: boolean): PositionSequence {
  const random = seededRandom(seed);
  const pool = Array.from({ length: Math.max(2, cells) }, (_, i) => i);
  const picks: number[] = [];
  for (let i = 0; i < length; i++) picks.push(pickAvoiding(random, pool, [picks[i - 1]]));
  const ignore = colored ? Math.max(0, Math.min(ignoreCount, length - 1)) : 0;
  const ignored = ignore > 0 ? random.int(3) : null;
  const others = [0, 1, 2].filter((c) => c !== ignored);
  const ignoredSlots = new Set(random.shuffle(picks.map((_, i) => i)).slice(0, ignore));
  const steps = picks.map((cell, i): SequenceStep => ({
    cell,
    color: !colored ? null : ignoredSlots.has(i) ? ignored : ignored == null ? random.int(3) : random.pick(others),
  }));
  const kept = steps.filter((s) => ignored == null || s.color !== ignored).map((s) => s.cell);
  return { steps, ignored, expected: reverse ? [...kept].reverse() : kept };
}

/** Pregunta rápida que distrae entre mirar y responder: no suma ni resta. */
export function distractorQuestion(seed: number) {
  const random = seededRandom(seed * 7 + 3);
  const a = 2 + random.int(7);
  const b = 2 + random.int(7);
  const answer = a + b;
  const options = random.shuffle([answer, answer + 1 + random.int(2), Math.max(1, answer - 1 - random.int(2))]);
  return { text: `¿Cuánto es ${a} + ${b}?`, answer, options };
}

type Stage = "study" | "question" | "hold" | "answer";

/**
 * Secuencia inversa con posiciones (E2-27). `mode: "grid"`: se encienden casillas de una grilla y se tocan al revés.
 * `mode: "buttons"`: botones grandes, cada uno con su color, forma y tono, para el perfil supervisado. Opcionales:
 * pregunta que distrae antes de responder, filtro de color (se ignoran los de un color) y pausa antes de responder.
 * Espejo y contrarreloj funcionan igual que con símbolos.
 */
export function PositionSequenceGame({ item, paused, onDone, supervised = false }: GameProps) {
  const buttons = item.params.mode === "buttons";
  const size = Math.max(2, Math.min(6, num(item.params.gridSize, 3)));
  const cells = buttons ? Math.max(2, Math.min(6, num(item.params.buttons, 2))) : size * size;
  const length = Math.max(2, num(item.params.sequenceLength ?? item.params.length, 4));
  const displayMs = num(item.params.itemDisplayMs, 900);
  const holdMs = num(item.params.answerDelayMs, 0);
  const asks = item.params.distractorQuestion === true;
  const colored = !buttons && item.params.colored === true;
  const mirror = modifierOf(item) === "MIRROR";
  const reverse = (item.exerciseType === "REVERSE_SEQUENCE") !== mirror;
  const limit = roundLimitMs(item);
  const sequence = useMemo(
    () => positionSequence(item.seed, cells, length, colored, num(item.params.ignoreCount, 0), reverse),
    [item, cells, length, colored, reverse]);
  const question = useMemo(() => distractorQuestion(item.seed), [item]);
  const sound = useSound(supervised);
  const ignored = sequence.ignored != null ? SEQUENCE_COLORS[sequence.ignored] : null;
  const goal = sequence.expected.length;

  const [stage, setStage] = useState<Stage>("study");
  const [shown, setShown] = useState(0);
  const [answer, setAnswer] = useState<number[]>([]);
  const [replied, setReplied] = useState<number | null>(null);
  const answering = stage === "answer";
  const remaining = useCountdown(displayMs, stage === "study", paused, () => next(), shown);
  const held = useCountdown(holdMs, stage === "hold", paused, () => setStage("answer"), "pausa");
  const clock = useActiveClock(answering, paused);
  const left = useCountdown(limit ?? 0, answering && limit != null, paused, () => confirm(), "respuesta");

  function next() {
    if (shown + 1 < length) return setShown(shown + 1);
    setShown(length);
    setStage(asks ? "question" : holdMs > 0 ? "hold" : "answer");
  }

  // Cada paso suena con su tono (en botones, el tono es del botón: ayuda a recordar el orden).
  useEffect(() => {
    if (stage === "study" && !paused) sound.tone(toneForIndex(sequence.steps[shown]?.cell ?? 0), Math.min(400, displayMs / 2));
  }, [stage, shown]);
  useEffect(() => {
    if (answering && supervised) void sound.say(reverse ? "Tu turno. Tocalos al revés, empezando por el último." : "Tu turno. Tocalos en el mismo orden.");
  }, [answering]);
  useEffect(() => () => sound.stop(), [sound.stop]);

  function confirm() {
    const tokens = (list: number[]) => list.map((cell) => `c${cell}`);
    const { distance, accuracy, ...metrics } = scoreSequence(tokens(sequence.expected), tokens(answer));
    onDone({
      isCorrect: distance === 0,
      accuracy,
      responseTimeMs: clock.current,
      response: { sequence: tokens(answer) },
      metrics,
    });
  }

  function tap(cell: number) {
    if (!answering || paused || answer.length >= goal) return;
    if (buttons) sound.tone(toneForIndex(cell), 250);
    setAnswer((a) => [...a, cell]);
  }

  function reply(option: number) {
    setReplied(option);
    sound.tone(option === question.answer ? "success" : "notice");
    setTimeout(() => setStage(holdMs > 0 ? "hold" : "answer"), 600);
  }

  const visible = remaining > Math.min(GAP_MS, displayMs / 4);
  const step = stage === "study" && visible ? sequence.steps[shown] : null;
  const filterNote = ignored && (
    <p className="game-prompt reverse-filter" data-color={ignored.key}>
      Ignorá los <span className="reverse-swatch" style={{ background: ignored.color }} aria-hidden="true">{ignored.shape}</span> {ignored.plural}
    </p>
  );

  const board = (
    <div className={buttons ? "reverse-buttons" : "search-grid reverse-grid"} data-count={cells}
      style={buttons ? undefined : { gridTemplateColumns: `repeat(${size}, minmax(0, 1fr))` }}
      aria-label={buttons ? "Botones" : "Grilla"}>
      {Array.from({ length: cells }, (_, cell) => {
        const lit = step?.cell === cell;
        const palette = buttons ? SEQUENCE_COLORS[cell % SEQUENCE_COLORS.length]
          : lit && step?.color != null ? SEQUENCE_COLORS[step.color] : null;
        const label = buttons ? `Botón ${palette!.name}` : `Casilla ${Math.floor(cell / size) + 1}-${(cell % size) + 1}`;
        return (
          <button key={cell} type="button" className={buttons ? "reverse-button" : "search-cell reverse-cell"}
            data-lit={lit || undefined} disabled={!answering || paused || answer.length >= goal}
            style={palette ? { "--cell-color": palette.color } as React.CSSProperties : undefined}
            aria-label={lit ? `${label}, encendido` : label} onClick={() => tap(cell)}>
            {palette && (buttons || lit) ? <span aria-hidden="true">{palette.shape}</span> : null}
          </button>
        );
      })}
    </div>
  );

  if (stage === "study")
    return (
      <PhaseStage phase="study">
        <PhaseBanner tone="study" label="Mirá con atención" />
        <p className="game-prompt mb-2" aria-live="polite">{shown + 1} de {length}</p>
        {filterNote}
        {board}
      </PhaseStage>
    );
  if (stage === "question")
    return (
      <PhaseStage phase="question">
        <PhaseBanner tone="answer" label="Pregunta rápida" />
        <p className="game-prompt">{question.text} <span className="text-secondary">(no suma ni resta: es para distraerte)</span></p>
        <div className="grid grid-cols-3 gap-2">
          {question.options.map((option) => (
            <button key={option} type="button" className="game-choice" disabled={replied != null || paused}
              data-mark={replied == null ? undefined : option === question.answer ? "hit" : option === replied ? "miss" : undefined}
              onClick={() => reply(option)}>{option}</button>
          ))}
        </div>
      </PhaseStage>
    );
  if (stage === "hold")
    return (
      <PhaseStage phase="hold">
        <PhaseBanner tone="study" label="Esperá un momento" remainingMs={held} totalMs={holdMs} showSeconds />
        <p className="game-prompt">Recordá el orden. Enseguida te toca.</p>
        {board}
      </PhaseStage>
    );
  return (
    <PhaseStage phase="answer">
      <PhaseBanner tone="answer" label="Tu turno" showSeconds={limit != null} remainingMs={limit != null ? left : undefined} totalMs={limit ?? undefined} />
      <p className="game-prompt">
        {mirror && "Espejo: "}
        {reverse ? "Tocalos al revés: empezá por el último que se encendió." : "Tocalos en el mismo orden en que se encendieron."}
      </p>
      {filterNote}
      <p className="game-prompt text-secondary" aria-live="polite">{answer.length} de {goal}</p>
      {board}
      <Button variant="ghost" className="self-center" disabled={!answer.length} onClick={() => setAnswer((a) => a.slice(0, -1))}>Deshacer</Button>
      <Button block disabled={answer.length !== goal || paused} onClick={confirm}>Confirmar respuesta</Button>
    </PhaseStage>
  );
}
