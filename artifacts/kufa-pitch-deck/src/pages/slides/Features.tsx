export default function Features() {
  return (
    <div className="relative w-screen h-screen overflow-hidden bg-bg text-ink font-body">
      <div className="absolute top-[6vh] left-[6vw] right-[6vw] flex justify-between text-muted">
        <span className="font-body text-[1.2vw] tracking-[0.4em] uppercase">04 — Key Features</span>
        <span className="font-body text-[1.2vw] tracking-[0.4em] uppercase">KUFA</span>
      </div>

      <div className="absolute top-[14vh] left-[6vw] w-[60vw]">
        <h2 className="font-display text-[5.5vw] leading-[0.9] tracking-tight [text-wrap:balance]">
          What's inside the app.
        </h2>
      </div>

      <div className="absolute bottom-[10vh] left-[6vw] right-[6vw] grid grid-cols-4 gap-[2.5vw]">
        <div className="border-t-[0.6vh] border-primary pt-[3vh]">
          <p className="font-display text-[2.4vw] leading-tight tracking-tight">Shops</p>
          <p className="font-body text-[1.35vw] leading-snug mt-[2vh] text-muted [text-wrap:pretty]">
            Verified storefronts with branded pages, opening hours, and product catalogs.
          </p>
        </div>
        <div className="border-t-[0.6vh] border-accent pt-[3vh]">
          <p className="font-display text-[2.4vw] leading-tight tracking-tight">Real-time chat</p>
          <p className="font-body text-[1.35vw] leading-snug mt-[2vh] text-muted [text-wrap:pretty]">
            Buyers and sellers negotiate, share photos, and confirm pickups in-app.
          </p>
        </div>
        <div className="border-t-[0.6vh] border-primary pt-[3vh]">
          <p className="font-display text-[2.4vw] leading-tight tracking-tight">Location search</p>
          <p className="font-body text-[1.35vw] leading-snug mt-[2vh] text-muted [text-wrap:pretty]">
            Browse what's nearby first — Windhoek, Walvis Bay, Oshakati, anywhere.
          </p>
        </div>
        <div className="border-t-[0.6vh] border-accent pt-[3vh]">
          <p className="font-display text-[2.4vw] leading-tight tracking-tight">Trust &amp; safety</p>
          <p className="font-body text-[1.35vw] leading-snug mt-[2vh] text-muted [text-wrap:pretty]">
            Verified accounts, ratings, reports, and metadata-stripped photos by default.
          </p>
        </div>
      </div>
    </div>
  );
}
