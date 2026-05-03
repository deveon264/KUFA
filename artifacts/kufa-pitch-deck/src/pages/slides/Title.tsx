const base = import.meta.env.BASE_URL;

export default function Title() {
  return (
    <div className="relative w-screen h-screen overflow-hidden bg-ink text-cream font-body">
      <img
        src={`${base}hero.png`}
        crossOrigin="anonymous"
        alt=""
        className="absolute inset-0 w-full h-full object-cover opacity-70"
      />
      <div className="absolute inset-0 bg-gradient-to-tr from-ink/95 via-ink/60 to-ink/20" />

      <div className="absolute top-[6vh] left-[6vw] right-[6vw] flex justify-between items-start text-cream/80">
        <span className="font-body text-[1.4vw] tracking-[0.4em] uppercase">Investor Brief</span>
        <span className="font-body text-[1.4vw] tracking-[0.4em] uppercase">2026</span>
      </div>

      <div className="absolute top-[28vh] left-[6vw] right-[6vw]">
        <div className="flex items-center gap-[2vw]">
          <span className="block w-[6vw] h-[0.5vh] bg-accent" />
          <span className="font-body text-[1.4vw] tracking-[0.35em] uppercase text-accent">Namibia's Marketplace</span>
        </div>
        <h1 className="font-display text-[18vw] leading-[0.85] tracking-tighter mt-[2vh] text-cream">
          KUFA
        </h1>
        <p className="font-body text-[1.8vw] mt-[3vh] max-w-[55vw] text-cream/85 [text-wrap:balance] leading-snug">
          A unified mobile marketplace built for Namibian buyers, sellers, and shops.
        </p>
      </div>

      <div className="absolute right-[6vw] bottom-[6vh] text-right text-cream/60">
        <p className="font-body text-[1.2vw] tracking-[0.3em] uppercase">Series Seed · Windhoek</p>
      </div>
    </div>
  );
}
