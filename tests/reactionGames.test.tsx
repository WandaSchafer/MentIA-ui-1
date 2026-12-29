import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Game, levelHint, type GameOutcome } from "../src/games";
import { lightSteps } from "../src/games/TapLightGame";
import { stopScore, stopTargets } from "../src/games/TimeStopGame";
import { guidedStepsFor, tutorialFor } from "../src/games/tutorials";
import type { ExerciseType, SessionItem } from "../src/services/api";

function item(exerciseType: ExerciseType, params: Record<string, unknown>, content: Record<string, unknown>): SessionItem {
  return {
    sessionItemId: "item-1", position: 1, exerciseCode: exerciseType, exerciseType, category: "ATENCION",
    modality: "VISUAL", difficultyLevel: 4, variantKey: "v", seed: 11, params, content, instructions: "",
  };
}
function play(game: SessionItem) {
  const done = vi.fn<(o: GameOutcome) => void>();
  const view = render(<Game item={game} paused={false} onDone={done} />);
  return { done, pause: (paused: boolean) => view.rerender(<Game item={game} paused={paused} onDone={done} />) };
}
const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const brake = () => fireEvent.pointerDown(screen.getByRole("button", { name: "Frenar" }), { button: 0 });

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("Juegos de reacción (E2-25)", () => {
  it("tienen ejemplo, pasos guiados y aviso de lo que cambia en el nivel", () => {
    for (const type of ["TIME_STOP", "TAP_LIGHT"] as const) {
      expect(tutorialFor({ exerciseType: type, params: {} }).frames).toHaveLength(3);
      expect(guidedStepsFor({ exerciseType: type, params: {} }).length).toBeGreaterThan(2);
    }
    expect(levelHint(item("TIME_STOP", { hideClock: false }, {}))).toBeNull();
    expect(levelHint(item("TIME_STOP", { hideClock: true, visibleSeconds: 3 }, {}))).toContain("se tapa a los 3 segundos");
    expect(levelHint(item("TAP_LIGHT", { doubleRatio: 0.2 }, {}))).toContain("dos luces");
  });
});

describe("Frená justo", () => {
  const params = { attempts: 2, hideClock: false, visibleSeconds: 3, varied: false, toleranceSeconds: 1 };
  const content = { targetSeconds: 7, variedTargets: [4, 6, 8, 10] };

  it("el puntaje baja parejo con el error, con una gracia mínima", () => {
    expect(stopScore(7.04, 7, 1)).toBe(1);
    expect(stopScore(7.1, 7, 1)).toBeCloseTo(0.95);
    expect(stopScore(6.45, 7, 1)).toBeCloseTo(0.5);
    expect(stopScore(9, 7, 1)).toBe(0);
  });

  it("los objetivos variados no se repiten seguidos y salen del seed", () => {
    const list = stopTargets(3, 9, 7, true, [4, 6, 8, 10]);
    expect(list).toEqual(stopTargets(3, 9, 7, true, [4, 6, 8, 10]));
    list.slice(1).forEach((v, i) => expect(v).not.toBe(list[i]));
    expect(stopTargets(3, 2, 7, false, [4, 6])).toEqual([7, 7]);
  });

  it("mide al apoyar el dedo, con más detalle que 0,1 s, y promedia los intentos", () => {
    const { done } = play(item("TIME_STOP", params, content));
    press("Arrancar");
    advance(7030);
    brake();
    expect(screen.getByText("¡Justo!")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Siguiente intento" })).toBeDisabled();
    advance(500);
    press("Siguiente intento");
    advance(7550);
    brake();
    expect(screen.getByText("Te pasaste por 0,55 s")).toBeInTheDocument();
    advance(500);
    press("Ver resultado");
    const outcome = done.mock.calls[0][0];
    expect(outcome.accuracy).toBeCloseTo(0.75);
    expect(outcome.isCorrect).toBe(false);
    expect(outcome.metrics).toEqual({ attempts: 2, perfect: 1, meanErrorMs: 290 });
  });

  it("la rueda se completa en el objetivo, da otra vuelta si se pasa y no da pistas cuando se tapa", () => {
    const part = (name: string) => document.querySelector(`.stop-wheel-${name}`)?.getAttribute("stroke-dasharray") ?? null;
    play(item("TIME_STOP", params, content));
    press("Arrancar");
    advance(3500);
    expect(Number(part("fill")!.split(" ")[0])).toBeCloseTo(50, 0);
    expect(part("over")).toBeNull();
    advance(4200);
    brake();
    expect(part("fill")).toBe("100 100");
    expect(Number(part("over")!.split(" ")[0])).toBeCloseTo(10, 0);
    cleanup();
    play(item("TIME_STOP", { ...params, hideClock: true }, content));
    press("Arrancar");
    advance(3500);
    expect(part("fill")).toBeNull();
  });

  it("tapa el reloj y no muestra el tiempo hasta frenar", () => {
    play(item("TIME_STOP", { ...params, hideClock: true }, content));
    press("Arrancar");
    advance(2900);
    expect(screen.queryByText("Seguí contando")).toBeNull();
    advance(200);
    expect(screen.getByText("Seguí contando")).toBeInTheDocument();
    advance(3400);
    brake();
    expect(screen.getByText("6,50")).toBeInTheDocument();
  });

  it("la pausa reinicia el intento y, si no se frena, se cierra solo", () => {
    const { pause } = play(item("TIME_STOP", params, content));
    press("Arrancar");
    advance(4000);
    pause(true);
    pause(false);
    expect(screen.getByText(/este intento empieza de nuevo/)).toBeInTheDocument();
    press("Arrancar");
    advance(10100);
    expect(screen.getByText("Te pasaste por 3,00 s")).toBeInTheDocument();
  });
});

describe("Tocá la luz", () => {
  const params = { gridSize: 3, lights: 4, litMs: 1000, gapMs: 400, doubleRatio: 0 };
  const content = { symbol: "⭐" };
  const lit = () => screen.queryAllByRole("button", { name: /encendido/ });
  const until = (check: () => boolean) => { for (let i = 0; i < 300 && !check(); i++) advance(10); };
  const tap = (el: HTMLElement) => fireEvent.pointerDown(el, { button: 0 });

  it("los pasos suman las luces pedidas y no repiten la casilla anterior", () => {
    const steps = lightSteps(5, 4, 25, 0.4, 400);
    expect(steps.flatMap((s) => s.cells)).toHaveLength(25);
    expect(steps.some((s) => s.cells.length === 2)).toBe(true);
    steps.forEach((s, i) => {
      expect(new Set(s.cells).size).toBe(s.cells.length);
      if (i) expect(s.cells.some((c) => steps[i - 1].cells.includes(c))).toBe(false);
    });
    expect(lightSteps(5, 3, 10, 0, 400).every((s) => s.cells.length === 1)).toBe(true);
  });

  it("cuenta aciertos, luces perdidas y toques de más, y promedia la reacción", () => {
    const { done } = play(item("TAP_LIGHT", params, content));
    for (let i = 0; i < 3; i++) {
      until(() => lit().length > 0);
      advance(300);
      tap(lit()[0]);
      expect(lit()).toHaveLength(0);
    }
    until(() => lit().length > 0);
    tap(screen.getAllByRole("button", { name: /^Cuadrado \d$/ })[0]);
    until(() => done.mock.calls.length > 0);
    const outcome = done.mock.calls[0][0];
    expect(done).toHaveBeenCalledTimes(1);
    expect(outcome.metrics).toEqual({ hits: 3, misses: 1, falseAlarms: 1 });
    expect(outcome.accuracy).toBeCloseTo(0.5);
    expect(outcome.responseTimeMs).toBe(300);
  });

  it("un toque apenas tarde cuenta como perdida, no además como toque de más", () => {
    const { done } = play(item("TAP_LIGHT", { ...params, lights: 2 }, content));
    until(() => lit().length > 0);
    const cell = lit()[0];
    until(() => lit().length === 0);
    advance(50);
    tap(cell);
    until(() => done.mock.calls.length > 0);
    expect(done.mock.calls[0][0].metrics).toEqual({ hits: 0, misses: 2, falseAlarms: 0 });
  });

  it("con dos luces hay que tocar las dos", () => {
    const { done } = play(item("TAP_LIGHT", { ...params, lights: 2, doubleRatio: 1 }, content));
    until(() => lit().length > 0);
    expect(lit()).toHaveLength(2);
    tap(lit()[0]);
    expect(lit()).toHaveLength(1);
    tap(lit()[0]);
    advance(10);
    expect(done.mock.calls[0][0]).toMatchObject({ isCorrect: true, accuracy: 1, metrics: { hits: 2, misses: 0, falseAlarms: 0 } });
  });

  it("la pausa apaga la luz sin contarla como perdida y después la vuelve a mostrar", () => {
    const { done, pause } = play(item("TAP_LIGHT", { ...params, lights: 1 }, content));
    until(() => lit().length > 0);
    const name = lit()[0].getAttribute("aria-label");
    pause(true);
    advance(5000);
    expect(lit()).toHaveLength(0);
    pause(false);
    until(() => lit().length > 0);
    expect(lit()[0].getAttribute("aria-label")).toBe(name);
    tap(lit()[0]);
    advance(10);
    expect(done.mock.calls[0][0].metrics).toEqual({ hits: 1, misses: 0, falseAlarms: 0 });
  });
});
