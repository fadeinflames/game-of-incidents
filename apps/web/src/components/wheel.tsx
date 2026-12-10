"use client";

// The pick is made before the wheel turns. Each eligible scenario owns one equal sector.
import { useEffect, useRef, useState } from "react";
import styles from "./wheel.module.css";

type Item = { id: string; title: string; difficulty: "JUNIOR" | "MIDDLE" | "SENIOR" };

const SIZE = 340;
const TURN = 2 * Math.PI;
const plural = new Intl.PluralRules("ru");
const scenarioNoun = { one: "сценарий", few: "сценария", many: "сценариев" } as const;

function drawWheel(canvas: HTMLCanvasElement, scenarios: Item[], rotation = 0, selected?: number) {
  const ctx = canvas.getContext("2d");
  if (!ctx || !scenarios.length) return;
  const css = getComputedStyle(canvas);
  const color = (name: string) => css.getPropertyValue(name).trim();
  const faces = [color("--dial-face"), color("--dial-face-alt")];
  const rim = color("--dial-steel");
  const accent = color("--accent");
  const ink = color("--inset");
  const text = color("--text");
  const selectedFace = color("--dial-selected");
  const radius = SIZE / 2;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = canvas.height = Math.round(SIZE * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.translate(radius, radius);

  const sector = TURN / scenarios.length;
  const gap = Math.min(0.006, sector / 8);
  scenarios.forEach((scenario, i) => {
    const start = i * sector;
    const end = start + sector;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, radius - 3, start, end);
    ctx.closePath();
    ctx.fillStyle = i === selected ? selectedFace : faces[i % faces.length];
    ctx.fill();
    ctx.strokeStyle = ink;
    ctx.lineWidth = 1.25;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, 0, radius - 8, start + gap, end - gap);
    ctx.strokeStyle = i === selected ? accent : rim;
    ctx.lineWidth = 4;
    ctx.stroke();

    // Crowded sectors cannot fit legible names. The result card always shows the full title.
    if (scenarios.length <= 12) {
      ctx.save();
      const wideSector = scenarios.length <= 2;
      const middle = start + sector / 2;
      if (wideSector) {
        // One or two names fit across the dial. Counter-rotate them at rest, including after a spin.
        const at = scenarios.length === 1 ? -Math.PI / 2 - rotation : middle;
        ctx.translate(102 * Math.cos(at), 102 * Math.sin(at));
        ctx.rotate(-rotation);
      } else {
        ctx.rotate(middle);
        ctx.translate(radius - 20, 0);
      }
      ctx.fillStyle = text;
      ctx.font = wideSector ? "500 16px system-ui, sans-serif" : "600 13px system-ui, sans-serif";
      ctx.textAlign = wideSector ? "center" : "right";
      ctx.textBaseline = "middle";
      const width = wideSector ? 224 : 102;
      let label = scenario.title;
      if (ctx.measureText(label).width > width) {
        while (label.length && ctx.measureText(label + "…").width > width) label = label.slice(0, -1);
        label = label.trimEnd() + "…";
      }
      ctx.fillText(label, 0, 0);
      ctx.restore();
    }
  });
}

export function Wheel<T extends Item>({ scenarios, render }: { scenarios: T[]; render: (s: T) => React.ReactNode }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const animation = useRef<Animation | null>(null);
  const angle = useRef(0);
  const [spinning, setSpinning] = useState(false);
  const [chosen, setChosen] = useState<T | null>(null);
  const n = scenarios.length;
  const noun = scenarioNoun[plural.select(n) as keyof typeof scenarioNoun] ?? "сценариев";

  useEffect(() => {
    setChosen(null);
    setSpinning(false);
    angle.current = 0;
    if (canvas.current) {
      canvas.current.style.transform = "";
      drawWheel(canvas.current, scenarios);
    }
    return () => {
      animation.current?.cancel();
      animation.current = null;
    };
  }, [scenarios]);

  function spin() {
    const disc = canvas.current;
    if (!disc || animation.current || !n) return;
    const pick = crypto.getRandomValues(new Uint32Array(1))[0] % n;
    const target = -Math.PI / 2 - ((pick + 0.5) * TURN) / n;
    const start = angle.current;
    const finish = () => {
      drawWheel(disc, scenarios, target, pick);
      disc.style.transform = `rotate(${target}rad)`;
      angle.current = target;
      animation.current = null;
      setSpinning(false);
      setChosen(scenarios[pick]);
    };

    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      finish();
      return;
    }
    if (chosen) drawWheel(disc, scenarios, angle.current);
    setChosen(null);
    setSpinning(true);
    const end = target - TURN * (5 + Math.floor(Math.random() * 3));
    const rotation = disc.animate(
      [{ transform: `rotate(${start}rad)` }, { transform: `rotate(${end}rad)` }],
      { duration: 3800 + Math.random() * 800, easing: "cubic-bezier(.13,.72,.24,1)" },
    );
    animation.current = rotation;
    rotation.onfinish = () => {
      if (animation.current === rotation) finish();
    };
  }

  if (!n) return <p className="text-muted">Под фильтр ничего не попало, колесу нечего крутить.</p>;

  return (
    <div className={styles.panel}>
      <div className={styles.instrument} aria-hidden="true">
        <div className={styles.dial}>
          <canvas ref={canvas} width={SIZE} height={SIZE} className={styles.disc} data-testid="wheel" />
          <span className={styles.hub}>
            <strong>{n}</strong>
            <span>{noun}</span>
          </span>
        </div>
      </div>
      <div className={styles.controls}>
        <h2 className={styles.heading}>Колесо неудач</h2>
        <p className={styles.note}>В розыгрыше участвуют сценарии по текущим фильтрам. Когда колесо остановится, можно открыть бриф.</p>
        <span className="sr-only">В розыгрыше {n} {noun}.</span>
        <button type="button" className={`btn btn-primary ${styles.spin}`} onClick={spin} aria-disabled={spinning} data-testid="spin">
          {spinning ? "Крутится…" : chosen ? "Крутить ещё раз" : "Крутить колесо"}
        </button>
        <p className="sr-only" role="status" aria-atomic="true">
          {chosen ? `Колесо выбрало «${chosen.title}».` : spinning ? "Колесо крутится." : ""}
        </p>
        {chosen && (
          <div className={styles.result} data-testid="wheel-result">
            {render(chosen)}
          </div>
        )}
      </div>
    </div>
  );
}
