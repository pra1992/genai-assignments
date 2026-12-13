import { AppShell } from "../components/layout/AppShell";
import { useChatStore } from "../lib/stores/chat.store";

export function ChatPage() {
  const messages = useChatStore((state) => state.messages);
  return (
    <AppShell>
      <h1>Candidate search</h1>
      {messages.length === 0 && <p>Welcome to RecruitBot. Search interface setup is ready.</p>}
    </AppShell>
  );
}
