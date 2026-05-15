import 'dotenv/config';

import websocket from '@fastify/websocket';
import Fastify, { type FastifyBaseLogger } from 'fastify';
import type { WebSocket } from '@fastify/websocket';

import { loadConfig } from './config/index.js';
import { LiveSessionManager, type ClientEvent } from './live/sessionManager.js';
import { ToolRouter } from './live/toolRouter.js';
import { systemPrompt } from './prompts/systemPrompt.js';
import { tools } from './tools/index.js';

interface ClientContext {
  id: string;
  socket: WebSocket;
  manager: LiveSessionManager;
}

interface ExtensionEvent {
  type: 'event';
  name: string;
  payload: unknown;
}

interface PendingRpc {
  resolve: (value: unknown) => void;
  reject: (reason?: unknown) => void;
  timeout: NodeJS.Timeout;
}

function parseJson(raw: unknown): Record<string, unknown> | null {
  let text: string;
  if (typeof raw === 'string') {
    text = raw;
  } else if (Buffer.isBuffer(raw)) {
    text = raw.toString('utf8');
  } else if (Array.isArray(raw) && raw.every((item) => Buffer.isBuffer(item))) {
    text = Buffer.concat(raw).toString('utf8');
  } else {
    return null;
  }

  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object') {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

function sendJson(socket: WebSocket, payload: Record<string, unknown>): void {
  if ((socket as unknown as { readyState: number }).readyState !== 1) {
    return;
  }
  socket.send(JSON.stringify(payload));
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

class ExtensionBridge {
  private readonly logger: FastifyBaseLogger;
  private socket: WebSocket | null = null;
  private readonly pending = new Map<string, PendingRpc>();
  private readonly eventListeners = new Set<(event: ExtensionEvent) => void>();
  private readonly stateListeners = new Set<(connected: boolean) => void>();

  constructor(logger: FastifyBaseLogger) {
    this.logger = logger;
  }

  setSocket(socket: WebSocket): void {
    if (this.socket && this.socket !== socket) {
      try {
        this.socket.close(1000, 'Replaced by newer extension connection');
      } catch {
        // no-op
      }
    }

    this.socket = socket;
    this.notifyState(true);
  }

  clearSocket(socket: WebSocket): void {
    if (this.socket !== socket) {
      return;
    }

    this.socket = null;
    this.rejectAllPending('Extension socket disconnected');
    this.notifyState(false);
  }

  isConnected(): boolean {
    return this.socket !== null;
  }

  onEvent(listener: (event: ExtensionEvent) => void): () => void {
    this.eventListeners.add(listener);
    return () => {
      this.eventListeners.delete(listener);
    };
  }

  onState(listener: (connected: boolean) => void): () => void {
    this.stateListeners.add(listener);
    return () => {
      this.stateListeners.delete(listener);
    };
  }

  handleMessage(message: Record<string, unknown>): void {
    if ('request_id' in message && (Object.hasOwn(message, 'result') || Object.hasOwn(message, 'error'))) {
      const requestId = String(message.request_id ?? '');
      const pending = this.pending.get(requestId);
      if (!pending) {
        return;
      }

      clearTimeout(pending.timeout);
      this.pending.delete(requestId);

      if (Object.hasOwn(message, 'error') && message.error != null) {
        pending.reject(new Error(String(message.error)));
      } else {
        pending.resolve(message.result);
      }
      return;
    }

    if (message.type === 'event') {
      const eventName = typeof message.name === 'string' ? message.name : 'unknown';
      const event: ExtensionEvent = {
        type: 'event',
        name: eventName,
        payload: message.payload,
      };
      for (const listener of this.eventListeners) {
        listener(event);
      }
      return;
    }

    this.logger.debug({ message }, 'Ignored extension message');
  }

  async call(method: string, params: Record<string, unknown>, timeoutMs: number): Promise<unknown> {
    if (!this.socket) {
      throw new Error('Extension socket is not connected');
    }

    const requestId = crypto.randomUUID();
    const payload = {
      request_id: requestId,
      method,
      params,
    };

    return new Promise<unknown>((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pending.delete(requestId);
        reject(new Error(`Extension RPC timeout (${method})`));
      }, timeoutMs);

      this.pending.set(requestId, {
        resolve,
        reject,
        timeout,
      });

      try {
        sendJson(this.socket as WebSocket, payload);
      } catch (error) {
        clearTimeout(timeout);
        this.pending.delete(requestId);
        reject(error);
      }
    });
  }

  private notifyState(connected: boolean): void {
    for (const listener of this.stateListeners) {
      listener(connected);
    }
  }

  private rejectAllPending(reason: string): void {
    for (const [, pending] of this.pending.entries()) {
      clearTimeout(pending.timeout);
      pending.reject(new Error(reason));
    }
    this.pending.clear();
  }
}

async function main(): Promise<void> {
  const config = loadConfig();

  if (!config.geminiApiKey) {
    // Keep startup alive so users can open UI and still inspect configuration issues.
    // Session creation will fail gracefully and emit actionable errors.
    // eslint-disable-next-line no-console
    console.warn('GEMINI_API_KEY is not set. Live session startup will fail until it is configured.');
  }

  const app = Fastify({
    logger: config.logLevel === 'off' ? false : { level: config.logLevel },
  });

  await app.register(websocket);

  const extensionBridge = new ExtensionBridge(app.log);
  const clients = new Map<string, ClientContext>();

  const broadcastClientEvent = (event: ClientEvent): void => {
    for (const client of clients.values()) {
      sendJson(client.socket, event as Record<string, unknown>);
    }
  };

  const sendExtensionState = (connected: boolean): void => {
    broadcastClientEvent({
      type: 'session_state',
      extensionConnected: connected,
      extensionWsUrl: config.extensionWsUrl,
      clientWsUrl: config.clientWsUrl,
    });
  };

  extensionBridge.onEvent((event) => {
    broadcastClientEvent({
      type: 'browser_event',
      name: event.name,
      payload: event.payload,
    });
  });

  extensionBridge.onState((connected) => {
    sendExtensionState(connected);
  });

  app.get('/healthz', async () => {
    return {
      ok: true,
      extensionConnected: extensionBridge.isConnected(),
      clientCount: clients.size,
    };
  });

  app.get('/extension', { websocket: true }, (socket) => {
    extensionBridge.setSocket(socket);

    socket.on('message', (raw) => {
      const parsed = parseJson(raw);
      if (!parsed) {
        app.log.warn('Received non-JSON extension payload');
        return;
      }

      extensionBridge.handleMessage(parsed);
    });

    socket.on('close', () => {
      extensionBridge.clearSocket(socket);
    });

    socket.on('error', (error) => {
      app.log.error({ err: error }, 'Extension websocket error');
      extensionBridge.clearSocket(socket);
    });
  });

  app.get('/client', { websocket: true }, (socket) => {
    const clientId = crypto.randomUUID();
    let manager: LiveSessionManager;

    const toolRouter = new ToolRouter({
      executeRpc: (method, params, timeoutMs) => extensionBridge.call(method, params, timeoutMs),
      requestConfirmation: (request) => manager.requestUserConfirmation(request),
      timeoutMs: config.toolTimeoutMs,
    });

    manager = new LiveSessionManager({
      apiKey: config.geminiApiKey,
      model: config.geminiModel,
      systemPrompt,
      tools,
      toolRouter,
      sendEvent: (event) => {
        sendJson(socket, event as Record<string, unknown>);
      },
      logger: app.log,
    });

    const context: ClientContext = {
      id: clientId,
      socket,
      manager,
    };
    clients.set(clientId, context);

    sendJson(socket, {
      type: 'session_state',
      connected: true,
      extensionConnected: extensionBridge.isConnected(),
      liveConnected: false,
      fallbackMode: false,
      extensionWsUrl: config.extensionWsUrl,
      clientWsUrl: config.clientWsUrl,
      message: 'Client connected.',
    });

    socket.on('message', (raw) => {
      const parsed = parseJson(raw);
      if (!parsed || typeof parsed.type !== 'string') {
        sendJson(socket, {
          type: 'error',
          message: 'Invalid client payload.',
        });
        return;
      }

      const type = parsed.type;

      if (type === 'client_hello') {
        sendJson(socket, {
          type: 'session_state',
          connected: true,
          extensionConnected: extensionBridge.isConnected(),
          extensionWsUrl: config.extensionWsUrl,
          clientWsUrl: config.clientWsUrl,
          clientId,
        });
        return;
      }

      if (type === 'start_session') {
        void manager.startSession();
        return;
      }

      if (type === 'stop_session') {
        void manager.stopSession();
        return;
      }

      if (type === 'user_text') {
        const text = typeof parsed.text === 'string' ? parsed.text : '';
        void manager.handleUserText(text);
        return;
      }

      if (type === 'user_audio_chunk') {
        const pcm16Base64 = typeof parsed.pcm16Base64 === 'string' ? parsed.pcm16Base64 : '';
        const sampleRateHz =
          typeof parsed.sampleRateHz === 'number' && Number.isFinite(parsed.sampleRateHz)
            ? parsed.sampleRateHz
            : 16_000;
        void manager.handleUserAudioChunk(pcm16Base64, sampleRateHz);
        return;
      }

      if (type === 'interrupt') {
        manager.interrupt();
        return;
      }

      if (type === 'confirm_action') {
        const requestId = typeof parsed.requestId === 'string' ? parsed.requestId : '';
        const approved = parsed.approved === true;
        const resolved = manager.resolveConfirmation(requestId, approved);
        if (!resolved) {
          sendJson(socket, {
            type: 'error',
            message: `No pending confirmation for requestId=${requestId}`,
          });
        }
        return;
      }

      sendJson(socket, {
        type: 'error',
        message: `Unknown client message type: ${type}`,
      });
    });

    socket.on('close', () => {
      clients.delete(clientId);
      void manager.close();
    });

    socket.on('error', (error) => {
      app.log.error({ err: error }, 'Client websocket error');
      clients.delete(clientId);
      void manager.close();
      sendJson(socket, {
        type: 'error',
        message: `Client websocket error: ${toErrorMessage(error)}`,
      });
    });
  });

  await app.listen({
    host: config.host,
    port: config.port,
  });

  app.log.info(
    {
      host: config.host,
      port: config.port,
      extensionWsUrl: config.extensionWsUrl,
      clientWsUrl: config.clientWsUrl,
    },
    'Navi backend listening',
  );
}

main().catch((error) => {
  // eslint-disable-next-line no-console
  console.error(error);
  process.exit(1);
});
