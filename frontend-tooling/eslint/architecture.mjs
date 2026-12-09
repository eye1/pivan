function variableFor(context, node) {
  let scope = context.sourceCode.getScope(node);
  while (scope) {
    const variable = scope.set.get(node.name);
    if (variable) return variable;
    scope = scope.upper;
  }
  return undefined;
}

function importFor(context, node) {
  if (node?.type !== "Identifier") return undefined;
  const definition = variableFor(context, node)?.defs[0];
  return definition?.type === "ImportBinding" ? definition : undefined;
}

function memberName(node) {
  if (node?.type !== "MemberExpression") return undefined;
  if (!node.computed && node.property.type === "Identifier") return node.property.name;
  if (node.computed && node.property.type === "Literal") return node.property.value;
  return undefined;
}

function isTauriInvoke(context, callee) {
  if (callee.type === "Identifier") {
    const binding = importFor(context, callee);
    return (
      binding?.parent.source.value === "@tauri-apps/api/core" &&
      binding.node.type === "ImportSpecifier" &&
      binding.node.imported.name === "invoke"
    );
  }
  if (memberName(callee) !== "invoke") return false;
  const binding = importFor(context, callee.object);
  return (
    binding?.parent.source.value === "@tauri-apps/api/core" &&
    binding.node.type === "ImportNamespaceSpecifier"
  );
}

export const noRawTauriInvoke = {
  meta: {
    type: "problem",
    docs: { description: "Keep raw Tauri invoke transport out of UI/lifecycle owners" },
    schema: [],
  },
  create(context) {
    return {
      CallExpression(node) {
        if (isTauriInvoke(context, node.callee)) {
          context.report({
            node,
            message:
              "Components, surfaces and hooks must use typed services/ wrappers, not raw Tauri invoke() calls.",
          });
        }
      },
    };
  },
};

const nativeTransportModules = new Set(["@tauri-apps/api/core", "@tauri-apps/api/event"]);
const nativeTransportSeam = "src/services/nativeTransport.ts";

export const nativeTransportOnlyThroughSeam = {
  meta: {
    type: "problem",
    docs: { description: "Route Tauri invoke/listen/emit through services/nativeTransport" },
    schema: [],
  },
  create(context) {
    const filename = (context.filename ?? "").replaceAll("\\", "/");
    if (filename.endsWith(nativeTransportSeam)) return {};
    function check(node, source) {
      if (typeof source?.value === "string" && nativeTransportModules.has(source.value))
        context.report({
          node,
          message: `Import native invoke/listen/emit from services/nativeTransport, not ${source.value} (T1896 demo transport seam).`,
        });
    }
    return {
      ImportDeclaration(node) {
        check(node, node.source);
      },
      ExportNamedDeclaration(node) {
        check(node, node.source);
      },
      ExportAllDeclaration(node) {
        check(node, node.source);
      },
      ImportExpression(node) {
        check(node, node.source);
      },
    };
  },
};

export function isReactUseEffect(context, node) {
  const callee = node.callee;
  if (callee.type === "Identifier") {
    const binding = importFor(context, callee);
    return (
      binding?.parent.source.value === "react" &&
      binding.node.type === "ImportSpecifier" &&
      binding.node.imported.name === "useEffect"
    );
  }
  if (memberName(callee) !== "useEffect") return false;
  const binding = importFor(context, callee.object);
  return (
    binding?.parent.source.value === "react" &&
    ["ImportDefaultSpecifier", "ImportNamespaceSpecifier"].includes(binding.node.type)
  );
}

const userIntentNames = new Set([
  "tabActivated",
  "tabClosed",
  "editorOpened",
  "cockpitShown",
  "cockpitHidden",
  "recentsPickerShown",
  "recentsPickerHidden",
  "liveSessionChanged",
  "taskOpened",
  "selectionCleared",
  "sidebarViewChanged",
  "filesSubtabChanged",
  "cockpitRailPanelSet",
  "appSettingsOpened",
  "appSettingsClosed",
  "epicSelected",
  "taskBrowsed",
  "kanbanDetailOpened",
  "kanbanDetailClosed",
  "sidebarHiddenSet",
  "tabOpened",
  "logPreviewOpened",
  "gitDiffTabOpened",
  "tabMarkdownModeChanged",
  "globalMarkdownModeChanged",
  "gitRepositoryRevealed",
  "gitRepositoryRevealDismissed",
  "fileBrowserRevealRequested",
  "fileBrowserDirectoryRevealed",
  "workspaceBrowserRevealed",
  "cockpitAiToolInspected",
  "cockpitAiMessageInspected",
  "cockpitAiSelectionChanged",
  "cockpitAiActivityCategoryEnabledSet",
  "cockpitAiToolGroupEnabledSet",
  "smokeScreenshotSelected",
  "openFile",
  "openBuiltInAsset",
  "openTaskArtifactForTask",
  "openTaskByPath",
  "revealDirectoryInFileBrowser",
  "revealFileInProjectBrowser",
  "chooseSmokeScreenshot",
  "inspectCockpitAiTool",
]);

export function dispatchedUserAction(context, node) {
  if (!(
    (node.callee.type === "Identifier" && node.callee.name === "dispatch") ||
    memberName(node.callee) === "dispatch"
  ))
    return undefined;
  const action = node.arguments[0];
  if (action?.type !== "CallExpression") return undefined;
  const callee = action.callee;
  const imported = importFor(context, callee)?.node;
  const name =
    callee.type === "Identifier"
      ? imported?.type === "ImportSpecifier"
        ? imported.imported.name
        : callee.name
      : memberName(callee);
  return typeof name === "string" && (/^user[A-Z]/.test(name) || userIntentNames.has(name))
    ? name
    : undefined;
}

function isFunction(node) {
  return ["ArrowFunctionExpression", "FunctionExpression", "FunctionDeclaration"].includes(
    node.type,
  );
}

function effectCallback(context, node) {
  while (node?.type === "TSAsExpression") node = node.expression;
  if (!node) return undefined;
  if (isFunction(node)) return node;
  if (node.type !== "Identifier") return undefined;
  const variable = variableFor(context, node);
  if (
    !variable ||
    variable.defs.length !== 1 ||
    variable.references.some((reference) => reference.isWrite() && !reference.init)
  )
    return undefined;
  const definition = variable.defs[0];
  if (definition.type === "FunctionName") return definition.node;
  if (
    definition.type === "Variable" &&
    definition.parent.kind === "const" &&
    definition.node.init &&
    isFunction(definition.node.init)
  )
    return definition.node.init;
  return undefined;
}

function runsInEffect(node, callbacks) {
  let current = node.parent;
  while (current) {
    if (isFunction(current)) {
      if (callbacks.has(current)) return true;
      const parent = current.parent;
      if (parent?.type === "ReturnStatement" && parent.argument === current) {
        let owner = parent.parent;
        while (owner && !isFunction(owner)) owner = owner.parent;
        return callbacks.has(owner);
      }
      if (parent?.type === "ArrowFunctionExpression" && parent.body === current) {
        return callbacks.has(parent);
      }
      if (!(parent?.type === "CallExpression" && parent.callee === current)) return false;
    }
    current = current.parent;
  }
  return false;
}

export const noUserDispatchInEffect = {
  meta: {
    type: "problem",
    docs: { description: "Forbid user-intent dispatch in React effects (A14, A15)" },
    schema: [],
  },
  create(context) {
    const callbacks = new Set();
    const dispatches = [];
    return {
      CallExpression(node) {
        if (isReactUseEffect(context, node)) {
          const callback = effectCallback(context, node.arguments[0]);
          if (callback) callbacks.add(callback);
        }
        const name = dispatchedUserAction(context, node);
        if (name) dispatches.push({ node, name });
      },
      "Program:exit"() {
        for (const { node, name } of dispatches) {
          if (runsInEffect(node, callbacks))
            context.report({
              node,
              message: `Must not dispatch UI intent action/thunk ${name} inside useEffect. UI intent must only come from direct user gesture handlers (onClick, onKeyDown) or user-gesture thunks (A14, A15).`,
            });
        }
      },
    };
  },
};
