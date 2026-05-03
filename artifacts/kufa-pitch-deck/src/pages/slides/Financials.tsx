export default function Financials() {
  return (
    <div className="relative w-screen h-screen overflow-hidden bg-bg text-ink font-body">
      <div className="absolute right-0 top-0 h-full w-[6vw] bg-primary" />

      <div className="absolute top-[6vh] left-[6vw] right-[10vw] flex justify-between text-muted">
        <span className="font-body text-[1.2vw] tracking-[0.4em] uppercase">08 — Financials</span>
        <span className="font-body text-[1.2vw] tracking-[0.4em] uppercase">KUFA</span>
      </div>

      <div className="absolute top-[14vh] left-[6vw] w-[60vw]">
        <p className="font-body text-[1.4vw] tracking-[0.3em] uppercase text-primary">Unit economics &amp; trajectory</p>
        <h2 className="font-display text-[5.5vw] leading-[0.9] tracking-tight mt-[2vh] [text-wrap:balance]">
          A path to <span className="text-accent">N$28M</span> ARR by year 3.
        </h2>
      </div>

      <div className="absolute top-[44vh] left-[6vw] right-[10vw] grid grid-cols-4 gap-[2vw]">
        <div className="border-t-[0.4vh] border-ink pt-[2vh]">
          <p className="font-body text-[1.1vw] tracking-[0.35em] uppercase text-muted">ARPU / shop</p>
          <p className="font-display text-[3.4vw] leading-none tracking-tight mt-[1.5vh]">N$220<span className="text-[1.6vw] text-muted">/mo</span></p>
          <p className="font-body text-[1.15vw] leading-snug mt-[1.5vh] text-muted [text-wrap:pretty]">Blended subscription &amp; promotion spend per active shop.</p>
        </div>
        <div className="border-t-[0.4vh] border-accent pt-[2vh]">
          <p className="font-body text-[1.1vw] tracking-[0.35em] uppercase text-muted">CAC</p>
          <p className="font-display text-[3.4vw] leading-none tracking-tight mt-[1.5vh]">N$140</p>
          <p className="font-body text-[1.15vw] leading-snug mt-[1.5vh] text-muted [text-wrap:pretty]">Field sales &amp; referral-led acquisition in target cities.</p>
        </div>
        <div className="border-t-[0.4vh] border-primary pt-[2vh]">
          <p className="font-body text-[1.1vw] tracking-[0.35em] uppercase text-muted">Gross margin</p>
          <p className="font-display text-[3.4vw] leading-none tracking-tight mt-[1.5vh]">78%</p>
          <p className="font-body text-[1.15vw] leading-snug mt-[1.5vh] text-muted [text-wrap:pretty]">Software-led model with low variable cost per transaction.</p>
        </div>
        <div className="border-t-[0.4vh] border-ink pt-[2vh]">
          <p className="font-body text-[1.1vw] tracking-[0.35em] uppercase text-muted">Payback</p>
          <p className="font-display text-[3.4vw] leading-none tracking-tight mt-[1.5vh]">~7 mo</p>
          <p className="font-body text-[1.15vw] leading-snug mt-[1.5vh] text-muted [text-wrap:pretty]">Cohort recovers CAC well inside the first year of activity.</p>
        </div>
      </div>

      <div className="absolute bottom-[8vh] left-[6vw] right-[10vw]">
        <p className="font-body text-[1.2vw] tracking-[0.35em] uppercase text-muted mb-[2vh]">Projected revenue</p>
        <div className="grid grid-cols-3 gap-[3vw]">
          <div>
            <p className="font-display text-[2vw] tracking-[0.05em] text-accent">Year 1</p>
            <p className="font-display text-[3.6vw] leading-none tracking-tight mt-[1vh]">N$2.4M</p>
            <p className="font-body text-[1.2vw] text-muted mt-[1vh]">~900 paying shops, Windhoek-led.</p>
          </div>
          <div>
            <p className="font-display text-[2vw] tracking-[0.05em] text-accent">Year 2</p>
            <p className="font-display text-[3.6vw] leading-none tracking-tight mt-[1vh]">N$9.6M</p>
            <p className="font-body text-[1.2vw] text-muted mt-[1vh]">Coast &amp; north regions, payments live.</p>
          </div>
          <div>
            <p className="font-display text-[2vw] tracking-[0.05em] text-accent">Year 3</p>
            <p className="font-display text-[3.6vw] leading-none tracking-tight mt-[1vh]">N$28M</p>
            <p className="font-body text-[1.2vw] text-muted mt-[1vh]">National coverage, featured ads at scale.</p>
          </div>
        </div>
      </div>
    </div>
  );
}
