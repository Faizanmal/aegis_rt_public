"""Path confinement checks shared by code generation, collection, and exports."""
from pathlib import Path


def confined(path: Path, root: Path, *, must_exist: bool = False) -> Path:
    root_path = root.absolute()
    candidate = path if path.is_absolute() else Path.cwd() / path
    candidate = candidate.absolute()
    if root_path.is_symlink() or not candidate.is_relative_to(root_path):
        raise ValueError("path is outside the permitted root")
    current = candidate
    while current != root_path:
        if current.exists() and current.is_symlink():
            raise ValueError("symlink paths are not allowed")
        if current.parent == current:
            raise ValueError("path is outside the permitted root")
        current = current.parent
    resolved_root = root_path.resolve()
    resolved = candidate.resolve(strict=must_exist)
    if not resolved.is_relative_to(resolved_root):
        raise ValueError("resolved path escapes the permitted root")
    if must_exist and not resolved.exists():
        raise ValueError("path does not exist")
    return resolved
