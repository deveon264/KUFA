export default function Market() {
  return (
    <div className="relative w-screen h-screen overflow-hidden bg-ink text-cream font-body">
      <div className="absolute -right-[10vw] -top-[10vw] w-[55vw] h-[55vw] rounded-full bg-primary/30 blur-[2vw]" />
      <div className="absolute -left-[8vw] bottom-[-12vw] w-[40vw] h-[40vw] rounded-full bg-accent/25 blur-[2vw]" />

      <div className="absolute top-[6vh] left-[6vw] right-[6vw] flex justify-between text-cream/70">
        <span className="font-body text-[1.2vw] tracking-[0.4em] uppercase">05 — Market</span>
        <span className="font-body text-[1.2vw] tracking-[0.4em] uppercase">KUFA</span>
      </div>

      <div className="absolute top-[18vh] left-[6vw] w-[40vw]">
        <p className="font-body text-[1.4vw] tracking-[0.3em] uppercase text-accent">Opportunity</p>
        <h2 className="font-display text-[5.5vw] leading-[0.9] tracking-tight mt-[2vh] text-cream [text-wrap:balance]">
          A young, mobile, online country.
        </h2>
        <p className="font-body text-[1.5vw] leading-relaxed mt-[4vh] text-cream/75 [text-wrap:pretty]">
          Namibia's digital economy is growing faster than its physical retail can keep up. SMEs need a place to sell — buyers need a place to look first.
        </p>
      </div>

      <div className="absolute bottom-[10vh] right-[6vw] w-[42vw] grid grid-cols-2 gap-[3vw]">
        <div>
          <p className="font-display text-[8vw] leading-none tracking-tight text-accent">2.6M</p>
          <p className="font-body text-[1.3vw] mt-[1.5vh] text-cream/70 leading-snug">
            Namibians, ~70% under age 35.
          </p>
        </div>
        <div>
          <p className="font-display text-[8vw] leading-none tracking-tight text-cream">110%</p>
          <p className="font-body text-[1.3vw] mt-[1.5vh] text-cream/70 leading-snug">
            Mobile penetration — more SIMs than people.
          </p>
        </div>
        <div>
          <p className="font-display text-[8vw] leading-none tracking-tight text-cream">68%</p>
          <p className="font-body text-[1.3vw] mt-[1.5vh] text-cream/70 leading-snug">
            Internet users, smartphone-led.
          </p>
        </div>
        <div>
          <p className="font-display text-[8vw] leading-none tracking-tight text-accent">90k+</p>
          <p className="font-body text-[1.3vw] mt-[1.5vh] text-cream/70 leading-snug">
            Registered SMEs across the country.
          </p>
        </div>
      </div>
    </div>
  );
}
