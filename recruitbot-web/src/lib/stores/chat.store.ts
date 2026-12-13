import { create } from "zustand";
import type { ReactNode } from "react";

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: ReactNode;
  timestamp?: Date;
}

interface ChatState {
  messages: ChatMessage[];
  revision: number;
  addMessage: (message: ChatMessage) => void;
  addUserMessage: (text: string) => void;
  addBotMessage: (content: ReactNode) => void;
  clearMessages: () => void;
}

export const useChatStore = create<ChatState>((set) => ({
  messages: [],
  revision: 0,
  addMessage: (message) => set((state) => ({ messages: [...state.messages, message] })),
  addUserMessage: (text) => set((state) => ({
    messages: [...state.messages, { id: crypto.randomUUID(), role: "user", content: text, timestamp: new Date() }]
  })),
  addBotMessage: (content) => set((state) => ({
    messages: [...state.messages, { id: crypto.randomUUID(), role: "assistant", content, timestamp: new Date() }]
  })),
  clearMessages: () => set((state) => ({ messages: [], revision: state.revision + 1 }))
}));
