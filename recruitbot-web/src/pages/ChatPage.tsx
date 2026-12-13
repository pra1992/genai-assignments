import { AppShell } from "../components/layout/AppShell";
import { useState } from "react";
import { useSearch } from "../hooks/use-search";
import { ChatTopbar } from "../components/features/chat/ChatTopbar";
import { ChatMessages } from "../components/features/chat/ChatMessages";
import { ChatInputBar } from "../components/features/chat/ChatInputBar";

export function ChatPage() {
  const { submitQuery } = useSearch();
  const [query, setQuery] = useState("");
  const submit = (query: string) => {
    if (!query.trim()) return;
    void submitQuery(query);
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
