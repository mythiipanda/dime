import { toast } from "sonner";
import { setThreadArchived } from "../../lib/api";

export function archiveThreadWithUndo(id: string, label: string, reload: () => void): void {
  void setThreadArchived(id, true).then(result => {
    if (!result.ok) {
      toast.error("Could not archive the conversation", { description: result.error || "Try again in a moment." });
      return;
    }
    reload();
    window.dispatchEvent(new Event("dime:threads-changed"));
    toast(`Archived “${label}”`, {
      id: `archive-${id}`,
      duration: 8000,
      action: {
        label: "Undo",
        onClick: () => {
          void setThreadArchived(id, false).then(undoResult => {
            if (!undoResult.ok) {
              toast.error("Could not restore the conversation", { description: undoResult.error || "Try again in a moment." });
              return;
            }
            reload();
            window.dispatchEvent(new Event("dime:threads-changed"));
          });
        },
      },
    });
  });
}
