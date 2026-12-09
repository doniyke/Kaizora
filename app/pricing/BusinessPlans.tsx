"use client";

// Business plans on the pricing page (Charles 2026-12-09: "incorporate the business plans into the pricing page
// similar to what you would see on Higgsfield"). The three Enterprise tiers are Charles's (lib/enterprise/
// pilotRules.ts): each starts as a 30-day paid pilot by card, and the yearly plan is agreed after it. A custom
// plan is for anyone who needs more. The comparison is the same lists the cards show, so they can't disagree.

import Link from "next/link";
import { ArrowRight, Check, Minus } from "lucide-react";
import { PILOT_DAYS, PILOT_TIERS, type PilotTier } from "@/lib/enterprise/pilotRules";
import { usePilotCheckout } from "@/app/components/enterprise/usePilotCheckout";

/** In every business workspace, whatever the tier (the Enterprise page's "Built to pass procurement"). */
const EVERY_WORKSPACE = [
  "Client libraries and brand kits",
  "Two-step sign-in and company SSO",
  "Activity log and usage reports",
  "Private by default: nothing goes to the marketplace",
];

const CUSTOM = {
  name: "Enterprise",
  price: "Custom",
  pitch: "Your seats, credits and terms, on a yearly contract.",
  includes: ["Seats and credits sized to your teams", "Security review, DPA and invoicing", "Approval steps set per client", "A named contact for onboarding"],
};

const card = "relative flex flex-col rounded-3xl border p-6";

function tierRows(): Array<{ label: string; from: number }> {
  // Each line belongs to the tier that adds it, and every tier above has it too.
  return PILOT_TIERS.flatMap((tier, index) => tier.includes.map((label) => ({ label, from: index })));
}

function TierCard({ tier, index, featured, onStart, starting }: { tier: PilotTier; index: number; featured: boolean; onStart: () => void; starting: boolean }) {
  return (
    <div className={`${card} ${featured ? "border-white/25 bg-[#17171a]" : "border-white/[0.06] bg-[#121214]"}`}>
      {/* On the card's top edge, clear of the title at any width. */}
      {featured && <span className="absolute -top-2.5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-black">Most teams</span>}
      <h3 className="text-sm font-semibold text-gray-200">{tier.name}</h3>
      <p className="mt-3 flex items-baseline gap-1.5">
        <span className="text-4xl font-semibold tracking-tight text-white">${tier.priceUsd.toLocaleString("en-US")}</span>
        <span className="text-sm text-gray-400">first {PILOT_DAYS} days</span>
      </p>
      <p className="mt-2 min-h-10 text-sm text-gray-300">{tier.pitch}</p>
      <p className="mt-3 text-[12px] text-gray-400">
        {tier.credits.toLocaleString("en-US")} credits · {tier.seats} seats
      </p>
      <button
        type="button"
        onClick={onStart}
        disabled={starting}
        className={`mt-5 inline-flex h-11 items-center justify-center rounded-xl text-sm font-semibold transition-colors disabled:opacity-60 ${
          featured ? "bg-rose-600 text-white hover:bg-rose-500" : "border border-white/15 text-gray-100 hover:border-white/30"
        }`}
      >
        {starting ? "Opening checkout…" : `Start the ${tier.name.replace("Enterprise ", "")} pilot`}
      </button>
      <Link href={`/enterprise?pilot=${tier.key}#contact`} className="mt-2 text-center text-xs text-gray-400 underline-offset-4 hover:text-white hover:underline">
        Or talk to us first
      </Link>
      <ul className="mt-5 flex-1 space-y-2 border-t border-white/[0.06] pt-4">
        {index > 0 && <li className="text-[12px] font-semibold text-gray-300">Everything in {PILOT_TIERS[index - 1].name.replace("Enterprise ", "")}, plus:</li>}
        {tier.includes.map((line) => (
          <li key={line} className="flex gap-2 text-[13px] text-gray-300">
            <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-300" aria-hidden /> {line}
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function BusinessPlans() {
  const pilot = usePilotCheckout((tier) => `/pricing?for=business&tier=${tier}`);
  const rows = tierRows();
  const columns = [...PILOT_TIERS.map((tier) => tier.name.replace("Enterprise ", "")), CUSTOM.name];

  return (
    <div>
      {pilot.error && (
        <p role="alert" className="mb-5 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200">
          {pilot.error}
        </p>
      )}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {PILOT_TIERS.map((tier, index) => (
          <TierCard key={tier.key} tier={tier} index={index} featured={index === 1} onStart={() => void pilot.start(tier.key)} starting={pilot.starting === tier.key} />
        ))}
        <div className={`${card} border-white/[0.06] bg-[#121214]`}>
          <h3 className="text-sm font-semibold text-gray-200">{CUSTOM.name}</h3>
          <p className="mt-3 flex items-baseline gap-1.5">
            <span className="text-4xl font-semibold tracking-tight text-white">{CUSTOM.price}</span>
            <span className="text-sm text-gray-400">yearly</span>
          </p>
          <p className="mt-2 min-h-10 text-sm text-gray-300">{CUSTOM.pitch}</p>
          <p className="mt-3 text-[12px] text-gray-400">Everything in Pro</p>
          <Link
            href="/enterprise#contact"
            className="mt-5 inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-white/15 text-sm font-semibold text-gray-100 transition-colors hover:border-white/30"
          >
            Talk to us <ArrowRight className="h-4 w-4" aria-hidden />
          </Link>
          <ul className="mt-7 flex-1 space-y-2 border-t border-white/[0.06] pt-4">
            {CUSTOM.includes.map((line) => (
              <li key={line} className="flex gap-2 text-[13px] text-gray-300">
                <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-300" aria-hidden /> {line}
              </li>
            ))}
          </ul>
        </div>
      </div>

      <p className="mt-5 text-center text-[13px] text-gray-400">
        Every business plan starts with a {PILOT_DAYS}-day paid pilot on the real platform, as if you&apos;d signed. Pay by card and your workspace switches on at once; at
        the end we review the results with you and agree the yearly plan.{" "}
        <Link href="/enterprise/demo" className="text-white underline-offset-4 hover:underline">
          Watch a campaign run first
        </Link>
      </p>

      <section className="mt-12" aria-labelledby="compare-title">
        <h2 id="compare-title" className="text-xl font-semibold tracking-tight md:text-2xl">
          Compare business plans
        </h2>
        <div className="mt-4 overflow-x-auto rounded-2xl border border-white/[0.06] bg-[#121214]">
          <table className="w-full min-w-[640px] text-left text-[13px]">
            <thead>
              <tr className="border-b border-white/[0.06] text-gray-300">
                <th scope="col" className="px-4 py-3 font-medium md:px-6">
                  <span className="sr-only">Feature</span>
                </th>
                {columns.map((name) => (
                  <th key={name} scope="col" className="px-3 py-3 text-center font-semibold text-white">
                    {name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr className="border-b border-white/[0.06]">
                <th scope="row" className="px-4 py-3 font-normal text-gray-300 md:px-6">
                  Price
                </th>
                {PILOT_TIERS.map((tier) => (
                  <td key={tier.key} className="px-3 py-3 text-center tabular-nums text-gray-200">
                    ${tier.priceUsd.toLocaleString("en-US")} first {PILOT_DAYS} days
                  </td>
                ))}
                <td className="px-3 py-3 text-center text-gray-200">Custom, yearly</td>
              </tr>
              <tr className="border-b border-white/[0.06]">
                <th scope="row" className="px-4 py-3 font-normal text-gray-300 md:px-6">
                  Credits for the month
                </th>
                {PILOT_TIERS.map((tier) => (
                  <td key={tier.key} className="px-3 py-3 text-center tabular-nums text-gray-200">
                    {tier.credits.toLocaleString("en-US")}
                  </td>
                ))}
                <td className="px-3 py-3 text-center text-gray-200">Sized to you</td>
              </tr>
              <tr className="border-b border-white/[0.06]">
                <th scope="row" className="px-4 py-3 font-normal text-gray-300 md:px-6">
                  Seats
                </th>
                {PILOT_TIERS.map((tier) => (
                  <td key={tier.key} className="px-3 py-3 text-center tabular-nums text-gray-200">
                    {tier.seats}
                  </td>
                ))}
                <td className="px-3 py-3 text-center text-gray-200">Sized to you</td>
              </tr>
              {[...EVERY_WORKSPACE.map((label) => ({ label, from: 0 })), ...rows].map((row) => (
                <tr key={row.label} className="border-b border-white/[0.06] last:border-0">
                  <th scope="row" className="px-4 py-3 font-normal text-gray-300 md:px-6">
                    {row.label}
                  </th>
                  {columns.map((name, index) => (
                    <td key={name} className="px-3 py-3 text-center">
                      {index >= row.from ? (
                        <Check className="mx-auto h-4 w-4 text-emerald-300" aria-label="Included" />
                      ) : (
                        <Minus className="mx-auto h-4 w-4 text-gray-600" aria-label="Not included" />
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
