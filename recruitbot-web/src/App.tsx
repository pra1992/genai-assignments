import { BrowserRouter, Route, Routes } from "react-router-dom";
import { Toaster } from "react-hot-toast";
import { TooltipProvider } from "./components/ui/tooltip";
import { IngestionPage } from "./features/ingestion";
import { ChatPage } from "./pages/ChatPage";

export default function App() {
  return (
    <>
      <TooltipProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<ChatPage />} />
            <Route path="/ingestion" element={<IngestionPage />} />
          </Routes>
          <Toaster position="bottom-right" toastOptions={{ style: { background: "var(--card)", color: "var(--card-foreground)", border: "1px solid var(--border)" } }} />
        </BrowserRouter>
      </TooltipProvider>
    </>
  );
}
