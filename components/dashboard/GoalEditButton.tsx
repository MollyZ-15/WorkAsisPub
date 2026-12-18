"use client";

import { useState } from "react";
import { Pencil } from "lucide-react";
import GoalFormDialog from "@/components/goals/GoalFormDialog";
import { useGoals, type GoalItem } from "@/lib/hooks/useGoals";
import { usePathname } from "next/navigation";
import { modeFromPathname } from "@/lib/mode";
import type { Goal } from "@/lib/goals/goals";

export default function GoalEditButton({ initial, categories }: {
  initial: GoalItem & Pick<Goal, "body">;
  categories: string[];
}) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" aria-label={`编辑目标 ${initial.title}`} title="编辑目标"
      className="flex size-8 flex-none items-center justify-center rounded-lg text-[var(--muted-foreground)] hover:bg-[var(--muted)] focus-visible:outline-2 focus-visible:outline-[var(--primary)]"
      onClick={() => setOpen(true)}><Pencil size={14} aria-hidden="true" /></button>
    {open && <GoalEditor initial={initial} categories={categories} onClose={() => setOpen(false)} />}
  </>;
}

function GoalEditor({ initial, categories, onClose }: {
  initial: GoalItem & Pick<Goal, "body">; categories: string[]; onClose: () => void;
}) {
  const { save } = useGoals(modeFromPathname(usePathname()), false);
  return <GoalFormDialog initial={initial} categories={categories} onSave={save} onClose={onClose} />;
}
