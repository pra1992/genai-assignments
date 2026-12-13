import { useEffect, useRef } from "react";
import { useChatStore } from "../../../lib/stores/chat.store";
import { useSearchStore } from "../../../lib/stores/search.store";
import { LoadingDots } from "../../common/LoadingDots";
import { BotBubble } from "./BotBubble";
import { UserBubble } from "./UserBubble";
import { WelcomeMessage } from "./WelcomeMessage";
import { SuggestionChips } from "./SuggestionChips";

export function ChatMessages({ onSubmit }: { onSubmit: (query: string) => void }) {
  const messages = useChatStore((state) => state.messages);
  const isSearching = useSearchStore((state) => state.isSearching);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, isSearching]);

  return (
    <section className="chat-messages" aria-label="Chat messages">
      {messages.length === 0 && <><WelcomeMessage /><SuggestionChips onSubmit={onSubmit} disabled={isSearching} /></>}
      {messages.map((message) => message.role === "user"
        ? <UserBubble key={message.id} timestamp={message.timestamp}>{message.content}</UserBubble>
        : <BotBubble key={message.id}>{message.content}</BotBubble>)}
      {isSearching && <BotBubble><LoadingDots /></BotBubble>}
      <div ref={endRef} />
    </section>
  );
}
