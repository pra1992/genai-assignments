import { BrowserRouter, Route, Routes } from "react-router-dom";
import { Toaster } from "react-hot-toast";
import { TooltipProvider } from "./components/ui/tooltip";
import { IngestionPage } from "./features/ingestion";
import { ChatPage } from "./pages/ChatPage";

export default function App() {
  return (
    <div className="dark">
      <TooltipProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<ChatPage />} />
            <Route path="/ingestion" element={<IngestionPage />} />
          </Routes>
          <Toaster position="bottom-right" toastOptions={{ style: { background: "#1e1e28", color: "#f1f1f5" } }} />
        </BrowserRouter>
      </TooltipProvider>
    </div>
  );
}
