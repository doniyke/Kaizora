/**
 * The Kaizora phoenix, animated (Charles 2026-11-19, after WonderClip: "I like the logo animation as
 * well. We would use the phoenix. The firebird."). It rises in out of a blur over a fire glow; then a
 * light passes through the bird's own shape every few seconds and embers drift up from it. Still for
 * anyone who asks for reduced motion (globals.css).
 */
const EMBERS = [
  { left: "22%", x: "-10px", delay: "0s", size: 3 },
  { left: "38%", x: "6px", delay: "1.1s", size: 2 },
  { left: "50%", x: "-4px", delay: "0.5s", size: 3 },
  { left: "62%", x: "8px", delay: "1.7s", size: 2 },
  { left: "76%", x: "12px", delay: "0.8s", size: 3 },
  { left: "44%", x: "-14px", delay: "2.3s", size: 2 },
];

const MASK = {
  maskImage: "url(/logo.png)",
  WebkitMaskImage: "url(/logo.png)",
  maskSize: "contain",
  WebkitMaskSize: "contain",
  maskRepeat: "no-repeat",
  WebkitMaskRepeat: "no-repeat",
  maskPosition: "center",
  WebkitMaskPosition: "center",
} as const;

export default function PhoenixMark({ size = 72, embers = true }: { size?: number; embers?: boolean }) {
  return (
    <span aria-hidden className="relative inline-block" style={{ width: size, height: size }}>
      {/* The fire behind it. */}
      <span
        className="kz-phoenix-glow absolute -inset-[45%] rounded-full"
        style={{ background: "radial-gradient(circle, rgba(244,63,94,0.55) 0%, rgba(225,29,72,0.22) 38%, transparent 68%)" }}
      />
      <span className="kz-phoenix-in absolute inset-0">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo.png" alt="" className="w-full h-full object-contain drop-shadow-[0_0_18px_rgba(244,63,94,0.45)]" />
        {/* Light passing through the bird: the logo itself is the mask. */}
        <span
          className="kz-phoenix-pass absolute inset-0"
          style={{
            ...MASK,
            backgroundImage: "linear-gradient(105deg, transparent 35%, rgba(255,236,220,0.95) 50%, transparent 65%)",
            backgroundSize: "250% 100%",
            backgroundPosition: "160% 0",
            mixBlendMode: "screen",
          }}
        />
      </span>
      {embers &&
        EMBERS.map((e, i) => (
          <span
            key={i}
            className="kz-ember absolute bottom-[18%] rounded-full bg-amber-300 shadow-[0_0_6px_rgba(251,146,60,0.9)]"
            style={{ left: e.left, width: e.size, height: e.size, animationDelay: e.delay, ["--kz-ember-x" as string]: e.x }}
          />
        ))}
    </span>
  );
}
