export default function Closing() {
  return (
    <div className="relative w-screen h-screen overflow-hidden bg-ink text-cream font-body">
      <div className="absolute top-0 left-0 w-[34vw] h-full bg-accent" />
      <div className="absolute bottom-[14vh] left-[14vw] w-[10vw] h-[10vw] rounded-full bg-primary" />

      <div className="absolute top-[6vh] left-[6vw] right-[6vw] flex justify-between text-cream/70">
        <span className="font-body text-[1.2vw] tracking-[0.4em] uppercase text-ink/80">09 — Build with us</span>
        <span className="font-body text-[1.2vw] tracking-[0.4em] uppercase">KUFA</span>
      </div>

      <div className="absolute top-[20vh] right-[6vw] w-[55vw] text-right">
        <p className="font-body text-[1.4vw] tracking-[0.3em] uppercase text-accent">Partner with KUFA</p>
        <h2 className="font-display text-[7.5vw] leading-[0.88] tracking-tight mt-[3vh] text-cream [text-wrap:balance]">
          Build the marketplace Namibia opens first.
        </h2>
      </div>

      <div className="absolute bottom-[10vh] right-[6vw] text-right">
        <p className="font-body text-[1.5vw] text-cream/80">hello@kufa.app</p>
        <p className="font-body text-[1.5vw] text-cream/80 mt-[1vh]">kufa.app · Windhoek, Namibia</p>
        <div className="mt-[3vh] flex justify-end items-center gap-[1.5vw]">
          <span className="block w-[6vw] h-[0.4vh] bg-cream/60" />
          <span className="font-body text-[1.2vw] tracking-[0.4em] uppercase text-cream/60">Seed Round Open</span>
        </div>
      </div>
    </div>
  );
}
