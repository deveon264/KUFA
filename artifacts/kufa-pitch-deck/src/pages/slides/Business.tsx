export default function Business() {
  return (
    <div className="relative w-screen h-screen overflow-hidden bg-bg text-ink font-body">
      <div className="absolute left-0 top-0 h-full w-[6vw] bg-accent" />

      <div className="absolute top-[6vh] left-[10vw] right-[6vw] flex justify-between text-muted">
        <span className="font-body text-[1.2vw] tracking-[0.4em] uppercase">06 — Business Model</span>
        <span className="font-body text-[1.2vw] tracking-[0.4em] uppercase">KUFA</span>
      </div>

      <div className="absolute top-[16vh] left-[10vw] w-[55vw]">
        <h2 className="font-display text-[5.5vw] leading-[0.9] tracking-tight [text-wrap:balance]">
          Free to list. <span className="text-primary">Paid to stand out.</span>
        </h2>
      </div>

      <div className="absolute bottom-[12vh] left-[10vw] right-[6vw] grid grid-cols-3 gap-[3vw]">
        <div>
          <p className="font-display text-[2vw] tracking-[0.05em] text-accent">01</p>
          <p className="font-display text-[2.6vw] leading-tight tracking-tight mt-[1.5vh]">Promoted listings</p>
          <p className="font-body text-[1.4vw] leading-snug mt-[2vh] text-muted [text-wrap:pretty]">
            Sellers boost individual items to the top of relevant search and category feeds.
          </p>
        </div>
        <div>
          <p className="font-display text-[2vw] tracking-[0.05em] text-accent">02</p>
          <p className="font-display text-[2.6vw] leading-tight tracking-tight mt-[1.5vh]">Shop subscriptions</p>
          <p className="font-body text-[1.4vw] leading-snug mt-[2vh] text-muted [text-wrap:pretty]">
            Monthly plans unlock branded shopfronts, analytics, and higher product limits.
          </p>
        </div>
        <div>
          <p className="font-display text-[2vw] tracking-[0.05em] text-accent">03</p>
          <p className="font-display text-[2.6vw] leading-tight tracking-tight mt-[1.5vh]">Featured placement</p>
          <p className="font-body text-[1.4vw] leading-snug mt-[2vh] text-muted [text-wrap:pretty]">
            Curated home-page slots and category banners sold to shops and brands.
          </p>
        </div>
      </div>
    </div>
  );
}
