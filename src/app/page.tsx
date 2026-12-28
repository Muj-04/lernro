'use client';
import { SUPPORT_EMAIL } from '@/lib/contact';
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import Link from 'next/link';
import { Plus_Jakarta_Sans } from 'next/font/google';
import {
  PenTool, Mic, Users, Sparkles,
  Check, Highlighter, Languages, Layers3, Library, ListChecks, User,
} from 'lucide-react';
import LandingHero, { LandingClose } from '@/components/LandingHero';
import LandingShowcase from '@/components/LandingShowcase';
import { createClient } from '@/lib/supabase/client';
import BrandMark from '@/components/BrandMark';
import Wordmark from '@/components/Wordmark';
import '@/components/landing/tokens.css';
import s from './landing.module.css';

// The landing page's own face, bold for the headings.
const jakarta = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['500', '600', '700', '800'],
  variable: '--font-jakarta',
  display: 'swap',
});

// ── Auth redirect ─────────────────────────────────────────────────────────────

function useAuthRedirect() {
  const [checking, setChecking] = useState(true);
  useEffect(() => {
    createClient().auth.getUser().then(({ data: { user } }) => {
      if (user) window.location.replace('/workspace');
      else setChecking(false);
    });
  }, []);
  return checking;
}

// ── Smooth-scroll helper ──────────────────────────────────────────────────────

function scrollTo(id: string) {
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  document.getElementById(id)?.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'start' });
}

// ── Data ──────────────────────────────────────────────────────────────────────

const FEATURES = [
  {
    icon: <PenTool size={20} aria-hidden="true" />,
    title: 'PDF Annotation',
    desc: 'Draw, highlight, and take text notes on any PDF. Pen, marker and highlighter on every page.',
  },
  {
    icon: <Mic size={20} aria-hidden="true" />,
    title: 'Voice Notes',
    desc: 'Record audio notes tied to each page. Replay context-aware annotations exactly where you left them.',
  },
  {
    icon: <Users size={20} aria-hidden="true" />,
    title: 'Study Rooms',
    desc: 'Collaborate in real-time with live drawing, voice chat, and shared page navigation for your whole group.',
  },
  {
    icon: <Sparkles size={20} aria-hidden="true" />,
    title: 'AI Assistant',
    desc: 'Summarize chapters, explain concepts, generate flashcards, and quiz yourself.',
  },
] as const;

const FREE_FEATURES    = ['Up to 3 documents', '30 MB voice storage', 'All drawing & note tools', 'AI (3 requests/month)'];
const PREMIUM_FEATURES = ['Unlimited documents', '1 GB voice storage', 'All drawing & note tools', 'AI (300 req/month, 40 a day)', 'Study Rooms (5 members)', 'Invite friends to rooms'];
const PRO_FEATURES     = ['Everything in Premium', '5 GB voice storage', 'AI (1,000 req/month)', 'Study Rooms (20 members)', 'Up to 100 AI requests a day'];

// The strip that slides under the hero: things the app does, nothing more.
const STRIP = [
  { icon: PenTool, label: 'PDF annotation' },
  { icon: Highlighter, label: 'Highlighter and pen' },
  { icon: Mic, label: 'Voice notes' },
  { icon: Sparkles, label: 'AI summaries' },
  { icon: Layers3, label: 'Flashcards' },
  { icon: ListChecks, label: 'Quizzes' },
  { icon: Users, label: 'Live study rooms' },
  { icon: Languages, label: 'Translation' },
  { icon: Library, label: 'Library' },
] as const;

// A small moving picture for each feature tile, in the order of FEATURES.
const TILE_ART = [
  <div key="page" className={s.artPage}>
    <span className={s.artTitle} />
    <span className={s.artLine} />
    <span className={`${s.artLine} ${s.artMarked}`} />
    <span className={s.artLine} />
    <span className={`${s.artLine} ${s.artShort}`} />
    <svg className={s.artCircle} viewBox="0 0 128 40"><ellipse cx="64" cy="20" rx="60" ry="16" /></svg>
    <svg className={s.artCheck} viewBox="0 0 34 34"><path d="M4 19 L13 28 L30 6" /></svg>
  </div>,
  <div key="voice" className={s.artVoice}>
    <div className={s.artWave}>
      {Array.from({ length: 22 }, (_, i) => <i key={i} style={{ '--i': i } as CSSProperties} />)}
    </div>
    <span className={s.artRec}>Recording</span>
  </div>,
  <div key="room" className={s.artRoom}>
    <div className={s.artPeople}>
      <span><User size={26} /></span>
      <span><User size={26} /></span>
      <span><User size={26} /></span>
    </div>
    <span className={s.artLive}>Live</span>
    <svg className={s.artPointer} viewBox="0 0 22 22"><path d="M2 2 L20 9 L12 12 L9 20 Z" /></svg>
    <svg className={`${s.artPointer} ${s.artPointerB}`} viewBox="0 0 22 22"><path d="M2 2 L20 9 L12 12 L9 20 Z" /></svg>
  </div>,
  <div key="chat" className={s.artChat}>
    <span className={s.artAsk}>Explain this concept</span>
    <span className={s.artAnswer}>
      <Sparkles size={18} />
      <i /><i /><i />
    </span>
  </div>,
];
const TILE_CLASS = [
  `${s.tileWide} ${s.tileA}`,
  `${s.tileNarrow} ${s.tileB}`,
  `${s.tileNarrow} ${s.tileC}`,
  `${s.tileWide} ${s.tileD}`,
];

/** A soft light follows the pointer across a card or tile. */
function moveSpot(e: ReactPointerEvent<HTMLElement>) {
  const box = e.currentTarget.getBoundingClientRect();
  e.currentTarget.style.setProperty('--spot-x', `${e.clientX - box.left}px`);
  e.currentTarget.style.setProperty('--spot-y', `${e.clientY - box.top}px`);
}

const PRODUCT_LINKS = [
  { label: 'Dashboard', href: '/dashboard' },
  { label: 'Workspace', href: '/workspace' },
  { label: 'Pricing', href: '/pricing' },
  { label: 'Community', href: '/community' },
];
const ACCOUNT_LINKS = [
  { label: 'Sign In', href: '/login' },
  { label: 'Register', href: '/register' },
  { label: 'Settings', href: '/settings' },
];

// ── Sub-components ────────────────────────────────────────────────────────────

function NavBar() {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 20);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <header className={scrolled ? `${s.nav} ${s.navScrolled}` : s.nav}>
      <div className={s.navInner}>
        {/* Logo */}
        <div className={s.brand}>
          <BrandMark size={34} />
          <span><Wordmark tone="dark" /></span>
        </div>

        <div className={s.navRight}>
          {/* Nav links (hidden on small screens) */}
          <nav className={s.navLinks} aria-label="Sections of this page">
            <button type="button" className={s.navLink} onClick={() => scrollTo('demo')}>Demo</button>
            <button type="button" className={s.navLink} onClick={() => scrollTo('features')}>Features</button>
            <button type="button" className={s.navLink} onClick={() => scrollTo('pricing')}>Pricing</button>
          </nav>

          {/* Auth buttons */}
          <div className={s.navActions}>
            <Link href="/login" className={`${s.btn} ${s.quiet}`}>Sign In</Link>
            <Link href="/register" className={`${s.btn} ${s.primary} ${s.compact}`}>Get Started</Link>
          </div>
        </div>
      </div>
    </header>
  );
}

function PricingCard({
  name, price, sub, features, cta, ctaHref, highlight, order = 0,
}: {
  /** Its place in the row, so the three cards arrive one after another. */
  order?: number;
  name: string; price: string; sub: string;
  badge?: string; features: string[];
  cta: string; ctaHref: string; highlight?: boolean;
}) {
  return (
    <div
      className={highlight ? `${s.plan} ${s.planFeatured}` : s.plan}
      onPointerMove={moveSpot}
      data-reveal=""
      style={{ '--reveal-delay': `${order * 110}ms` } as CSSProperties}
    >
      <h3 className={s.planName}>{name}</h3>
      <p className={s.price}>
        <strong>{price}</strong>
        {sub && <span>{sub}</span>}
      </p>

      <ul className={highlight ? `${s.planList} ${s.planLit}` : s.planList}>
        {features.map((f) => (
          <li key={f}>
            <Check size={16} aria-hidden="true" />
            {f}
          </li>
        ))}
      </ul>

      <Link href={ctaHref} className={highlight ? `${s.btn} ${s.primary}` : s.btn}>
        {cta}
      </Link>
    </div>
  );
}

// ── Page ──────────────────────────────────────────────────────────────────────

export default function LandingPage() {
  const checking = useAuthRedirect();
  const pageRef = useRef<HTMLDivElement>(null);

  // Sections rise into place as they scroll into view. Nothing is hidden unless
  // this runs, and it does not run for visitors who asked for less motion.
  useEffect(() => {
    const page = pageRef.current;
    if (checking || !page) return;
    if (!('IntersectionObserver' in window) || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const timers: number[] = [];
    const seen = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const el = entry.target as HTMLElement;
        seen.unobserve(el);
        el.setAttribute('data-shown', '');
        // Once it has arrived, hand the element back to its own styles (hover and the rest).
        timers.push(window.setTimeout(() => {
          el.removeAttribute('data-reveal');
          el.removeAttribute('data-shown');
        }, 1600));
      }
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.06 });

    page.setAttribute('data-motion', 'on');
    page.querySelectorAll<HTMLElement>('[data-reveal]').forEach((el) => seen.observe(el));
    return () => {
      seen.disconnect();
      timers.forEach((t) => window.clearTimeout(t));
      page.removeAttribute('data-motion');
    };
  }, [checking]);

  if (checking) return null;

  return (
    <div ref={pageRef} className={`${s.page} ${jakarta.variable}`} data-scheme="lernro-night">
      <div className={s.progressBar} aria-hidden="true" />
      <NavBar />

      <main className={s.main}>
        {/* HERO */}
        <LandingHero />

        {/* A moving strip of what the app does. The same things are named in the sections below. */}
        <div className={s.marquee} aria-hidden="true">
          <div className={s.marqueeTrack}>
            {[0, 1].map((copy) => (
              <ul key={copy} className={s.marqueeGroup}>
                {STRIP.map(({ icon: Icon, label }) => (
                  <li key={label} className={s.marqueeItem}><Icon size={18} /> {label}</li>
                ))}
              </ul>
            ))}
          </div>
        </div>

        {/* DEMO: real product video and screenshots */}
        <LandingShowcase />

        {/* ══ FEATURES ══ */}
        <section id="features" className={s.features}>
          <div className={s.container}>
            <div className={s.head} data-reveal="">
              <h2>Built for deep studying</h2>
              <p className={s.lead}>Every tool you need to go from passive reading to active learning.</p>
            </div>

            <div className={s.bento}>
              {FEATURES.map((f, i) => (
                <article
                  key={f.title}
                  className={`${s.tile} ${TILE_CLASS[i]}`}
                  onPointerMove={moveSpot}
                  data-reveal=""
                  style={{ '--reveal-delay': `${(i % 2) * 110}ms` } as CSSProperties}
                >
                  <div className={s.tileArt} aria-hidden="true">{TILE_ART[i]}</div>
                  <div className={s.tileText}>
                    <h3>{f.icon}{f.title}</h3>
                    <p>{f.desc}</p>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* ══ PRICING ══ */}
        <section id="pricing" className={s.pricing}>
          <div className={s.container}>
            <div className={s.head} data-reveal="">
              <h2>Start free, scale when ready</h2>
              <p className={s.lead}>The Free plan needs no card. Upgrade any time.</p>
            </div>

            <div className={s.plans}>
              <PricingCard
                name="Free"
                price="$0"
                sub="forever"
                features={FREE_FEATURES}
                cta="Get Started Free"
                ctaHref="/register"
              />
              <PricingCard
                name="Premium"
                price="$4.99"
                sub="/month"
                features={PREMIUM_FEATURES}
                cta="Start Premium"
                ctaHref="/register"
                highlight
                order={1}
              />
              <PricingCard
                name="Pro"
                price="$13.99"
                sub="/month"
                features={PRO_FEATURES}
                cta="Start Pro"
                ctaHref="/register"
                order={2}
              />
            </div>

            <p className={s.compare}>
              <Link href="/pricing" className={s.textLink}>Compare all plans</Link>
            </p>
          </div>
        </section>

        {/* The sign-up card that used to sit beside the hero closes the page. */}
        <LandingClose />
      </main>

      {/* ══ FOOTER ══ */}
      <footer className={s.footer}>
        <div className={s.container}>
          <div className={s.footerTop}>
            {/* Brand */}
            <div className={s.footerBrand}>
              <div className={s.footerMark}>
                <BrandMark size={44} />
                <span><Wordmark tone="dark" /></span>
              </div>
              <p className={s.footerLine}>
                The collaborative PDF workspace for students who take studying seriously.
              </p>
            </div>

            <div className={s.footerLists}>
              {/* Links */}
              <div>
                <p className={s.footerLabel}>Product</p>
                <ul>
                  {PRODUCT_LINKS.map(({ label, href }) => (
                    <li key={label}><Link href={href} className={s.footerLink}>{label}</Link></li>
                  ))}
                </ul>
              </div>

              {/* Account */}
              <div>
                <p className={s.footerLabel}>Account</p>
                <ul>
                  {ACCOUNT_LINKS.map(({ label, href }) => (
                    <li key={label}><Link href={href} className={s.footerLink}>{label}</Link></li>
                  ))}
                </ul>
              </div>

              {/* Support */}
              <div>
                <p className={s.footerLabel}>Support</p>
                <a href={`mailto:${SUPPORT_EMAIL}`} className={`${s.footerLink} ${s.footerEmail}`}>
                  {SUPPORT_EMAIL}
                </a>
              </div>
            </div>
          </div>

          <div className={s.footerBase}>
            <p>© 2026 Lernro. All rights reserved.</p>
            <p className={s.footerLegal}>
              <Link href="/privacy">Privacy Policy</Link>
              <Link href="/terms">Terms of Service</Link>
            </p>
          </div>
        </div>
      </footer>
    </div>
  );
}
