export function piImageAttachmentActivityLabel(count: number): string {
  return count === 1 ? "1 image attached" : `${count} images attached`;
}
