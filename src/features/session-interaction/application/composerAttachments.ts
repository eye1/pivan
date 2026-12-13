export async function prepareComposerAttachments<File, Attachment>(
  files: readonly File[],
  ports: {
    prepare: (file: File) => Promise<Attachment>;
    isCurrent: () => boolean;
    add: (attachments: Attachment[]) => void;
    release: (attachments: readonly Attachment[]) => void;
    failed: (error: unknown) => void;
  },
) {
  const results = await Promise.allSettled(files.map(ports.prepare));
  const attachments = results.flatMap((result) =>
    result.status === "fulfilled" ? [result.value] : [],
  );
  const failure = results.find((result) => result.status === "rejected");
  if (!ports.isCurrent() || failure) {
    ports.release(attachments);
    if (failure && ports.isCurrent()) ports.failed(failure.reason);
  } else {
    ports.add(attachments);
  }
}

export interface QueuedAttachmentOwner<Attachment> {
  restore: (attachments: readonly Attachment[]) => void;
  release: (attachments: readonly Attachment[]) => void;
}

export function createQueuedAttachmentHold<Attachment>() {
  const held = new Map<string, Attachment[]>();
  return {
    hold(requestId: string, attachments: readonly Attachment[]) {
      if (attachments.length) held.set(requestId, [...attachments]);
    },
    settle(
      activeId: string | undefined,
      returnedId: string | undefined,
      owner: QueuedAttachmentOwner<Attachment>,
    ) {
      for (const [requestId, attachments] of [...held]) {
        if (activeId === requestId) continue;
        held.delete(requestId);
        if (returnedId === requestId) owner.restore(attachments);
        else owner.release(attachments);
      }
    },
    releaseAll(release: QueuedAttachmentOwner<Attachment>["release"]) {
      const attachments = [...held.values()].flat();
      held.clear();
      release(attachments);
    },
  };
}
