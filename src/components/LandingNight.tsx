'use client';

import { useEffect, useRef, useState } from 'react';
import styles from './LandingHero.module.css';

// The landing page's moving background.
//
// Two layers. Behind: four soft coloured lights that drift (plain CSS, moved
// with `transform` only, so the browser does the work on the graphics card).
// In front: a canvas of small drifting points that join with thin lines when
// they come close, and reach for the pointer on a computer.
//
// The canvas stops drawing when the hero is off screen, when the tab is
// hidden, when the visitor presses Pause, and for anyone who asked their
// device for less motion (they get one still frame, and the lights stand still).

const FRAME_MS = 1000 / 30;
/** One point for about this many square pixels of hero, within the limits below. */
const AREA_PER_POINT = 21000;
const MIN_POINTS = 22;
const MAX_POINTS = 78;

type Point = { x: number; y: number; vx: number; vy: number; size: number; shift: number; bright: boolean };

/** A small seeded generator, so the first frame looks the same on every visit. */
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

    let width = 0;
    let height = 0;
    let reach = 130;
    let points: Point[] = [];
    let visible = true;
    let frame = 0;
    let last = 0;
    let seconds = 0;
    const pointer = { x: 0, y: 0, on: false };

    const scatter = () => {
      const random = seeded(20261228);
      const count = Math.max(MIN_POINTS, Math.min(MAX_POINTS, Math.round((width * height) / AREA_PER_POINT)));
      reach = width < 700 ? 96 : 138;
      points = Array.from({ length: count }, () => ({
        x: random() * width,
        y: random() * height,
        vx: (random() - 0.5) * 16,
        vy: (random() - 0.5) * 16,
        size: 0.9 + random() * 1.7,
        shift: random() * Math.PI * 2,
        bright: random() < 0.3,
      }));
    };

    const draw = (step: number) => {
      seconds += step;
      ctx.clearRect(0, 0, width, height);

      for (const p of points) {
        p.x += p.vx * step;
        p.y += p.vy * step;
        if (p.x < -20) p.x = width + 20; else if (p.x > width + 20) p.x = -20;
        if (p.y < -20) p.y = height + 20; else if (p.y > height + 20) p.y = -20;
      }

      // Lines between points that are close to each other.
      ctx.lineWidth = 1;
      ctx.strokeStyle = lit;
      for (let i = 0; i < points.length; i += 1) {
        const a = points[i];
        for (let j = i + 1; j < points.length; j += 1) {
          const b = points[j];
          const dx = a.x - b.x;
          const dy = a.y - b.y;
          if (Math.abs(dx) > reach || Math.abs(dy) > reach) continue;
          const distance = Math.hypot(dx, dy);
          if (distance > reach) continue;
          ctx.globalAlpha = (1 - distance / reach) * 0.26;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
      }

      // Lines from the pointer to the points near it.
      if (pointer.on) {
        const near = reach * 1.6;
        for (const p of points) {
          const distance = Math.hypot(p.x - pointer.x, p.y - pointer.y);
          if (distance > near) continue;
          ctx.globalAlpha = (1 - distance / near) * 0.5;
          ctx.beginPath();
          ctx.moveTo(pointer.x, pointer.y);
          ctx.lineTo(p.x, p.y);
          ctx.stroke();
        }
      }

      // The points themselves, each one slowly brightening and dimming.
      for (const p of points) {
        const glow = 0.5 + 0.5 * Math.sin(seconds * 0.9 + p.shift);
        ctx.globalAlpha = 0.3 + glow * 0.6;
        ctx.fillStyle = p.bright ? ink : lit;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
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
      scatter();
      draw(0);
    };

    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      if (!visible || document.hidden || heldRef.current || reduced.matches) { last = now; return; }
      if (now - last < FRAME_MS) return;
      const step = Math.min((now - last) / 1000, 0.1);
      last = now;
      draw(step);
    };

    const onPointer = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse') return;
      const box = canvas.getBoundingClientRect();
      pointer.x = event.clientX - box.left;
      pointer.y = event.clientY - box.top;
      pointer.on = pointer.y >= 0 && pointer.y <= box.height;
    };
    const onLeave = () => { pointer.on = false; };

    const sizes = new ResizeObserver(resize);
    sizes.observe(canvas);
    const seen = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; });
    seen.observe(canvas);
    window.addEventListener('pointermove', onPointer, { passive: true });
    document.documentElement.addEventListener('pointerleave', onLeave);
    resize();
    frame = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(frame);
      sizes.disconnect();
      seen.disconnect();
      window.removeEventListener('pointermove', onPointer);
      document.documentElement.removeEventListener('pointerleave', onLeave);
    };
  }, []);

  const toggle = () => {
    heldRef.current = !heldRef.current;
    setHeld(heldRef.current);
  };

  return (
    <>
      <div className={held ? `${styles.night} ${styles.nightHeld}` : styles.night} aria-hidden="true">
        <div className={styles.lightA} />
        <div className={styles.lightB} />
        <div className={styles.lightC} />
        <div className={styles.lightD} />
        <div className={styles.dots} />
        <canvas ref={canvasRef} className={styles.nightCanvas} />
        <div className={styles.fade} />
      </div>
      <button type="button" className={`${styles.nightToggle}`} onClick={toggle} aria-pressed={held}>
        {held ? 'Play background' : 'Pause background'}
      </button>
    </>
  );
}
