"use client";

import { useImperativeHandle, useLayoutEffect, type RefObject } from "react";

export interface EditorControl {
  canLeave: () => boolean;
  isDirty: () => boolean;
  startEdit: () => void;
  busy: boolean;
}

export interface EmbeddedEditorProps {
  embedded?: boolean;
  control?: RefObject<EditorControl | null>;
  onBusyChange?: (busy: boolean) => void;
}

// Register after every committed render so parent navigation consults the live draft.
export default function EditorBridge({
  control,
  onBusyChange,
  ...value
}: EmbeddedEditorProps & EditorControl) {
  useImperativeHandle(control, () => value);
  useLayoutEffect(() => {
    onBusyChange?.(value.busy);
  });
  return null;
}
