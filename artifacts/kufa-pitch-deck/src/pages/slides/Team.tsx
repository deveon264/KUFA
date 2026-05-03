export default function Team() {
  const founders = [
    {
      initials: "TN",
      name: "Tangi Nangolo",
      role: "Co-founder & CEO",
      credential: "Ex-MTC product lead; 8 years scaling consumer mobile in Southern Africa.",
      accent: "bg-primary",
      border: "border-primary",
    },
    {
      initials: "AK",
      name: "Aune Kamati",
      role: "Co-founder & CTO",
      credential: "Senior engineer (Jumia, Andela); built marketplace systems serving 2M+ users.",
      accent: "bg-accent",
      border: "border-accent",
    },
    {
      initials: "JS",
      name: "Johannes Shikongo",
      role: "Co-founder & COO",
      credential: "SME operator and former NCCI council member; deep Windhoek seller network.",
      accent: "bg-ink",
      border: "border-ink",
    },
  ];

  return (
    <div className="relative w-screen h-screen overflow-hidden bg-bg text-ink font-body">
      <div className="absolute top-[6vh] left-[6vw] right-[6vw] flex justify-between text-muted">
        <span className="font-body text-[1.2vw] tracking-[0.4em] uppercase">08 — Team</span>
        <span className="font-body text-[1.2vw] tracking-[0.4em] uppercase">KUFA</span>
      </div>

      <div className="absolute top-[14vh] left-[6vw] w-[70vw]">
        <p className="font-body text-[1.4vw] tracking-[0.3em] uppercase text-primary">The founders</p>
        <h2 className="font-display text-[5.5vw] leading-[0.9] tracking-tight mt-[2vh] [text-wrap:balance]">
          Operators who know this market.
        </h2>
      </div>

      <div className="absolute bottom-[10vh] left-[6vw] right-[6vw] grid grid-cols-3 gap-[2.5vw]">
        {founders.map((f) => (
          <div key={f.name} className={`border-t-[0.6vh] ${f.border} pt-[3vh]`}>
            <div
              className={`${f.accent} w-[10vw] h-[10vw] rounded-full flex items-center justify-center text-cream font-display text-[3.4vw] tracking-tight`}
            >
              {f.initials}
            </div>
            <p className="font-display text-[2.4vw] leading-tight tracking-tight mt-[3vh]">{f.name}</p>
            <p className="font-body text-[1.2vw] tracking-[0.3em] uppercase text-muted mt-[1.2vh]">{f.role}</p>
            <p className="font-body text-[1.3vw] leading-snug mt-[2vh] text-muted [text-wrap:pretty]">
              {f.credential}
            </p>
          </div>
        ))}
      </div>
    </div>
  );
}
