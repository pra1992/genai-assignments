import type { ReactNode } from "react";
import { motion } from "framer-motion";

export function BotBubble({ children }: { children: ReactNode }) {
  return (
    <motion.div className="chat-bubble bot-bubble" initial={{ opacity: 0, x: -12 }} animate={{ opacity: 1, x: 0 }}>
      {children}
    </motion.div>
  );
}
