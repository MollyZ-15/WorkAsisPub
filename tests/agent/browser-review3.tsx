import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import DshPanel from "@/components/ai/DshPanel";
import VaultCard from "@/components/settings/VaultCard";

function App() {
  const [open, setOpen] = useState(true);
  return location.pathname === "/settings" ? <VaultCard /> : open ? <DshPanel ready onClose={() => setOpen(false)} /> : <p>Window closed</p>;
}
createRoot(document.getElementById("root")!).render(<App />);
