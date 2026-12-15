import type React from "react";
import type { Message } from "./app-model.js";
import {
  appendStreamingTextDelta,
  appendStreamingThoughtDelta,
  markStreamingMessageComplete,
  markStreamingThoughtComplete,
} from "./app-transcript-stream.js";
import { stringField } from "./state.js";

type StreamingHandlers = {
  assistantMessageIdsByToolCallId: Map<string, string>;
  setLiveModelText: React.Dispatch<React.SetStateAction<string>>;
  setMessages: React.Dispatch<React.SetStateAction<Message[]>>;
  setStatus: (status: string) => void;
};

// Memory fix (2026-12-15): deltas arrive one per stdio chunk (dozens per second) and each one
// re-rendered the transcript through opentui's refcounted native renderer. Coalesce text/thought
// deltas for DELTA_COALESCE_MS into one setMessages() per message; boundaries (reasoning_end,
// tool_call, finish, live-text fallback) flush first so transcript order is preserved. The timer
// always fires within DELTA_COALESCE_MS, so an aborted stream cannot leave stale deltas behind.
const DELTA_COALESCE_MS = 80;
const pendingTextDeltas = new Map<string, string>();
const pendingThoughtDeltas = new Map<string, string>();
let pendingHandlers: StreamingHandlers | undefined;
let flushTimer: ReturnType<typeof setTimeout> | undefined;

export function flushStreamingDeltas(): void {
  if (flushTimer !== undefined) {
    clearTimeout(flushTimer);
    flushTimer = undefined;
  }
  const handlers = pendingHandlers;
  pendingHandlers = undefined;
  if (!handlers) return;
  for (const [assistantMessageId, text] of pendingTextDeltas) {
    handlers.setMessages((current) => appendStreamingTextDelta(current, assistantMessageId, text));
  }
  for (const [assistantMessageId, text] of pendingThoughtDeltas) {
    handlers.setMessages((current) =>
      appendStreamingThoughtDelta(current, assistantMessageId, text),
    );
  }
  pendingTextDeltas.clear();
  pendingThoughtDeltas.clear();
}

function queueDelta(
  bucket: Map<string, string>,
  handlers: StreamingHandlers,
  assistantMessageId: string,
  delta: string,
): void {
  bucket.set(assistantMessageId, (bucket.get(assistantMessageId) ?? "") + delta);
  pendingHandlers = handlers;
  if (flushTimer === undefined) {
    flushTimer = setTimeout(() => {
      flushTimer = undefined;
      flushStreamingDeltas();
    }, DELTA_COALESCE_MS);
  }
}

export function applyModelStreamingEvent(
  payload: Record<string, unknown>,
  handlers: StreamingHandlers,
): void {
  const kind = stringField(payload, "kind");
  const delta = stringField(payload, "delta") ?? "";
  if (kind === "reasoning_start") {
    handlers.setStatus("Streaming model reasoning...");
    return;
  }
  if (kind === "reasoning_delta") {
    const assistantMessageId = stringField(payload, "assistantMessageId");
    if (assistantMessageId && delta) {
      queueDelta(pendingThoughtDeltas, handlers, assistantMessageId, delta);
    }
    handlers.setStatus("Streaming model reasoning...");
    return;
  }
  if (kind === "reasoning_end") {
    flushStreamingDeltas();
    const assistantMessageId = stringField(payload, "assistantMessageId");
    if (assistantMessageId) {
      handlers.setMessages((current) => markStreamingThoughtComplete(current, assistantMessageId));
    }
    handlers.setStatus("Model reasoning received.");
    return;
  }
  if (kind === "tool_call") {
    flushStreamingDeltas();
    rememberStreamingToolMessage(payload, handlers.assistantMessageIdsByToolCallId);
    handlers.setStatus(`Tool ${stringField(payload, "toolName") ?? "tool"} pending.`);
    return;
  }
  if (kind === "tool_input_start" || kind === "tool_input_delta" || kind === "tool_input_end") {
    // provider tool-input deltas are JSON arguments for a future tool call, not assistant text.
    handlers.setStatus(`Preparing tool ${stringField(payload, "toolName") ?? "tool"}...`);
    return;
  }
  if (kind === "text_delta" || (!kind && delta)) {
    const assistantMessageId = stringField(payload, "assistantMessageId");
    if (assistantMessageId && delta) {
      // a global live text buffer renders below tool rows; assistant-scoped deltas
      // keep text/tool/text in the provider's original transcript order.
      queueDelta(pendingTextDeltas, handlers, assistantMessageId, delta);
    } else {
      flushStreamingDeltas();
      handlers.setLiveModelText((current) => `${current}${delta}`);
    }
    handlers.setStatus("Streaming model response...");
    return;
  }
  if (kind === "finish") {
    flushStreamingDeltas();
    const assistantMessageId = stringField(payload, "assistantMessageId");
    if (assistantMessageId) {
      handlers.setMessages((current) => markStreamingMessageComplete(current, assistantMessageId));
    }
    handlers.setStatus("Model response received.");
  }
}

function rememberStreamingToolMessage(
  payload: Record<string, unknown>,
  assistantMessageIdsByToolCallId: Map<string, string>,
): void {
  const toolCallId = stringField(payload, "toolCallId");
  const assistantMessageId = stringField(payload, "assistantMessageId");
  if (toolCallId && assistantMessageId) {
    assistantMessageIdsByToolCallId.set(toolCallId, assistantMessageId);
  }
}
