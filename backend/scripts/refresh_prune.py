import shutil
import time
from pathlib import Path


def prune_stale_refresh_dirs(max_age_s: float = 48 * 3600,
                             exclude: Path | None = None,
                             min_free_bytes: int = 4 * 1024 ** 3) -> list[Path]:
    import tempfile as _tf
    try:
        root = Path(_tf.gettempdir())
    except (FileNotFoundError, OSError):
        root = Path("/tmp")
    now = time.time()
    try:
        free = shutil.disk_usage(root).free
    except OSError:
        free = min_free_bytes
    low_disk = free < min_free_bytes
    pruned: list[Path] = []
    for child in sorted(root.glob("dime-refresh-*")):
        if not child.is_dir():
            continue
        if exclude is not None and child.resolve() == exclude.resolve():
            continue
        try:
            age = now - child.stat().st_mtime
        except OSError:
            continue
        if age < max_age_s and not low_disk:
            continue
        try:
            shutil.rmtree(child)
            pruned.append(child)
        except OSError:
            continue
    if pruned:
        reason = "low disk" if low_disk else f"older than {max_age_s / 3600:.0f}h"
        print(f"pruned {len(pruned)} stale refresh workdir(s) ({reason}): "
              f"{', '.join(c.name for c in pruned)}")
    return pruned


def prune_best_effort(exclude: Path | None = None) -> None:
    try:
        prune_stale_refresh_dirs(exclude=exclude)
    except Exception as exc:
        print(f"warning: refresh workdir pruning failed ({exc!r}); continuing")
