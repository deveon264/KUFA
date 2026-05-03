export default function Problem() {
  return (
    <div className="relative w-screen h-screen overflow-hidden bg-bg text-ink font-body">
      <div className="absolute top-0 left-0 w-[42vw] h-full bg-primary" />
      <div className="absolute top-[6vh] left-[6vw] right-[6vw] flex justify-between text-muted">
        <span className="font-body text-[1.2vw] tracking-[0.4em] uppercase text-cream/80">02 — The Problem</span>
        <span className="font-body text-[1.2vw] tracking-[0.4em] uppercase">KUFA</span>
      </div>

      <div className="absolute top-[22vh] left-[6vw] w-[34vw] text-cream">
        <p className="font-body text-[1.4vw] tracking-[0.3em] uppercase text-accent">Today</p>
        <h2 className="font-display text-[7vw] leading-[0.9] tracking-tight mt-[2vh] [text-wrap:balance]">
          Trade is loud. Trust is thin.
        </h2>
        <p className="font-body text-[1.6vw] leading-relaxed mt-[4vh] text-cream/80 [text-wrap:pretty]">
          Most Namibian commerce lives in scattered Facebook groups, WhatsApp chains, and street-corner deals.
        </p>
      </div>

      <div className="absolute top-[22vh] right-[6vw] w-[42vw]">
        <div className="border-t border-ink/20 pt-[3vh]">
          <p className="font-display text-[5vw] leading-none tracking-tight text-primary">Fragmented</p>
          <p className="font-body text-[1.5vw] mt-[1vh] text-muted leading-snug">
            Buyers hop between five apps to find one product.
          </p>
        </div>
        <div className="border-t border-ink/20 pt-[3vh] mt-[5vh]">
          <p className="font-display text-[5vw] leading-none tracking-tight text-primary">Untrusted</p>
          <p className="font-body text-[1.5vw] mt-[1vh] text-muted leading-snug">
            No verified sellers, no recourse, no shared reputation.
          </p>
        </div>
        <div className="border-t border-b border-ink/20 py-[3vh] mt-[5vh]">
          <p className="font-display text-[5vw] leading-none tracking-tight text-primary">Invisible</p>
          <p className="font-body text-[1.5vw] mt-[1vh] text-muted leading-snug">
            Small shops have no shelf beyond their physical street.
          </p>
        </div>
      </div>
    </div>
  );
}
