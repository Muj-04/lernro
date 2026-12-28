'use client';
import { SUPPORT_EMAIL } from '@/lib/contact';
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import Link from 'next/link';
import { Instrument_Sans } from 'next/font/google';
import {
  PenTool, Mic, Users, Sparkles,
  Check,
} from 'lucide-react';
import LandingHero, { LandingClose } from '@/components/LandingHero';
import LandingShowcase from '@/components/LandingShowcase';
import { createClient } from '@/lib/supabase/client';
import BrandMark from '@/components/BrandMark';
import Wordmark from '@/components/Wordmark';
import '@/components/landing/tokens.css';
import s from './landing.module.css';

// The landing page's display face. The body text keeps the app's own face.
const instrumentSans = Instrument_Sans({
  subsets: ['latin'],
  weight: ['400', '500'],
  variable: '--font-instrument',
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
      <div className={`${s.container} ${s.navInner}`}>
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
  // A soft light follows the pointer across the card.
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty('--spot-x', `${e.clientX - box.left}px`);
    e.currentTarget.style.setProperty('--spot-y', `${e.clientY - box.top}px`);
  };

  return (
    <div
      className={highlight ? `${s.plan} ${s.planFeatured}` : s.plan}
      onPointerMove={onPointerMove}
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
    <div ref={pageRef} className={`${s.page} ${instrumentSans.variable}`} data-scheme="lernro-night">
      <NavBar />

      <main className={s.main}>
        {/* HERO */}
        <LandingHero />

        {/* DEMO: real product video and screenshots */}
        <LandingShowcase />

        {/* ══ FEATURES ══ */}
        <section id="features" className={s.features}>
          <div className={`${s.container} ${s.featuresGrid}`}>
            <div className={s.featuresHead} data-reveal="">
              <h2>Built for deep studying</h2>
              <p className={s.lead}>Every tool you need to go from passive reading to active learning.</p>
            </div>

            <div className={s.rows}>
              {FEATURES.map((f, i) => (
                <div key={f.title} className={s.row} data-reveal="" style={{ '--reveal-delay': `${i * 90}ms` } as CSSProperties}>
                  <h3>{f.icon}{f.title}</h3>
                  <p>{f.desc}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ══ PRICING ══ */}
        <section id="pricing" className={s.pricing}>
          <div className={s.container}>
            <div className={s.splitHead} data-reveal="">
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
