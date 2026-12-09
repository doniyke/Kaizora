"use client";

import { Bot } from "lucide-react";

export interface ConversationMessage {
  from: "brand_agent" | "creator_agent" | "brand" | "creator" | "system";
  text: string;
  amount_cents?: number | null;
  at?: string;
}

const SPEAKER: Record<ConversationMessage["from"], (creator: string) => string> = {
  brand_agent: () => "Your agent",
  creator_agent: (creator) => `${creator}'s agent`,
  brand: () => "You",
  creator: (creator) => creator,
  system: () => "KAIZORA",
};

/**
 * The brand's agent and a creator's agent agreeing a price, as a conversation: the brand's side on the
 * left, the creator's on the right. The same transcript the campaign page keeps.
 */
export default function AgentConversation({ creator, messages }: { creator: string; messages: ConversationMessage[] }) {
  return (
    <ol className="space-y-2.5">
      {messages.map((m, index) => {
        const creatorSide = m.from === "creator_agent" || m.from === "creator";
        const agent = m.from === "brand_agent" || m.from === "creator_agent";
        return (
          <li key={`${index}-${m.from}`} className={`flex ${creatorSide ? "justify-end" : "justify-start"} kz-rise`}>
            <div className={`max-w-[85%] ${creatorSide ? "text-right" : ""}`}>
              <p className={`mb-1 flex items-center gap-1.5 text-[11px] text-gray-400 ${creatorSide ? "justify-end" : ""}`}>
                {agent && <Bot className="h-3 w-3" aria-hidden />}
                {SPEAKER[m.from](creator)}
              </p>
              <p
                className={`inline-block rounded-2xl px-3.5 py-2 text-left text-[13px] leading-snug ${
                  creatorSide ? "rounded-tr-md bg-white/[0.08] text-gray-100" : "rounded-tl-md border border-white/[0.08] bg-[#0d0d0f] text-gray-200"
                }`}
              >
                {m.text}
              </p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
