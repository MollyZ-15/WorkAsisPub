import React from "react";
import { createRoot } from "react-dom/client";
import ChatFab from "@/components/shell/ChatFab";

createRoot(document.getElementById("root")!).render(<ChatFab initialEnabled />);
