/** Shared styles for public marketing and legal pages. */
export const PUBLIC_STYLES = `
  .wrap { max-width: 1120px; margin: 0 auto; padding: 56px 16px; }
  .narrow { max-width: 780px; margin: 0 auto; padding: 48px 16px 72px; }
  h1 { font-family: Cambria, Georgia, serif; font-size: clamp(2rem, 5vw, 3.2rem); line-height: 1.1; margin: 0 0 16px; color: var(--md-text); }
  h2 { font-family: Cambria, Georgia, serif; font-size: clamp(1.4rem, 3vw, 2rem); margin: 0 0 12px; color: var(--md-text); }
  h3 { font-size: 1.05rem; margin: 0 0 6px; color: var(--md-text); }
  p, li { color: var(--md-muted); line-height: 1.65; font-size: 1rem; }
  .lead { font-size: 1.2rem; max-width: 62ch; }
  .hero { background: linear-gradient(135deg, #0b1220 0%, #0f5f59 100%); color: #fff; }
  .hero h1, .hero p { color: #fff; } .hero .lead { color: #cbd5e1; }
  .cta { display: flex; gap: 12px; flex-wrap: wrap; margin-top: 24px; }
  .grid { display: grid; gap: 16px; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); margin-top: 24px; }
  .card { background: var(--md-card); border: 1px solid var(--md-border); border-radius: 16px; padding: 20px; box-shadow: var(--md-shadow); }
  .card p { margin: 0; }
  .num { width: 36px; height: 36px; border-radius: 50%; background: var(--md-primary); color: var(--md-primary-contrast); display: inline-flex;
    align-items: center; justify-content: center; font-weight: 800; margin-bottom: 10px; }
  .band { background: var(--md-card); border-block: 1px solid var(--md-border); }
  .eyebrow { color: var(--md-primary); font-weight: 700; letter-spacing: .08em; text-transform: uppercase; font-size: .8rem; margin-bottom: 8px; }
  .note { border: 1px dashed var(--md-surge); border-radius: 12px; padding: 12px 16px; background: color-mix(in srgb, var(--md-surge) 10%, transparent); }
  .note p { margin: 0; color: var(--md-text); font-size: .9rem; }
  .legal h2 { margin-top: 32px; font-size: 1.3rem; }
  .legal ul { padding-left: 1.2rem; }
  .muted { color: var(--md-muted); font-size: .9rem; }
`;
