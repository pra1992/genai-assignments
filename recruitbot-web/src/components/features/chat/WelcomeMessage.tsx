import { BotBubble } from "./BotBubble";

export function WelcomeMessage() {
  return (
    <BotBubble>
      <h2>Welcome to RecruitBot</h2>
      <p>Describe the candidate you are looking for.</p>
      <ul>
        <li>Vector Search finds similar meanings.</li>
        <li>BM25 Keyword matches search terms.</li>
        <li>Hybrid combines both approaches.</li>
      </ul>
    </BotBubble>
  );
}
