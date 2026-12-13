import type { ReactNode } from "react";
import { motion } from "framer-motion";

export function UserBubble({ children, timestamp }: { children: ReactNode; timestamp?: Date }) {
  return (
    <motion.div className="chat-bubble user-bubble" initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }}>
      <div>{children}</div>
      {timestamp && <time dateTime={timestamp.toISOString()}>{timestamp.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false })}</time>}
    </motion.div>
  );
}
