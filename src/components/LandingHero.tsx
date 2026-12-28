import Image from 'next/image';
import Link from 'next/link';
import { ArrowRight, Check, ShieldCheck } from 'lucide-react';
import styles from './LandingHero.module.css';
import ui from '@/app/landing.module.css';
import BrandMark from '@/components/BrandMark';
import LandingNight from '@/components/LandingNight';

export default function LandingHero() {
  return (
    <section className={styles.hero} aria-labelledby="landing-hero-title">
      {/* The moving background: drifting purple lights and a field of joined points. */}
      <LandingNight />

      <div className={`${ui.container} ${styles.heroGrid}`}>
        <div className={styles.copy}>
          <h1 id="landing-hero-title">
            Your PDFs, notes, flashcards, and study groups <span className={styles.shine}>in one place.</span>
          </h1>
          <p className={ui.lead}>
            Turn every document into an active study space.
          </p>
          <div className={styles.actions}>
            <Link href="/register" className={`${ui.btn} ${ui.primary}`}>
              Get Started Free <ArrowRight size={18} aria-hidden="true" />
            </Link>
            <Link href="/login" className={ui.btn}>
              Sign in to your account
            </Link>
          </div>
          <p className={styles.terms}>The Free plan needs no card.</p>
        </div>

        {/* A real capture of the workspace, cropped to the work area. */}
        <div className={styles.stage}>
          <div className={styles.glow} aria-hidden="true" />
          <div className={styles.frame}>
        <figure className={styles.screen} data-slot="hero" data-kind="product">
          <Image
            src="/landing/shots/ai_summary-view.webp"
            alt="The Lernro workspace: a lecture PDF with highlights and pen marks, its pages listed on the left and the AI assistant summarizing the page on the right"
            width={1380}
            height={900}
            preload
            sizes="(max-width: 960px) 94vw, 62vw"
            className={styles.screenImage}
          />
        </figure>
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
      <div className={`${ui.container} ${styles.closeGrid}`} data-reveal="">
        <div className={styles.closeCopy}>
          <BrandMark size={46} className={styles.cardLogo} style={{ background: 'none', boxShadow: 'none' }} />
          <h2 id="landing-close-title">Study smarter from your next session.</h2>
          <p className={ui.lead}>Create your free workspace and add your first PDF when you&apos;re ready.</p>
          <div className={styles.actions}>
            <Link href="/register" className={`${ui.btn} ${ui.primary}`}>
              Get Started Free <ArrowRight size={18} aria-hidden="true" />
            </Link>
            <Link href="/login" className={ui.btn}>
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
    </section>
  );
}
