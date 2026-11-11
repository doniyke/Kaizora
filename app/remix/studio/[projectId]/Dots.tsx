/** The studio's "working" sign: three soft pulsing dots (no spinning circle). */
export default function Dots({ size = "sm", label }: { size?: "sm" | "lg"; label?: string }) {
  const dot = size === "lg" ? "w-2 h-2" : "w-1 h-1";
  return (
    <span role={label ? "status" : undefined} aria-label={label} className="inline-flex items-center gap-1" aria-hidden={label ? undefined : true}>
      {[0, 150, 300].map((delay) => (
        <span key={delay} className={`${dot} rounded-full bg-current animate-pulse`} style={{ animationDelay: `${delay}ms` }} />
      ))}
    </span>
  );
}
