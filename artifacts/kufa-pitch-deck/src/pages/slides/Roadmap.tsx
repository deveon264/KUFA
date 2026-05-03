export default function Roadmap() {
  return (
    <div className="relative w-screen h-screen overflow-hidden bg-cream text-ink font-body">
      <div className="absolute top-[6vh] left-[6vw] right-[6vw] flex justify-between text-muted">
        <span className="font-body text-[1.2vw] tracking-[0.4em] uppercase">07 — Traction &amp; Roadmap</span>
        <span className="font-body text-[1.2vw] tracking-[0.4em] uppercase">KUFA</span>
      </div>

      <div className="absolute top-[14vh] left-[6vw] w-[55vw]">
        <h2 className="font-display text-[5.5vw] leading-[0.9] tracking-tight [text-wrap:balance]">
          Live, growing, expanding.
        </h2>
      </div>

      <div className="absolute bottom-[10vh] left-[6vw] right-[6vw]">
        <div className="grid grid-cols-3 gap-[3vw]">
          <div className="border-t-[0.4vh] border-ink pt-[3vh]">
            <p className="font-body text-[1.2vw] tracking-[0.35em] uppercase text-primary">Shipped</p>
            <p className="font-display text-[2.6vw] leading-tight tracking-tight mt-[2vh]">v1 in market</p>
            <p className="font-body text-[1.35vw] leading-snug mt-[2vh] text-muted [text-wrap:pretty]">
              iOS &amp; Android apps live, with shops, listings, in-app chat, and notifications.
            </p>
          </div>
          <div className="border-t-[0.4vh] border-accent pt-[3vh]">
            <p className="font-body text-[1.2vw] tracking-[0.35em] uppercase text-primary">Now</p>
            <p className="font-display text-[2.6vw] leading-tight tracking-tight mt-[2vh]">Scaling Windhoek</p>
            <p className="font-body text-[1.35vw] leading-snug mt-[2vh] text-muted [text-wrap:pretty]">
              Onboarding shops in the capital, hardening payments, refining trust signals.
            </p>
          </div>
          <div className="border-t-[0.4vh] border-ink pt-[3vh]">
            <p className="font-body text-[1.2vw] tracking-[0.35em] uppercase text-primary">Next 12 months</p>
            <p className="font-display text-[2.6vw] leading-tight tracking-tight mt-[2vh]">National rollout</p>
            <p className="font-body text-[1.35vw] leading-snug mt-[2vh] text-muted [text-wrap:pretty]">
              Coast &amp; north regions, in-app payments, web storefront, paid promotion at scale.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
