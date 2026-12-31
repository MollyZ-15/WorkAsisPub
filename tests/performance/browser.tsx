import { createRoot } from "react-dom/client";
import Timeline from "@/components/timeline/Timeline";
createRoot(document.getElementById("root")!).render(<Timeline initialDate="2026-12-30" initialId="2026-12" />);
