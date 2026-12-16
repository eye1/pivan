const disableDirective = /^eslint-disable(?:-next-line|-line)?(?:\s|$)/u;
const descriptionSeparator = /\s--\s/u;

const requireDisableReason = {
  meta: {
    type: "problem",
    schema: [],
    messages: { missing: "Explain this ESLint disable with ` -- <reason>`." },
  },
  create(context) {
    return {
      Program() {
        for (const comment of context.sourceCode.getAllComments()) {
          const directive = comment.value.trim();
          if (!disableDirective.test(directive)) continue;
          const separator = descriptionSeparator.exec(directive);
          if (separator && directive.slice(separator.index + separator[0].length).trim()) continue;
          context.report({ loc: comment.loc, messageId: "missing" });
        }
      },
    };
  },
};

const ruleName = "require-disable-reason";
export const inlineDirectives = {
  rules: { [ruleName]: requireDisableReason },
  processors: {
    "retain-reason-errors": {
      supportsAutofix: true,
      preprocess: (text) => [text],
      postprocess: ([messages]) =>
        messages.map((message) => {
          if (message.ruleId !== `inline-directives/${ruleName}` || !message.suppressions)
            return message;
          const { suppressions, ...unsuppressed } = message;
          return unsuppressed;
        }),
    },
  },
};
