from __future__ import annotations


def classification_failure(path, category, kind, reason):
    return {"path": str(path), "category": category, "kind": kind, "verdict": "kept",
            "reasons": [reason], "owner": None, "unowned": None, "inUse": []}


def measured_item(item, measurement, category, nested, protected):
    if category:
        item["category"] = category
    item.update(allocatedBytes=measurement.allocated, complete=measurement.complete,
                shared=measurement.shared)
    if not measurement.complete:
        item["incompleteReasons"] = measurement.reasons[:5]
    if nested:
        item["excludesNested"] = len(nested)
    if protected and item["verdict"] == "candidate":
        item.update(verdict="kept", reasons=[protected])
    return item


def closed_untracked(items, tracked):
    result = []
    for item in items:
        owner = item.get("owner") or {}
        if item.get("kind") != "worktree" or owner.get("status") not in ("✅ Done", "❌ Cancelled"):
            continue
        row = tracked.get(item["path"]) if tracked is not None else None
        if tracked is None:
            reason = "scheduler retention view unavailable"
        elif row is None:
            reason = "scheduler retention does not track this worktree"
        elif row.get("state") in ("skipped", "failed"):
            reason = f"scheduler retention will not remove it: {row.get('reason', 'unknown reason')}"
        else:
            continue
        result.append({"path": item["path"], "owner": owner, "allocatedBytes": item["allocatedBytes"],
                       "verdict": item["verdict"], "reason": reason[:400]})
    return sorted(result, key=lambda value: -value["allocatedBytes"])


def reclaimable(item):
    return item["verdict"] == "candidate" and item["category"] != "artifacts"


def summarize(items, top, order, labels):
    seen = {key for item in items if not reclaimable(item) for key in item["shared"]}
    categories = {}
    for category in order:
        rows = [item for item in items if item["category"] == category]
        gain = 0
        for item in sorted(rows, key=lambda value: -value["allocatedBytes"]):
            if not reclaimable(item):
                continue
            duplicate = sum(blocks for key, blocks in item["shared"].items() if key in seen)
            seen.update(item["shared"])
            gain += item["allocatedBytes"] - duplicate
        candidates = sorted((item for item in rows if item["verdict"] == "candidate"),
                            key=lambda value: -value["allocatedBytes"])
        kept_rows = sorted((item for item in rows if item["verdict"] == "kept"),
                           key=lambda value: -value["allocatedBytes"])
        categories[category] = {
            "label": labels[category],
            "items": len(rows), "candidateCount": len(candidates), "keptCount": len(kept_rows),
            "allocatedBytes": sum(item["allocatedBytes"] for item in rows),
            "candidates": [public(item) for item in candidates[:top]],
            "keptLarge": [public(item) for item in kept_rows[:top]],
            "gainBytes": gain,
            "gainComplete": all(item["complete"] for item in candidates),
        }
    return categories


def public(item):
    return {key: value for key, value in item.items() if key != "shared"}


def incomplete_rows(items):
    return [{"path": item["path"], "category": item["category"], "allocatedBytes": item["allocatedBytes"],
             "reasons": item.get("incompleteReasons", [])} for item in items if not item["complete"]]


def human_bytes(value):
    size = float(value)
    for unit in ("B", "KB", "MB", "GB", "TB"):
        if size < 1024 or unit == "TB":
            return f"{size:.0f} {unit}" if unit == "B" else f"{size:.1f} {unit}"
        size /= 1024
    return f"{value} B"


def age(seconds):
    if seconds is None:
        return "-"
    days, hours = divmod(seconds // 3600, 24)
    return f"{days}d{hours}h" if days else f"{hours}h"


def row(item):
    owner = item.get("owner") or {}
    label = owner.get("task", "")[:5] or (f"unowned:{item['unowned']}" if item.get("unowned") else "-")
    size = human_bytes(item["allocatedBytes"]) + ("" if item["complete"] else "+")
    status = (owner.get("status") or "").split(" ")[-1]
    reason = "; ".join(item.get("reasons", []))[:90]
    return f"  {size:>10}  {label:<14} {status:<11} {age(owner.get('ageSeconds')):>7}  {item['verdict']:<9} {item['path']}\n" \
           f"  {'':>10}  {reason}"


def render(result):
    lines = [f"Storage report {result['generatedAt']} ({result['elapsedSeconds']} s)",
             f"Potential gain: {human_bytes(result['gainBytes'])} (artifacts excluded; each inode counted once)", ""]
    for category in result["categories"].values():
        complete = "" if category["gainComplete"] else " (lower bound)"
        lines.append(f"{category['label']}: {human_bytes(category['allocatedBytes'])} in {category['items']} items, "
                     f"{category['candidateCount']} candidates, gain {human_bytes(category['gainBytes'])}{complete}")
        for title, rows in (("Candidates", category["candidates"]), ("Large kept", category["keptLarge"])):
            if rows:
                lines.append(f" {title}:")
                lines.extend(row(item) for item in rows)
        lines.append("")
    if result["closedUntrackedWorktrees"]:
        lines.append("Closed but untracked worktrees:")
        for item in result["closedUntrackedWorktrees"]:
            lines.append(f"  {human_bytes(item['allocatedBytes']):>10}  {item['owner'].get('task', '')[:5]:<6} "
                         f"{item['path']}\n  {'':>10}  {item['reason'][:120]}")
        lines.append("")
    if result["incomplete"]:
        lines.append(f"Incomplete measurements: {len(result['incomplete'])} (sizes marked + are lower bounds)")
    for note in result["notes"]:
        lines.append(f"Note: {note}")
    lines.append(result["allocatedBytesNote"])
    lines.append(result["excluded"])
    return "\n".join(lines)
