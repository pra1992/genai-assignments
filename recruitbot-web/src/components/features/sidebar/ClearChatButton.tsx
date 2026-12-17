import { X } from "lucide-react";
import { useChatStore } from "../../../lib/stores/chat.store";
import { useSearchStore } from "../../../lib/stores/search.store";
import { cancelSearchRequest } from "../../../lib/api/search-request";

export function ClearChatButton() {
  const clearMessages = useChatStore((state) => state.clearMessages);
  const clear = () => {
    cancelSearchRequest();
    useSearchStore.getState().setSearching(false);
    clearMessages();
  };
  return (
    <button className="clear-chat" type="button" onClick={clear}>
      <X size={16} aria-hidden="true" /> Clear chat
    </button>
  );
}
