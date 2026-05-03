export default function Ask() {
  return (
    <div className="relative w-screen h-screen overflow-hidden bg-cream text-ink font-body">
      <div className="absolute right-0 top-0 h-full w-[34vw] bg-primary" />
      <div className="absolute top-[18vh] right-[10vw] w-[14vw] h-[14vw] rounded-full bg-accent" />

      <div className="absolute top-[6vh] left-[6vw] right-[6vw] flex justify-between text-muted">
        <span className="font-body text-[1.2vw] tracking-[0.4em] uppercase">09 — The Ask</span>
        <span className="font-body text-[1.2vw] tracking-[0.4em] uppercase text-cream/80">KUFA</span>
      </div>

      <div className="absolute top-[16vh] left-[6vw] w-[52vw]">
        <p className="font-body text-[1.4vw] tracking-[0.3em] uppercase text-primary">Seed round</p>
        <h2 className="font-display text-[7vw] leading-[0.88] tracking-tight mt-[2vh] [text-wrap:balance]">
          Raising <span className="text-accent">N$15M</span> to own Namibian commerce.
        </h2>
        <p className="font-body text-[1.5vw] leading-snug mt-[3vh] text-muted w-[44vw] [text-wrap:pretty]">
          18-month runway to reach national coverage, in-app payments, and a sustainable subscription base.
        </p>
      </div>

      <div className="absolute bottom-[10vh] left-[6vw] w-[52vw]">
        <p className="font-body text-[1.2vw] tracking-[0.35em] uppercase text-muted mb-[2.5vh]">Use of funds</p>
        <div className="grid grid-cols-3 gap-[2.5vw]">
          <div className="border-t-[0.4vh] border-ink pt-[2vh]">
            <p className="font-display text-[3.2vw] leading-none tracking-tight">45%</p>
            <p className="font-display text-[1.7vw] leading-tight tracking-tight mt-[1.5vh]">Hiring</p>
            <p className="font-body text-[1.15vw] leading-snug mt-[1vh] text-muted [text-wrap:pretty]">
              Engineering, growth, and city-level ops leads.
            </p>
          </div>
          <div className="border-t-[0.4vh] border-accent pt-[2vh]">
            <p className="font-display text-[3.2vw] leading-none tracking-tight">35%</p>
            <p className="font-display text-[1.7vw] leading-tight tracking-tight mt-[1.5vh]">Growth</p>
            <p className="font-body text-[1.15vw] leading-snug mt-[1vh] text-muted [text-wrap:pretty]">
              Field onboarding, brand, and seller acquisition across regions.
            </p>
          </div>
          <div className="border-t-[0.4vh] border-primary pt-[2vh]">
            <p className="font-display text-[3.2vw] leading-none tracking-tight">20%</p>
            <p className="font-display text-[1.7vw] leading-tight tracking-tight mt-[1.5vh]">Infra</p>
            <p className="font-body text-[1.15vw] leading-snug mt-[1vh] text-muted [text-wrap:pretty]">
              Payments, trust &amp; safety tooling, and platform reliability.
            </p>
          </div>
        </div>
      </div>

      <div className="absolute top-[40vh] right-[8vw] w-[22vw] text-cream text-right z-10">
        <p className="font-body text-[1.1vw] tracking-[0.35em] uppercase text-cream/80">Target close</p>
        <p className="font-display text-[3vw] leading-tight tracking-tight mt-[1.5vh]">Q3 2026</p>
        <div className="mt-[2vh] flex justify-end">
          <span className="block w-[5vw] h-[0.4vh] bg-cream/70" />
        </div>
        <p className="font-body text-[1.15vw] leading-snug mt-[2vh] text-cream/85 [text-wrap:pretty]">
          Lead investor secured · room for strategic partners across Africa &amp; fintech.
        </p>
      </div>
    </div>
  );
}
