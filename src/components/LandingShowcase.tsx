'use client';

import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { FileText, Sparkles, Layers3, Users, Library, Play, Pause, X } from 'lucide-react';
import styles from './LandingShowcase.module.css';
import ui from '@/app/landing.module.css';

// The hero and the demo video already show the annotated page, so the tabs
// open on the screens a visitor has not seen yet.
const SHOTS = [
  { id: 'flash_a', label: 'Flashcards', icon: Layers3, title: 'Turn pages into flashcards', text: 'Generate a deck from any page, save it, and review it with Again, Hard, Good and Easy.' },
  { id: 'room', label: 'Study Rooms', icon: Users, title: 'Study together, live', text: 'Open a room, share your PDF and draw on the same page with friends in real time.' },
  { id: 'library', label: 'Library', icon: Library, title: 'Every course in one place', text: 'All your documents organized, searchable and ready to pick up where you left off.' },
  { id: 'workspace', label: 'Workspace', icon: FileText, title: 'Annotate every page', text: 'Highlight, draw with your pen, add text and voice notes right on the PDF. Everything syncs to your account.' },
  { id: 'ai_summary', label: 'AI', icon: Sparkles, title: 'Ask AI about the page', text: 'Summarize a page, explain a concept, translate a passage or get quizzed, without leaving your document.' },
] as const;

const ROTATE_MS = 6000;

export default function LandingShowcase() {
  const [active, setActive] = useState(0);
  const [pinned, setPinned] = useState(false);
  const [resting, setResting] = useState(false);
  // null until the visitor presses the demo's button: until then the demo plays
  // by itself, except for visitors who asked their device for less motion.
  const [demoChoice, setDemoChoice] = useState<'play' | 'pause' | null>(null);
  const [tourOpen, setTourOpen] = useState(false);
  const [tourEnded, setTourEnded] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const demoRef = useRef<HTMLVideoElement>(null);
  const tourRef = useRef<HTMLVideoElement>(null);
  const tabsRef = useRef<HTMLDivElement>(null);
  const turnsRef = useRef(0);
  const demoPlays = demoChoice ? demoChoice === 'play' : !reducedMotion;

  // Respect "reduce motion": no autoplaying video and no rotating tabs.
  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const apply = () => setReducedMotion(query.matches);
    apply();
    query.addEventListener('change', apply);
    return () => query.removeEventListener('change', apply);
  }, []);

  useEffect(() => {
    const video = demoRef.current;
    if (!video) return;
    if (!demoPlays) { video.pause(); return; }
    // Play only while the demo is on screen, so it costs nothing below the fold.
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) void video.play().catch(() => {});
      else video.pause();
    }, { threshold: 0.25 });
    observer.observe(video);
    return () => observer.disconnect();
  }, [demoPlays]);

  // The tabs turn by themselves once through, until one is chosen or the
  // panel is touched. They wait while the pointer or the keyboard focus is on them.
  useEffect(() => {
    if (pinned || resting || reducedMotion) return;
    const timer = setInterval(() => {
      turnsRef.current += 1;
      if (turnsRef.current >= SHOTS.length) setPinned(true);
      setActive((i) => (i + 1) % SHOTS.length);
    }, ROTATE_MS);
    return () => clearInterval(timer);
  }, [pinned, resting, reducedMotion]);

  // On a narrow screen the row of tabs scrolls sideways: keep the open tab in view.
  useEffect(() => {
    const row = tabsRef.current;
    const tab = row?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!row || !tab || row.scrollWidth <= row.clientWidth) return;
    row.scrollLeft = tab.offsetLeft - (row.clientWidth - tab.offsetWidth) / 2;
  }, [active]);

  useEffect(() => {
    if (!tourOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setTourOpen(false); };
    window.addEventListener('keydown', onKey);
    void tourRef.current?.play().catch(() => {});
    return () => window.removeEventListener('keydown', onKey);
  }, [tourOpen]);

  const shot = SHOTS[active];
  const turning = !pinned && !resting && !reducedMotion;

  return (
    <>
      <section id="demo" className={styles.section} aria-labelledby="demo-title">
        <div className={ui.container}>
          <div className={styles.head} data-reveal="">
            <h2 id="demo-title">The whole study session, in one tab</h2>
            <p className={ui.lead}>Read, annotate, ask AI, make flashcards and study with friends. Here is the real app.</p>
          </div>

          <figure className={styles.demoFrame} data-reveal="">
            <video
              ref={demoRef}
              className={styles.demoVideo}
              src="/landing/demo.mp4"
              poster="/landing/demo-poster.jpg"
              muted
              loop
              playsInline
              preload="metadata"
              aria-label="Short demo of Lernro: annotating a PDF, asking AI for a summary, flashcards, a study room and the library"
            />
          </figure>

          <div className={styles.demoBar}>
            <button type="button" className={`${ui.btn} ${ui.quiet}`} onClick={() => setDemoChoice(demoPlays ? 'pause' : 'play')}>
              {demoPlays ? <Pause size={16} aria-hidden="true" /> : <Play size={16} aria-hidden="true" />}
              {demoPlays ? 'Pause the demo' : 'Play the demo'}
            </button>
            <button type="button" className={`${ui.btn} ${styles.tourButton}`} onClick={() => { setTourEnded(false); setTourOpen(true); }}>
              <Play size={16} aria-hidden="true" />
              Watch the 40-second tour <small>with sound</small>
            </button>
          </div>
        </div>

        <div
          className={`${ui.container} ${styles.showcase}`}
          onPointerEnter={() => setResting(true)}
          onPointerLeave={() => setResting(false)}
          onPointerDown={() => setPinned(true)}
          onFocus={() => setResting(true)}
          onBlur={() => setResting(false)}
        >
          <div ref={tabsRef} className={styles.tabs} role="tablist" aria-label="Lernro features">
            {SHOTS.map((s, i) => {
              const Icon = s.icon;
              return (
                <button
                  key={s.id}
                  type="button"
                  role="tab"
                  id={`shot-tab-${s.id}`}
                  aria-selected={i === active}
                  aria-controls="shot-panel"
                  className={i === active ? styles.tabActive : styles.tab}
                  onClick={() => { setActive(i); setPinned(true); }}
                >
                  <Icon size={16} aria-hidden="true" /> {s.label}
                  {i === active && turning && <span key={active} className={styles.progress} />}
                </button>
              );
            })}
          </div>

          <div id="shot-panel" role="tabpanel" aria-labelledby={`shot-tab-${shot.id}`} className={styles.panel}>
            <div className={styles.panelText}>
              <h3>{shot.title}</h3>
              <p>{shot.text}</p>
            </div>
            <figure className={styles.shotStack} data-slot="demo-shots" data-kind="product">
              {SHOTS.map((s, i) => (
                <Image
                  key={s.id}
                  src={`/landing/shots/${s.id}-view.webp`}
                  alt={`${s.label}: ${s.title}`}
                  width={1380}
                  height={900}
                  sizes="(max-width: 960px) 94vw, 860px"
                  className={i === active ? styles.shotVisible : styles.shot}
                  loading={i === 0 ? 'eager' : 'lazy'}
                  aria-hidden={i !== active}
                />
              ))}
            </figure>
          </div>
        </div>
      </section>

      {tourOpen && (
        <div className={styles.modal} role="dialog" aria-modal="true" aria-label="Lernro tour video" onClick={() => setTourOpen(false)}>
          <div className={styles.modalBody} onClick={(e) => e.stopPropagation()}>
            <button type="button" className={styles.close} onClick={() => setTourOpen(false)} aria-label="Close video"><X size={18} aria-hidden="true" /></button>
            <video
              ref={tourRef} src="/landing/tour.mp4" poster="/landing/tour-poster.jpg" controls playsInline className={styles.tourVideo}
              onEnded={() => setTourEnded(true)} onPlay={() => setTourEnded(false)}
            />
            {tourEnded && (
              <Link href="/register" className={`${ui.btn} ${ui.primary} ${styles.tourCta}`}>Get Started Free</Link>
            )}
          </div>
        </div>
      )}
    </>
  );
}
