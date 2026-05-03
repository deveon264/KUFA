export default function Solution() {
  return (
    <div className="relative w-screen h-screen overflow-hidden bg-cream text-ink font-body">
      <div className="absolute top-0 right-0 w-[28vw] h-full bg-accent" />
      <div className="absolute bottom-[14vh] right-[6vw] w-[16vw] h-[16vw] rounded-full bg-primary" />

      <div className="absolute top-[6vh] left-[6vw] right-[6vw] flex justify-between text-muted">
        <span className="font-body text-[1.2vw] tracking-[0.4em] uppercase">03 — The Solution</span>
        <span className="font-body text-[1.2vw] tracking-[0.4em] uppercase">KUFA</span>
      </div>

      <div className="absolute top-[24vh] left-[6vw] w-[58vw]">
        <p className="font-body text-[1.4vw] tracking-[0.3em] uppercase text-primary">One App</p>
        <h2 className="font-display text-[8.5vw] leading-[0.88] tracking-tight mt-[2vh] [text-wrap:balance]">
          One marketplace.<span className="text-accent"> Built here.</span>
        </h2>
        <p className="font-body text-[1.7vw] leading-relaxed mt-[5vh] max-w-[52vw] text-ink/75 [text-wrap:pretty]">
          KUFA brings every seller, shop, and listing into a single Namibian-first mobile app — with verified profiles, real-time chat, and location-aware discovery.
        </p>
      </div>

      <div className="absolute bottom-[8vh] left-[6vw] flex items-center gap-[2vw]">
        <span className="block w-[5vw] h-[0.4vh] bg-ink" />
        <span className="font-body text-[1.2vw] tracking-[0.35em] uppercase text-ink/70">Mobile-first · iOS · Android</span>
      </div>
    </div>
  );
}
