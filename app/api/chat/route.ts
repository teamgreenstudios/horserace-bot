import type Anthropic from "@anthropic-ai/sdk";
import { createAnthropic, CHAT_MODEL } from "@/lib/anthropic";
import { TOOLS, runTool } from "@/lib/chat-tools";
import { buildSystemPrompt } from "@/lib/chat-prompt";
import { getActiveCard, listRaces } from "@/lib/queries";

// pg + the Anthropic streaming loop need the Node runtime (not edge).
export const runtime = "nodejs";
export const maxDuration = 60;

interface IncomingMessage {
  role: "user" | "assistant";
  content: string;
}

const MAX_TOOL_TURNS = 8;

export async function POST(req: Request) {
  let body: { messages?: IncomingMessage[]; raceNumber?: number | null };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "invalid JSON body" }, { status: 400 });
  }

  const incoming = Array.isArray(body.messages) ? body.messages : [];
  if (incoming.length === 0) {
    return Response.json({ error: "messages[] is required" }, { status: 400 });
  }

  const client = createAnthropic();
  const [card, races] = await Promise.all([getActiveCard(), listRaces()]);
  let system = buildSystemPrompt(card, races);
  if (body.raceNumber) {
    system += `\n\nThe user is currently focused on **Race ${body.raceNumber}** — assume that race unless they say otherwise.`;
  }

  const convo: Anthropic.MessageParam[] = incoming
    .filter((m) => m && typeof m.content === "string" && m.content.trim() !== "")
    .map((m) => ({ role: m.role, content: m.content }));

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (obj: unknown) =>
        controller.enqueue(encoder.encode(JSON.stringify(obj) + "\n"));

      try {
        for (let turn = 0; turn < MAX_TOOL_TURNS; turn++) {
          const messageStream = client.messages.stream({
            model: CHAT_MODEL,
            max_tokens: 4096,
            system,
            tools: TOOLS,
            messages: convo,
          });
          messageStream.on("text", (delta: string) => send({ type: "text", text: delta }));
          const msg = await messageStream.finalMessage();

          convo.push({ role: "assistant", content: msg.content });

          if (msg.stop_reason !== "tool_use") break;

          const toolUses = msg.content.filter(
            (b): b is Anthropic.ToolUseBlock => b.type === "tool_use",
          );
          const toolResults: Anthropic.ToolResultBlockParam[] = [];
          for (const tu of toolUses) {
            send({ type: "tool", name: tu.name, input: tu.input });
            const out = await runTool(tu.name, tu.input as Record<string, unknown>);
            toolResults.push({
              type: "tool_result",
              tool_use_id: tu.id,
              content: JSON.stringify(out),
            });
          }
          convo.push({ role: "user", content: toolResults });

          if (turn === MAX_TOOL_TURNS - 1) {
            send({ type: "text", text: "\n\n_(stopped: tool-call limit reached)_" });
          }
        }
        send({ type: "done" });
      } catch (err) {
        send({ type: "error", message: err instanceof Error ? err.message : String(err) });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "application/x-ndjson; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}
