export type ClientMessage =
  | { type: 'client_hello'; clientId: string }
  | { type: 'start_session' }
  | { type: 'stop_session' }
  | { type: 'user_audio_chunk'; pcm16Base64: string; sampleRateHz: number }
  | { type: 'user_text'; text: string }
  | { type: 'interrupt' }
  | { type: 'confirm_action'; requestId: string; approved: boolean };

export type ConnectionState = 'connecting' | 'connected' | 'disconnected';

export interface ServerMessage {
  type: string;
  [key: string]: unknown;
}
