import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Game, type GameOutcome } from "../src/games";
import { pairsColumns } from "../src/games/MemoryPairsGame";
import { huntPhases, searchGrid } from "../src/games/SymbolSearchGame";
import { speedStream } from "../src/games/SpeedMatchGame";
import { distractorQuestion, positionSequence } from "../src/games/PositionSequenceGame";
import { guidedStepsFor, tutorialFor } from "../src/games/tutorials";
import type { ExerciseType, SessionItem } from "../src/services/api";

function item(exerciseType: ExerciseType, params: Record<string, unknown>, content: Record<string, unknown>): SessionItem {
  return {
    sessionItemId: "item-1", position: 1, exerciseCode: exerciseType, exerciseType, category: "ATENCION",
    modality: "VISUAL", difficultyLevel: 6, variantKey: "v", seed: 11, params, content, instructions: "",
  };
}
function play(game: SessionItem) {
  const done = vi.fn<(o: GameOutcome) => void>();
  render(<Game item={game} paused={false} onDone={done} />);
  return done;
}
const advance = (ms: number) => {
  for (let t = 0; t < ms; t += 100) act(() => vi.advanceTimersByTime(100));
};

afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("Juegos nuevos (E2-20)", () => {
  it("tienen ejemplo y pasos guiados", () => {
    for (const type of ["MEMORY_PAIRS", "SYMBOL_SEARCH", "SPEED_MATCH"] as const) {
      expect(tutorialFor({ exerciseType: type, params: {} }).frames.length).toBeGreaterThan(0);
      expect(guidedStepsFor({ exerciseType: type, params: {} }).length).toBeGreaterThan(2);
    }
  });

  it("pares: con memoria perfecta, accuracy = pares / turnos y reporta las métricas acordadas", () => {
    vi.useFakeTimers();
    const symbols = ["🐶", "🐱", "🐭"];
    const done = play(item("MEMORY_PAIRS", { pairs: 3, flipMs: 500 }, { symbols }));
    const cards = () => screen.getAllByRole("button", { name: /^Carta/ });
    expect(cards()).toHaveLength(6);
    // Primer turno a ciegas: las dos primeras cartas (pueden o no ser par).
    fireEvent.click(cards()[0]);
    fireEvent.click(cards()[1]);
    advance(600);
    // Con lo que se vio, se juega perfecto: se busca la pareja de cada carta mirando las etiquetas.
    const symbolAt = (i: number) => { fireEvent.click(cards()[i]); return cards()[i].getAttribute("aria-label")!.split(": ")[1].split(",")[0]; };
    for (let guard = 0; guard < 10 && !done.mock.calls.length; guard++) {
      const closed = cards().map((c, i) => [c, i] as const).filter(([c]) => c.getAttribute("aria-label")!.endsWith("boca abajo"));
      if (!closed.length) break;
      const first = closed[0][1];
      const symbol = symbolAt(first);
      const twin = cards().findIndex((c, i) => i !== first && (c as HTMLButtonElement).dataset.state !== "found" && document.querySelectorAll(".pairs-card-front")[i].textContent === symbol);
      fireEvent.click(cards()[twin]);
      advance(600);
    }
    advance(800);
    const outcome = done.mock.calls[0][0];
    const { pairs, turns, mismatches } = outcome.metrics as { pairs: number; turns: number; mismatches: number };
    expect(pairs).toBe(3);
    expect(mismatches).toBe(turns - 3);
    expect(outcome.accuracy).toBeCloseTo(3 / turns);
    expect(Object.keys(outcome.metrics!).sort()).toEqual(["mismatches", "pairs", "turns"]);
  });

  it("buscar el símbolo: la grilla tiene justo los objetivos y los distractores no incluyen el objetivo", () => {
    const grid = searchGrid(5, 4, 3, "E", ["F", "B", "E"]);
    expect(grid).toHaveLength(16);
    expect(grid.filter((s) => s === "E")).toHaveLength(3);
    expect(searchGrid(5, 4, 3, "E", ["F", "B"])).toEqual(grid);
  });

  it("buscar el símbolo: tocar todos sin errores termina solo; un error resta", () => {
    vi.useFakeTimers();
    let done = play(item("SYMBOL_SEARCH", { gridSize: 4, targets: 3, timeLimitMs: 20000 }, { target: "E", symbols: ["F", "B"] }));
    advance(1000);
    for (const cell of screen.getAllByRole("button", { name: /: E$/ })) fireEvent.click(cell);
    expect(done).toHaveBeenCalledWith(expect.objectContaining({ isCorrect: true, accuracy: 1, metrics: { hits: 3, misses: 0, falseAlarms: 0 } }));
    cleanup();

    done = play(item("SYMBOL_SEARCH", { gridSize: 4, targets: 3, timeLimitMs: 20000 }, { target: "E", symbols: ["F", "B"] }));
    fireEvent.click(screen.getAllByRole("button", { name: /: [FB]$/ })[0]);
    fireEvent.click(screen.getAllByRole("button", { name: /: E$/ })[0]);
    fireEvent.click(screen.getByRole("button", { name: "Listo, no hay más" }));
    const outcome = done.mock.calls[0][0];
    expect(outcome.metrics).toEqual({ hits: 1, misses: 2, falseAlarms: 1 });
    expect(outcome.accuracy).toBe(0);
  });

  it("igual al anterior: muestra trials + 1 símbolos y puntúa solo los comparables", () => {
    const stream = speedStream(3, 10, 0.4, ["●", "■", "▲"]);
    expect(stream).toHaveLength(11);
    vi.useFakeTimers();
    const done = play(item("SPEED_MATCH", { trials: 4, stimulusMs: 1000, matchRatio: 0.5 }, { symbols: ["●", "■", "▲"] }));
    const seen: string[] = [];
    seen.push(screen.getByLabelText("Símbolo actual").textContent!);
    advance(1400);
    for (let i = 0; i < 4; i++) {
      const current = screen.getByLabelText("Símbolo actual").textContent!;
      fireEvent.click(screen.getByRole("button", { name: current === seen.at(-1) ? "Igual" : "Distinto" }));
      seen.push(current);
      advance(400);
    }
    const outcome = done.mock.calls[0][0];
    expect(outcome.accuracy).toBe(1);
    const m = outcome.metrics as Record<string, number>;
    expect(m.hits + m.misses + m.falseAlarms + m.correctRejections).toBe(4);
    expect(Object.keys(m).sort()).toEqual(["correctRejections", "falseAlarms", "hits", "misses"]);
  });

  it("pares: las columnas dejan filas parejas", () => {
    expect(pairsColumns(6)).toBe(3);
    expect(pairsColumns(12)).toBe(4);
    expect(pairsColumns(24)).toBe(6);
  });
});

describe("Caza de símbolos cambiante", () => {
  const content = {
    target: "E", targets: ["E", "R"], symbols: ["F", "B", "L", "H"],
    lookalikes: { E: ["F"], R: ["B"] },
  };

  it("cada consigna tiene su objetivo y los de las otras consignas entran como distractores", () => {
    const phases = huntPhases(item("SYMBOL_SEARCH", { gridSize: 5, targets: 4, phases: 3, distractorKinds: 2 }, content), 5, 5);
    expect(phases.map((p) => p.target)).toEqual(["E", "R", "E"]);
    for (const p of phases) {
      expect(p.grid.filter((s) => s === p.target)).toHaveLength(4);
      const other = p.target === "E" ? "R" : "E";
      expect(p.grid).toContain(other);
      // Con dos tipos de distractor: el otro objetivo y uno más.
      expect(new Set(p.grid.filter((s) => s !== p.target)).size).toBeLessThanOrEqual(2);
    }
  });

  it("con parecidos, los distractores incluyen los que se confunden con el objetivo", () => {
    const [first] = huntPhases(item("SYMBOL_SEARCH", { gridSize: 6, targets: 4, similar: true, distractorKinds: 1 }, content), 6, 6);
    expect(new Set(first.grid.filter((s) => s !== "E"))).toEqual(new Set(["F"]));
  });

  it("al terminar una consigna avisa y pasa a la siguiente; el resultado suma las dos", () => {
    vi.useFakeTimers();
    const done = play(item("SYMBOL_SEARCH", { gridSize: 4, targets: 2, phases: 2, timeLimitMs: 20000, switchPauseMs: 1000 }, content));
    expect(screen.getByText("Consigna 1 de 2", { exact: false })).toBeInTheDocument();
    for (const cell of screen.getAllByRole("button", { name: /: E$/ })) fireEvent.click(cell);
    expect(screen.getByText("¡Cambió la consigna!")).toBeInTheDocument();
    advance(1100);
    expect(screen.getByText("Consigna 2 de 2", { exact: false })).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: /: E$/ })[0]);
    for (const cell of screen.getAllByRole("button", { name: /: R$/ })) fireEvent.click(cell);
    fireEvent.click(screen.getByRole("button", { name: "Listo, no hay más" }));
    const outcome = done.mock.calls[0][0];
    expect(outcome.metrics).toEqual({ hits: 4, misses: 0, falseAlarms: 1 });
    expect(outcome.accuracy).toBeCloseTo(3 / 4);
  });

  it("con penalización, cada error resta tiempo de la consigna", () => {
    vi.useFakeTimers();
    play(item("SYMBOL_SEARCH", { gridSize: 4, targets: 2, timeLimitMs: 10000, penaltyMs: 3000 }, content));
    fireEvent.click(screen.getAllByRole("button", { name: /: [FBLHR]$/ })[0]);
    expect(screen.getByLabelText("Tiempo restante").textContent).toBe("7 s");
  });

  it("sin tiempo no hay reloj y se termina con «Listo»", () => {
    vi.useFakeTimers();
    const done = play(item("SYMBOL_SEARCH", { gridCols: 3, gridRows: 4, targets: 2, timed: false }, { ...content, targets: ["E"] }));
    expect(screen.queryByLabelText("Tiempo restante")).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /^Casilla/ })).toHaveLength(12);
    advance(60000);
    expect(done).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Listo, no hay más" }));
    expect(done).toHaveBeenCalled();
  });
});

describe("Secuencia inversa con filtro (E2-27)", () => {
  const reverse = (params: Record<string, unknown>) => ({ ...item("REVERSE_SEQUENCE", params, { symbols: ["A", "B"] }), category: "MEMORIA_TRABAJO" as const });

  it("arma posiciones sin repetir seguidas y, con filtro, deja afuera justo los del color ignorado", () => {
    for (let seed = 1; seed < 40; seed++) {
      const seq = positionSequence(seed, 16, 6, true, 2, true);
      expect(seq.steps).toHaveLength(6);
      seq.steps.forEach((s, i) => i && expect(s.cell).not.toBe(seq.steps[i - 1].cell));
      expect(seq.steps.filter((s) => s.color === seq.ignored)).toHaveLength(2);
      const kept = seq.steps.filter((s) => s.color !== seq.ignored).map((s) => s.cell);
      expect(seq.expected).toEqual([...kept].reverse());
    }
    expect(positionSequence(3, 9, 4, false, 2, true).ignored).toBeNull();
  });

  it("grilla: se tocan las casillas al revés y el puntaje usa el largo esperado", () => {
    vi.useFakeTimers();
    const params = { mode: "grid", gridSize: 3, sequenceLength: 4, itemDisplayMs: 500 };
    const seq = positionSequence(11, 9, 4, false, 0, true);
    const done = play(reverse(params));
    advance(4 * 500 + 200);
    const cells = screen.getAllByRole("button", { name: /^Casilla/ });
    expect(cells).toHaveLength(9);
    seq.expected.forEach((cell) => fireEvent.click(cells[cell]));
    fireEvent.click(screen.getByRole("button", { name: "Confirmar respuesta" }));
    expect(done).toHaveBeenCalledWith(expect.objectContaining({
      isCorrect: true, accuracy: 1, metrics: expect.objectContaining({ length: 4, substitutions: 0 }),
    }));
  });

  it("filtro de color: avisa qué ignorar y pide solo los otros", () => {
    vi.useFakeTimers();
    const seq = positionSequence(11, 16, 6, true, 2, true);
    const done = play(reverse({ mode: "grid", gridSize: 4, sequenceLength: 6, itemDisplayMs: 500, colored: true, ignoreCount: 2 }));
    expect(screen.getByText(/Ignorá los/)).toBeTruthy();
    advance(6 * 500 + 200);
    expect(screen.getByText("0 de 4")).toBeTruthy();
    const cells = screen.getAllByRole("button", { name: /^Casilla/ });
    seq.expected.forEach((cell) => fireEvent.click(cells[cell]));
    fireEvent.click(screen.getByRole("button", { name: "Confirmar respuesta" }));
    expect(done.mock.calls[0][0].metrics).toMatchObject({ length: 4 });
    expect(done.mock.calls[0][0].isCorrect).toBe(true);
  });

  it("pregunta que distrae: se contesta y después se responde la secuencia, sin métricas nuevas", () => {
    vi.useFakeTimers();
    const done = play(reverse({ mode: "grid", gridSize: 4, sequenceLength: 3, itemDisplayMs: 500, distractorQuestion: true }));
    advance(3 * 500 + 200);
    const q = distractorQuestion(11);
    expect(screen.getByText(new RegExp(q.text.replace(/[?+]/g, "\\$&")))).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: String(q.answer) }));
    advance(700);
    const cells = screen.getAllByRole("button", { name: /^Casilla/ });
    positionSequence(11, 16, 3, false, 0, true).expected.forEach((cell) => fireEvent.click(cells[cell]));
    fireEvent.click(screen.getByRole("button", { name: "Confirmar respuesta" }));
    expect(Object.keys(done.mock.calls[0][0].metrics!).sort())
      .toEqual(["correctPositions", "insertions", "length", "omissions", "substitutions", "transpositions"]);
  });

  it("supervisado: botones grandes y pausa antes de poder responder", () => {
    vi.useFakeTimers();
    const done = play(reverse({ mode: "buttons", buttons: 4, sequenceLength: 2, itemDisplayMs: 1500, answerDelayMs: 3000 }));
    expect(screen.getAllByRole("button", { name: /^Botón/ })).toHaveLength(4);
    advance(2 * 1500 + 200);
    expect(screen.getByText(/Esperá un momento/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Confirmar respuesta" })).toBeNull();
    advance(3100);
    const buttons = screen.getAllByRole("button", { name: /^Botón/ });
    positionSequence(11, 4, 2, false, 0, true).expected.forEach((cell) => fireEvent.click(buttons[cell]));
    fireEvent.click(screen.getByRole("button", { name: "Confirmar respuesta" }));
    expect(done).toHaveBeenCalledWith(expect.objectContaining({ isCorrect: true }));
  });

  it("tiene ejemplo y pasos para la grilla y los botones", () => {
    for (const params of [{ mode: "grid", distractorQuestion: true, colored: true }, { mode: "buttons", answerDelayMs: 3000 }]) {
      expect(tutorialFor({ exerciseType: "REVERSE_SEQUENCE", params }).frames.length).toBeGreaterThan(3);
      expect(guidedStepsFor({ exerciseType: "REVERSE_SEQUENCE", params }).join(" ")).toMatch(/al revés/);
    }
  });
});
