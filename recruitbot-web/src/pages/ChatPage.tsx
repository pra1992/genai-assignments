import { AppShell } from "../components/layout/AppShell";
import { useState } from "react";
import { useChatStore } from "../lib/stores/chat.store";
import { useSearchStore } from "../lib/stores/search.store";
import { ChatTopbar } from "../components/features/chat/ChatTopbar";
import { ChatMessages } from "../components/features/chat/ChatMessages";
import { ChatInputBar } from "../components/features/chat/ChatInputBar";

export function ChatPage() {
  const addUserMessage = useChatStore((state) => state.addUserMessage);
  const [query, setQuery] = useState("");
  const submit = (query: string) => {
    if (!query.trim() || useSearchStore.getState().isSearching) return;
    addUserMessage(query.trim());
    setQuery("");
  };
  return (
    <AppShell>
      <ChatTopbar />
      <ChatMessages onSubmit={submit} />
      <ChatInputBar query={query} setQuery={setQuery} onSubmit={submit} />
    </AppShell>
  );
}
