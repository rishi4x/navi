import {
  GoogleGenAI,
  Modality,
  type FunctionCall,
  type LiveServerMessage,
  type Session,
  type Tool,
} from '@google/genai';
import type { FastifyBaseLogger } from 'fastify';
import { ToolRouter, type ConfirmationRequest, type ConfirmationResult } from './toolRouter';

export interface ClientEvent {
  type: string;
  [key: string]: unknown;
}

interface LiveSessionManagerOptions {
  apiKey: string;
  model: string;
  systemPrompt: string;
  tools: Tool[];
  toolRouter: ToolRouter;
  sendEvent: (event: ClientEvent) => void;
  logger: FastifyBaseLogger;
}

interface PendingConfirmation {
  resolve: (result: ConfirmationResult) => void;
  timeout: NodeJS.Timeout;
}

function toErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  if (typeof error === 'string') {
    return error;
  }
  return 'Unknown error';
}

function toToolArgs(call: FunctionCall): Record<string, unknown> {
  if (call.args && typeof call.args === 'object' && !Array.isArray(call.args)) {
    return call.args as Record<string, unknown>;
  }
  return {};
}

export class LiveSessionManager {
  private readonly ai: GoogleGenAI;
  private readonly model: string;
  private readonly systemPrompt: string;
  private readonly tools: Tool[];
  private readonly toolRouter: ToolRouter;
  private readonly sendEvent: LiveSessionManagerOptions['sendEvent'];
  private readonly logger: FastifyBaseLogger;

  private session: Session | null = null;
  private connected = false;
  private assistantTurnBuffer = '';
  private pendingConfirmations = new Map<string, PendingConfirmation>();
  private fallbackMode = false;

  constructor(options: LiveSessionManagerOptions) {
    this.ai = new GoogleGenAI({ apiKey: options.apiKey });
    this.model = options.model;
    this.systemPrompt = options.systemPrompt;
    this.tools = options.tools;
    this.toolRouter = options.toolRouter;
    this.sendEvent = options.sendEvent;
    this.logger = options.logger;
  }

  async startSession(): Promise<void> {
    if (this.session) {
      return;
    }

    this.sendEvent({
      type: 'session_state',
      connected: false,
      liveConnected: false,
      fallbackMode: this.fallbackMode,
      message: 'Connecting to Gemini Live...',
    });

    try {
      this.session = await this.ai.live.connect({
        model: this.model,
        callbacks: {
          onopen: () => {
            this.logger.info({ model: this.model }, 'Gemini Live session opened');
            this.connected = true;
            this.fallbackMode = false;
            this.sendEvent({
              type: 'session_state',
              connected: true,
              liveConnected: true,
              fallbackMode: false,
              message: 'Live session connected.',
            });
          },
          onmessage: (message: LiveServerMessage) => {
            void this.handleLiveMessage(message);
          },
          onerror: (event) => {
            this.logger.error({ message: event.message }, 'Gemini Live session error');
            this.sendEvent({
              type: 'error',
              message: `Live API error: ${event.message}`,
            });
          },
          onclose: (event) => {
            this.logger.warn({ code: event.code, reason: event.reason }, 'Gemini Live session closed');
            this.connected = false;
            this.session = null;
            this.sendEvent({
              type: 'session_state',
              connected: false,
              liveConnected: false,
              fallbackMode: this.fallbackMode,
              reason: event.reason,
              message: 'Live session closed.',
            });
          },
        },
        config: {
          // Keep live config minimal for maximum model compatibility.
          responseModalities: [Modality.AUDIO],
          tools: this.tools,
          systemInstruction: {
            parts: [{ text: this.systemPrompt }],
          },
        },
      });
    } catch (error) {
      this.connected = false;
      this.session = null;
      this.fallbackMode = true;
      const message = toErrorMessage(error);
      this.logger.error({ err: error }, 'Failed to connect live session, enabling fallback mode');
      this.sendEvent({
        type: 'session_state',
        connected: true,
        liveConnected: false,
        fallbackMode: true,
        message: 'Live session unavailable, using text fallback.',
        reason: message,
      });
    }
  }

  async stopSession(): Promise<void> {
    if (this.session) {
      this.session.close();
      this.session = null;
    }

    this.connected = false;
    this.assistantTurnBuffer = '';
    this.fallbackMode = false;
    this.rejectAllPendingConfirmations();

    this.sendEvent({
      type: 'session_state',
      connected: false,
      liveConnected: false,
      fallbackMode: false,
      message: 'Session stopped.',
    });
  }

  async close(): Promise<void> {
    await this.stopSession();
  }

  async handleUserText(text: string): Promise<void> {
    const trimmed = text.trim();
    if (!trimmed) {
      return;
    }

    if (!this.session && !this.fallbackMode) {
      await this.startSession();
    }

    if (this.session) {
      this.session.sendClientContent({
        turns: [trimmed],
        turnComplete: true,
      });
      return;
    }

    await this.runFallbackTextTurn(trimmed);
  }

  async handleUserAudioChunk(pcm16Base64: string, sampleRateHz: number): Promise<void> {
    if (!pcm16Base64) {
      return;
    }

    if (!this.session) {
      await this.startSession();
    }

    if (!this.session) {
      this.sendEvent({
        type: 'error',
        message: 'Live session unavailable; audio input requires an active live session.',
      });
      return;
    }

    this.session.sendRealtimeInput({
      audio: {
        data: pcm16Base64,
        mimeType: `audio/pcm;rate=${sampleRateHz}`,
      },
    });
  }

  interrupt(): void {
    if (!this.session) {
      return;
    }

    // Start-of-activity interrupts model output for live sessions.
    this.session.sendRealtimeInput({
      activityStart: {},
    });
  }

  resolveConfirmation(requestId: string, approved: boolean): boolean {
    const pending = this.pendingConfirmations.get(requestId);
    if (!pending) {
      return false;
    }

    clearTimeout(pending.timeout);
    this.pendingConfirmations.delete(requestId);
    pending.resolve({ approved, requestId });
    return true;
  }

  requestUserConfirmation = async (request: ConfirmationRequest): Promise<ConfirmationResult> => {
    const requestId = crypto.randomUUID();

    this.sendEvent({
      type: 'confirmation_required',
      requestId,
      actionSummary: request.actionSummary,
      toolName: request.toolName,
      args: request.args,
    });

    return new Promise<ConfirmationResult>((resolve) => {
      const timeout = setTimeout(() => {
        this.pendingConfirmations.delete(requestId);
        resolve({ approved: false, requestId });
      }, 120_000);

      this.pendingConfirmations.set(requestId, {
        resolve,
        timeout,
      });
    });
  };

  private async runFallbackTextTurn(text: string): Promise<void> {
    try {
      const response = await this.ai.models.generateContent({
        model: 'gemini-2.5-flash',
        contents: `${this.systemPrompt}\n\nUser: ${text}`,
      });

      const output = response.text?.trim() || 'I could not generate a response.';
      this.sendEvent({
        type: 'assistant_text_final',
        text: output,
      });
    } catch (error) {
      this.sendEvent({
        type: 'error',
        message: `Fallback generation failed: ${toErrorMessage(error)}`,
      });
    }
  }

  private rejectAllPendingConfirmations(): void {
    for (const [requestId, pending] of this.pendingConfirmations.entries()) {
      clearTimeout(pending.timeout);
      pending.resolve({ approved: false, requestId });
    }
    this.pendingConfirmations.clear();
  }

  private async handleLiveMessage(message: LiveServerMessage): Promise<void> {
    if (message.toolCall?.functionCalls?.length) {
      await this.handleToolCalls(message.toolCall.functionCalls);
    }

    if (message.serverContent?.inputTranscription?.text) {
      this.sendEvent({
        type: 'user_transcription',
        text: message.serverContent.inputTranscription.text,
      });
    }

    const textDelta = message.text;
    if (textDelta) {
      this.assistantTurnBuffer += textDelta;
      this.sendEvent({
        type: 'assistant_text_delta',
        text: textDelta,
      });
    }

    const parts = message.serverContent?.modelTurn?.parts ?? [];
    for (const part of parts) {
      if (part.inlineData?.data) {
        this.sendEvent({
          type: 'assistant_audio_chunk',
          data: part.inlineData.data,
          mimeType: part.inlineData.mimeType,
        });
      }
    }

    if (message.serverContent?.interrupted) {
      this.sendEvent({
        type: 'session_state',
        connected: true,
        liveConnected: true,
        fallbackMode: false,
        interrupted: true,
      });
    }

    if (message.serverContent?.turnComplete) {
      const finalText = this.assistantTurnBuffer.trim();
      if (finalText) {
        this.sendEvent({
          type: 'assistant_text_final',
          text: finalText,
        });
      }
      this.assistantTurnBuffer = '';
    }
  }

  private async handleToolCalls(functionCalls: FunctionCall[]): Promise<void> {
    if (!this.session) {
      return;
    }

    const functionResponses = [];
    for (const functionCall of functionCalls) {
      const toolName = functionCall.name ?? 'unknown';
      this.sendEvent({
        type: 'tool_call_started',
        toolName,
        args: toToolArgs(functionCall),
      });

      const result = await this.toolRouter.runFunctionCall(functionCall);
      functionResponses.push(result.functionResponse);

      if (result.ok) {
        this.sendEvent({
          type: 'tool_call_result',
          toolName: result.toolName,
          result: result.output,
        });
      } else {
        this.sendEvent({
          type: 'tool_call_error',
          toolName: result.toolName,
          error: result.error,
        });
      }
    }

    this.session.sendToolResponse({
      functionResponses,
    });
  }
}
