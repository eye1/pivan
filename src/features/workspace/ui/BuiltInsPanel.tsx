import { useEffect, useId, useState, type ReactNode } from "react";
import type { BuiltInAsset } from "../../../shared/builtInAssets";
import { listBuiltInAssets } from "../../../services/builtInAssets";
import { useAppDispatch } from "../../../store/hooks";
import { openBuiltInAsset } from "../../editor/commands";

type Branch = { name: string; children: Branch[]; asset?: BuiltInAsset };
function branches(assets: BuiltInAsset[]): Branch[] {
  const roots: Branch[] = [];
  for (const asset of assets) {
    let siblings = roots;
    const parts = asset.relativePath.split("/");
    for (const [index, name] of parts.entries()) {
      let node = siblings.find((entry) => entry.name === name);
      if (!node) {
        node = { name, children: [] };
        siblings.push(node);
      }
      if (index === parts.length - 1) node.asset = asset;
      siblings = node.children;
    }
  }
  return roots;
}

/** Single-surface disclosure state; buttons retain native Enter/Space and Tab behavior. */
function Disclosure({
  name,
  children,
  initiallyOpen = false,
}: {
  name: string;
  children: ReactNode;
  initiallyOpen?: boolean;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  const id = useId();
  return (
    <div>
      <button
        type="button"
        className="built-in-disclosure"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((value) => !value)}
      >
        <span aria-hidden="true">{open ? "▾" : "▸"}</span>
        {name}
      </button>
      <div id={id} hidden={!open}>
        {children}
      </div>
    </div>
  );
}

function AssetBranches({ nodes }: { nodes: Branch[] }) {
  const dispatch = useAppDispatch();
  return (
    <ul>
      {nodes.map((node) => (
        <li key={node.name}>
          {node.asset ? (
            <button
              type="button"
              className="built-in-leaf"
              title={node.asset.relativePath}
              onClick={() => void dispatch(openBuiltInAsset(node.asset!.key))}
            >
              {node.name}
            </button>
          ) : (
            <Disclosure name={node.name}>
              <AssetBranches nodes={node.children} />
            </Disclosure>
          )}
        </li>
      ))}
    </ul>
  );
}

export function BuiltInsPanel({ visible }: { visible: boolean }) {
  const [assets, setAssets] = useState<BuiltInAsset[] | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!visible || assets) return;
    let disposed = false;
    listBuiltInAssets()
      .then((result) => {
        if (!disposed) {
          setAssets(result);
          setError(false);
        }
      })
      .catch(() => {
        if (!disposed) setError(true);
      });
    return () => {
      disposed = true;
    };
  }, [visible, assets, attempt]);
  return (
    <nav className="built-ins-tree" aria-label="Built-ins">
      {error ? (
        <div role="alert">
          Could not load built-ins.{" "}
          <button
            type="button"
            onClick={() => {
              setError(false);
              setAttempt((value) => value + 1);
            }}
          >
            Retry
          </button>
        </div>
      ) : !assets ? (
        <div role="status">Loading built-ins…</div>
      ) : !assets.length ? (
        <div role="status">No built-ins available.</div>
      ) : (
        <>
          {(
            [
              ["skill", "Skills"],
              ["prompt", "Prompts"],
            ] as const
          ).map(([category, label]) => (
            <Disclosure key={category} name={label} initiallyOpen>
              <AssetBranches
                nodes={branches(assets.filter((asset) => asset.category === category))}
              />
            </Disclosure>
          ))}
        </>
      )}
    </nav>
  );
}
