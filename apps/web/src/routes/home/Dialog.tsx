import { Icon } from "@web/routes/home/Icon";
import { type ReactNode, useLayoutEffect, useRef } from "react";

export function Dialog({
  title,
  className = "",
  close,
  children,
  dismissable = true,
}: {
  title: string;
  className?: string;
  close: () => void;
  children: ReactNode;
  /** Close on a press outside. Leave it off where that could lose typed text. */
  dismissable?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const modal = dialog.current;
    modal?.showModal();
    return () => modal?.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className={`dialog ${className}`}
      aria-labelledby="dialog-title"
      closedby={dismissable ? "any" : "closerequest"}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <header>
        <h2 id="dialog-title">{title}</h2>
        <button type="button" className="close" aria-label="Close" onClick={close}>
          <Icon name="close" />
        </button>
      </header>
      {children}
    </dialog>
  );
}
