import { useCallback, useState, type ReactNode } from "react";
import { ConfirmDialog, type ConfirmOptions } from "./ui";

/**
 * `const [dialog, confirm] = useConfirm();` then render `{dialog}` and
 * `if (await confirm({ title, message, tone: "danger" })) ...`. The built-in
 * replacement for `window.confirm`.
 */
export function useConfirm(): [ReactNode, (options: ConfirmOptions) => Promise<boolean>] {
  const [pending, setPending] = useState<{ options: ConfirmOptions; resolve: (ok: boolean) => void } | null>(null);
  const confirm = useCallback(
    (options: ConfirmOptions) =>
      new Promise<boolean>((resolve) => {
        setPending({ options, resolve });
      }),
    [],
  );
  const close = (ok: boolean) => {
    pending?.resolve(ok);
    setPending(null);
  };
  const dialog = (
    <ConfirmDialog
      {...(pending?.options ?? { title: "" })}
      open={pending != null}
      onConfirm={() => close(true)}
      onCancel={() => close(false)}
    />
  );
  return [dialog, confirm];
}
