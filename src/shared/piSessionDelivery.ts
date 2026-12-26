export interface PiSessionDeliveryEvent {
  kind: "event";
  id: string;
  time: string;
  task: string;
  taskId: string;
  role: "planning" | "implementation" | "review" | "friction";
  creatorRequestId?: string;
  sessionId: string;
  lane: string | null;
  endedWith: string;
  reply: string;
  truncated: boolean;
  transcript: string;
  raw: string;
}

export interface PiSessionDeliveryMessage {
  kind: "message";
  sender: string;
  decision: boolean;
  duty?: boolean;
  text: string;
  answers?: string[];
  raw: string;
}

export interface PiSessionDeliveryNotice {
  kind: "notice";
  text: string;
  raw: string;
}

export interface PiSessionDelivery {
  inputs: Array<PiSessionDeliveryEvent | PiSessionDeliveryMessage | PiSessionDeliveryNotice>;
}
