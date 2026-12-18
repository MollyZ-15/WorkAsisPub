import React, { useEffect, useState } from "react";
import { useSWRConfig } from "swr";
import { createRoot } from "react-dom/client";
import HabitFormDialog from "@/components/habits/HabitFormDialog";
import Page from "@/app/(main)/habits/[name]/page";

function App() {
  const { mutate } = useSWRConfig();
  useEffect(() => {
    const reload = () => { void mutate(key => typeof key === "string" && key.startsWith("/api/habits"), undefined, { revalidate: true, populateCache: false }).catch(() => {}); };
    window.addEventListener("test-revalidate", reload);
    return () => window.removeEventListener("test-revalidate", reload);
  }, [mutate]);
  const [open, setOpen] = useState(true);
  if (new URLSearchParams(location.search).has("detail")) return <Page />;
  return <div><button onClick={() => setOpen(true)}>Open form</button>{open && <HabitFormDialog initial={{ id: "h_old0001", name: "Old", freq: "daily" }} onClose={() => setOpen(false)} onSave={async () => { throw new Error("unexpected definition save"); }} />}</div>;
}
createRoot(document.getElementById("root")!).render(<App />);
