import { X } from "lucide-react";
import { useChatStore } from "../../../lib/stores/chat.store";

export function ClearChatButton() {
  const clearMessages = useChatStore((state) => state.clearMessages);
  return (
    <button className="clear-chat" type="button" onClick={clearMessages}>
      <X size={16} aria-hidden="true" /> Clear chat
    </button>
  );
}
