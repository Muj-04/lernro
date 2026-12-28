'use client';

import { useEffect, useRef, useState } from 'react';
import styles from './LandingHero.module.css';

// The landing page's background: the hour most studying happens, drawn as slow
// light. Ruled lines drift like the lines of a page, one of them carries a
// highlighter stroke, and a far row of windows stays lit on the horizon.
//
// Everything moves on sines of one loop phase, so the loop has no seam. The
// drawing stops when the hero is off screen, when the tab is hidden, when the
// visitor presses Pause, and for anyone who asked their device for less motion
// (they get one still frame).

const PERIOD_SECONDS = 48;
const FRAME_MS = 1000 / 30;
const LINES = 7;
const WINDOWS = 56;
/** Where the land begins, as a share of the hero's height. Matches `.land` in the stylesheet. */
const HORIZON = 0.89;

/** A small seeded generator, so the windows sit in the same places on every visit. */
function seeded(seed: number) {
  let a = seed;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export default function LandingNight() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const heldRef = useRef(false);
  const [held, setHeld] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    const tokens = getComputedStyle(canvas);
    const lit = tokens.getPropertyValue('--color-accent-lit').trim();
    const ink = tokens.getPropertyValue('--color-ink').trim();
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');

    const random = seeded(20261228);
    const lines = Array.from({ length: LINES }, (_, i) => ({
      y: 0.14 + i * 0.092,
      amp: 5 + random() * 9,
      wave: 0.0016 + random() * 0.0022,
      turns: i % 2 === 0 ? 1 : 2,
      shift: random() * Math.PI * 2,
      alpha: 0.07 + random() * 0.07,
    }));
    // Windows gather in a few blocks, like buildings seen from far away.
    const blocks = Array.from({ length: 9 }, () => 0.04 + random() * 0.92);
    const windows = Array.from({ length: WINDOWS }, (_, i) => ({
      x: blocks[i % blocks.length] + (random() - 0.5) * 0.05,
      rise: 2 + random() * 15,
      size: 1.5 + random() * 1.5,
      turns: 1 + Math.floor(random() * 3),
      shift: random() * Math.PI * 2,
      purple: random() < 0.22,
    }));

    let width = 0;
    let height = 0;
    let visible = true;
    let frame = 0;
    let last = 0;

    const lineY = (line: (typeof lines)[number], x: number, phase: number) =>
      line.y * height
      + line.amp * Math.sin(x * line.wave + phase * line.turns + line.shift)
      + line.amp * 0.4 * Math.sin(x * line.wave * 2.3 - phase + line.shift * 2);

    const draw = (seconds: number) => {
      const phase = ((seconds % PERIOD_SECONDS) / PERIOD_SECONDS) * Math.PI * 2;
      ctx.clearRect(0, 0, width, height);

      ctx.lineCap = 'round';
      ctx.strokeStyle = lit;
      for (const line of lines) {
        ctx.globalAlpha = line.alpha;
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let x = -24; x <= width + 24; x += 24) {
          const y = lineY(line, x, phase);
          if (x === -24) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }

      // One highlighter stroke crosses the page along the fourth line, once a loop.
      const marked = lines[3];
      const length = Math.min(width * 0.22, 320);
      const start = -length + (phase / (Math.PI * 2)) * (width + length * 2);
      ctx.globalAlpha = 0.1;
      ctx.lineWidth = 12;
      ctx.beginPath();
      for (let x = start; x <= start + length; x += 12) {
        const y = lineY(marked, x, phase);
        if (x === start) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();

      const horizon = height * HORIZON;
      for (const w of windows) {
        const glow = 0.5 + 0.5 * Math.sin(phase * w.turns + w.shift);
        ctx.globalAlpha = 0.25 + glow * 0.6;
        ctx.fillStyle = w.purple ? lit : ink;
        ctx.fillRect(Math.round(w.x * width), Math.round(horizon - w.rise), w.size, w.size);
      }
      ctx.globalAlpha = 1;
    };

    const resize = () => {
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      draw(last / 1000);
    };

    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      if (!visible || document.hidden || heldRef.current || reduced.matches) return;
      if (now - last < FRAME_MS) return;
      last = now;
      draw(now / 1000);
    };

    const sizes = new ResizeObserver(resize);
    sizes.observe(canvas);
    const seen = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; });
    seen.observe(canvas);
    resize();
    frame = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(frame);
      sizes.disconnect();
      seen.disconnect();
    };
  }, []);

  const toggle = () => {
    heldRef.current = !heldRef.current;
    setHeld(heldRef.current);
  };

  return (
    <>
      <div className={styles.night} aria-hidden="true">
        <canvas ref={canvasRef} className={styles.nightCanvas} />
        <div className={styles.land} />
      </div>
      <button type="button" className={`${styles.nightToggle}`} onClick={toggle} aria-pressed={held}>
        {held ? 'Play background' : 'Pause background'}
      </button>
    </>
  );
}
