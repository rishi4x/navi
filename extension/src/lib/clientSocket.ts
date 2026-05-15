import type { ClientMessage, ConnectionState, ServerMessage } from './protocol';

export class NaviClientSocket {
  private ws: WebSocket | null = null;
  private url = '';
  private reconnectTimer: number | null = null;
  private shouldReconnect = true;

  private readonly messageListeners = new Set<(message: ServerMessage) => void>();
  private readonly stateListeners = new Set<(state: ConnectionState) => void>();

  connect(url: string): void {
    this.url = url;
    this.shouldReconnect = true;
    this.open();
  }

  disconnect(): void {
    this.shouldReconnect = false;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      this.ws.close(1000, 'Client requested disconnect');
      this.ws = null;
    }
    this.emitState('disconnected');
  }

  send(message: ClientMessage): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return;
    }
    this.ws.send(JSON.stringify(message));
  }

  onMessage(listener: (message: ServerMessage) => void): () => void {
    this.messageListeners.add(listener);
    return () => {
      this.messageListeners.delete(listener);
    };
  }

  onState(listener: (state: ConnectionState) => void): () => void {
    this.stateListeners.add(listener);
    return () => {
      this.stateListeners.delete(listener);
    };
  }

  private open(): void {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    this.emitState('connecting');
    this.ws = new WebSocket(this.url);

    this.ws.addEventListener('open', () => {
      this.emitState('connected');
    });

    this.ws.addEventListener('message', (event) => {
      let parsed: ServerMessage;
      try {
        parsed = JSON.parse(String(event.data)) as ServerMessage;
      } catch {
        return;
      }

      for (const listener of this.messageListeners) {
        listener(parsed);
      }
    });

    this.ws.addEventListener('close', () => {
      this.emitState('disconnected');
      this.ws = null;
      this.scheduleReconnect();
    });

    this.ws.addEventListener('error', () => {
      this.emitState('disconnected');
    });
  }

  private scheduleReconnect(): void {
    if (!this.shouldReconnect || this.reconnectTimer !== null) {
      return;
    }

    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.open();
    }, 1500);
  }

  private emitState(state: ConnectionState): void {
    for (const listener of this.stateListeners) {
      listener(state);
    }
  }
}
