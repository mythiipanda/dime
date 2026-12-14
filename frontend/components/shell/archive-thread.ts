import { toast } from "sonner";
import { setThreadArchived } from "../../lib/api";

export function archiveThreadWithUndo(id: string, label: string, reload: () => void): void {
  void setThreadArchived(id, true).then(result => {
    if (!result.ok) {
      toast.error("Could not archive the conversation", { description: result.error || "Try again in a moment." });
      return;
    }
    reload();
    const title = label.length > 60 ? `${label.slice(0, 60)}…` : label;
    toast(`Archived “${title}”`, {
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
          });
        },
      },
    });
  });
}
