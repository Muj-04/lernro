'use client';

import { Fragment, useEffect, useRef, type CSSProperties } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { ArrowRight, Check, Layers3, Mic, ShieldCheck, Sparkles, Users } from 'lucide-react';
import styles from './LandingHero.module.css';
import ui from '@/app/landing.module.css';
import BrandMark from '@/components/BrandMark';
import LandingNight from '@/components/LandingNight';

/** The headline, one word at a time, so each word can swing into place. */
const HEADLINE = ['Your', 'PDFs,', 'notes,', 'flashcards,', 'and', 'study', 'groups'];

export default function LandingHero() {
  const stageRef = useRef<HTMLDivElement>(null);

  // The screenshot starts tilted back and lies flat as the page scrolls it up.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    let queued = 0;
    const place = () => {
      queued = 0;
      const box = stage.getBoundingClientRect();
      const view = window.innerHeight || 1;
      const done = Math.min(1, Math.max(0, 1 - (box.top - view * 0.12) / (view * 0.62)));
      stage.style.setProperty('--tilt', `${(1 - done) * 22}deg`);
      stage.style.setProperty('--zoom', `${0.9 + done * 0.1}`);
      stage.style.setProperty('--chips', `${(1 - done) * 46}px`);
    };
    const onScroll = () => { if (!queued) queued = requestAnimationFrame(place); };

    place();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      cancelAnimationFrame(queued);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, []);

  return (
    <section className={styles.hero} aria-labelledby="landing-hero-title">
      {/* The moving background: drifting coloured lights and a field of joined points. */}
      <LandingNight />

      <div className={`${ui.container} ${styles.heroInner}`}>
        <div className={styles.copy}>
          <p className={styles.chip}>
            <Sparkles size={15} aria-hidden="true" />
            The Free plan needs no card
          </p>
          <h1 id="landing-hero-title">
            {HEADLINE.map((word, i) => (
              <Fragment key={word}>
                <span className={styles.word} style={{ '--i': i } as CSSProperties}>{word}</span>{' '}
              </Fragment>
            ))}
            <span className={`${styles.word} ${styles.shine}`} style={{ '--i': HEADLINE.length } as CSSProperties}>in one place.</span>
          </h1>
          <p className={`${ui.lead} ${styles.lead}`}>
            Turn every document into an active study space.
          </p>
          <div className={styles.actions}>
            <Link href="/register" className={`${ui.btn} ${ui.primary} ${ui.big}`}>
              Get Started Free <ArrowRight size={19} aria-hidden="true" />
            </Link>
            <Link href="/login" className={`${ui.btn} ${ui.big}`}>
              Sign in to your account
            </Link>
          </div>
        </div>

        {/* A real capture of the workspace, tilted back like a screen on a desk. */}
        <div ref={stageRef} className={styles.stage}>
          <div className={styles.glow} aria-hidden="true" />
          <div className={styles.frame}>
            <figure className={styles.screen} data-slot="hero" data-kind="product">
              <Image
                src="/landing/shots/ai_summary-view.webp"
                alt="The Lernro workspace: a lecture PDF with highlights and pen marks, its pages listed on the left and the AI assistant summarizing the page on the right"
                width={1380}
                height={900}
                preload
                sizes="(max-width: 960px) 94vw, 1180px"
                className={styles.screenImage}
              />
            </figure>
          </div>
          {/* Small labels that float beside the screenshot. They repeat what the page says below. */}
          <div className={styles.floaters} aria-hidden="true">
            <span className={`${styles.floater} ${styles.floaterA}`}><Sparkles size={16} /> AI summary</span>
            <span className={`${styles.floater} ${styles.floaterB}`}><Layers3 size={16} /> Flashcards</span>
            <span className={`${styles.floater} ${styles.floaterC}`}><Users size={16} /> Live study room</span>
            <span className={`${styles.floater} ${styles.floaterD}`}><Mic size={16} /> Voice notes</span>
          </div>
        </div>
      </div>
    </section>
  );
}

/** The sign-up card that used to sit beside the hero. It closes the page now. */
export function LandingClose() {
  return (
    <section className={styles.close} aria-labelledby="landing-close-title">
      <div className={ui.container}>
        <div className={styles.closePanel} data-reveal="">
          <div className={styles.closeLights} aria-hidden="true" />
          <div className={styles.closeCopy}>
            <BrandMark size={52} className={styles.cardLogo} style={{ background: 'none', boxShadow: 'none' }} />
            <h2 id="landing-close-title">Study smarter from your next session.</h2>
            <p className={styles.closeLead}>Create your free workspace and add your first PDF when you&apos;re ready.</p>
            <div className={styles.actions}>
              <Link href="/register" className={`${ui.btn} ${ui.light} ${ui.big}`}>
                Get Started Free <ArrowRight size={19} aria-hidden="true" />
              </Link>
              <Link href="/login" className={`${ui.btn} ${ui.big}`}>
                Sign in to your account
              </Link>
            </div>
          </div>

          <div className={styles.closeFacts}>
            {/* No credit card required: this is what a Free account gets, so nothing a Free account cannot use belongs in the list. */}
            <ul>
              <li><Check size={16} aria-hidden="true" /> Upload and annotate PDFs</li>
              <li><Check size={16} aria-hidden="true" /> Ask AI for summaries and explanations</li>
              <li><Check size={16} aria-hidden="true" /> Create notes and flashcards</li>
              <li><Check size={16} aria-hidden="true" /> Record voice notes on any page</li>
            </ul>
            <p className={styles.cardFoot}><ShieldCheck size={16} aria-hidden="true" /> Secure account-based workspace</p>
          </div>
        </div>
      </div>
    </section>
  );
}
