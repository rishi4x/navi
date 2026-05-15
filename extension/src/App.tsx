import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import "./App.css";
import { AudioPlayer, PushToTalkRecorder } from "./lib/audio";
import { NaviClientSocket } from "./lib/clientSocket";
import type { ConnectionState, ServerMessage } from "./lib/protocol";

interface TranscriptEntry {
  id: string;
  speaker: "user" | "assistant" | "system";
  text: string;
}

interface PendingConfirmation {
  requestId: string;
  actionSummary: string;
  toolName?: string;
}

const DEFAULT_WS_BASE = "ws://127.0.0.1:8787";

function sanitizeWsBase(input: string): string {
  const trimmed = input.trim().replace(/\/+$/, "");
  if (!trimmed) {
    return DEFAULT_WS_BASE;
  }

  if (/^wss?:\/\//i.test(trimmed)) {
    return trimmed;
  }

  return `ws://${trimmed}`;
}

function buildRouteUrl(base: string, route: "/client" | "/extension"): string {
  const cleaned = base
    .replace(/\/+$/, "")
    .replace(/\/(client|extension)$/i, "");
  return `${cleaned}${route}`;
}

function statusLabel(state: ConnectionState): string {
  if (state === "connected") {
    return "Connected";
  }
  if (state === "connecting") {
    return "Connecting";
  }
  return "Disconnected";
}

function formatNow(): string {
  return new Date().toLocaleTimeString();
}

function App() {
  const [backendInput, setBackendInput] = useState(
    () => localStorage.getItem("navi_ws_base") ?? DEFAULT_WS_BASE,
  );
  const [backendWsBase, setBackendWsBase] = useState(
    () => localStorage.getItem("navi_ws_base") ?? DEFAULT_WS_BASE,
  );

  const [connectionState, setConnectionState] =
    useState<ConnectionState>("disconnected");
  const [liveConnected, setLiveConnected] = useState(false);
  const [fallbackMode, setFallbackMode] = useState(false);
  const [extensionConnected, setExtensionConnected] = useState(false);
  const [recording, setRecording] = useState(false);

  const [textInput, setTextInput] = useState("");
  const [liveUserTranscript, setLiveUserTranscript] = useState("");
  const [assistantDraft, setAssistantDraft] = useState("");
  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);
  const [logs, setLogs] = useState<string[]>([]);
  const [pendingConfirmation, setPendingConfirmation] =
    useState<PendingConfirmation | null>(null);

  const assistantDraftRef = useRef("");
  const socketRef = useRef<NaviClientSocket | null>(null);
  const recorderRef = useRef<PushToTalkRecorder | null>(null);
  const playerRef = useRef<AudioPlayer | null>(null);
  const clientIdRef = useRef(crypto.randomUUID());

  useEffect(() => {
    assistantDraftRef.current = assistantDraft;
  }, [assistantDraft]);

  const clientWsUrl = useMemo(
    () => buildRouteUrl(backendWsBase, "/client"),
    [backendWsBase],
  );
  const extensionWsUrl = useMemo(
    () => buildRouteUrl(backendWsBase, "/extension"),
    [backendWsBase],
  );

  const addLog = useCallback((message: string) => {
    const line = `${formatNow()}  ${message}`;
    setLogs((prev) => {
      const next = [...prev, line];
      return next.slice(-150);
    });
  }, []);

  const appendTranscript = useCallback(
    (speaker: TranscriptEntry["speaker"], text: string) => {
      if (!text.trim()) {
        return;
      }

      setTranscript((prev) => [
        ...prev,
        {
          id: crypto.randomUUID(),
          speaker,
          text: text.trim(),
        },
      ]);
    },
    [],
  );

  const configureExtensionBridge = useCallback(async (url: string) => {
    try {
      if (typeof chrome === "undefined" || !chrome?.storage?.local) {
        return;
      }

      await chrome.storage.local.set({ wsUrl: url });
      try {
        await chrome.runtime?.sendMessage({
          type: "control",
          action: "update_ws_url",
          url,
        });
      } catch {
        // Offscreen document may not be ready yet.
      }
    } catch (error) {
      console.warn("Failed to configure extension bridge URL", error);
    }
  }, []);

  useEffect(() => {
    const player = new AudioPlayer();
    const recorder = new PushToTalkRecorder((chunk) => {
      socketRef.current?.send({
        type: "user_audio_chunk",
        pcm16Base64: chunk.pcm16Base64,
        sampleRateHz: chunk.sampleRateHz,
      });
    });

    playerRef.current = player;
    recorderRef.current = recorder;

    return () => {
      void recorder.destroy();
      void player.close();
      recorderRef.current = null;
      playerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const socket = new NaviClientSocket();
    socketRef.current = socket;

    const unsubscribeState = socket.onState((state) => {
      setConnectionState(state);
      if (state === "connected") {
        socket.send({
          type: "client_hello",
          clientId: clientIdRef.current,
        });
      }
    });

    const unsubscribeMessage = socket.onMessage((message: ServerMessage) => {
      const type = typeof message.type === "string" ? message.type : "";

      if (type === "session_state") {
        if (typeof message.liveConnected === "boolean") {
          setLiveConnected(message.liveConnected);
        }
        if (typeof message.fallbackMode === "boolean") {
          setFallbackMode(message.fallbackMode);
        }
        if (typeof message.extensionConnected === "boolean") {
          setExtensionConnected(message.extensionConnected);
        }
        if (typeof message.message === "string") {
          let line = message.message;
          if (typeof message.reason === "string" && message.reason.trim()) {
            line = `${line} (reason: ${message.reason})`;
          }
          addLog(line);
        }
        return;
      }

      if (type === "assistant_text_delta") {
        const delta = typeof message.text === "string" ? message.text : "";
        if (delta) {
          setAssistantDraft((prev) => prev + delta);
        }
        return;
      }

      if (type === "assistant_text_final") {
        const textFromEvent =
          typeof message.text === "string" ? message.text.trim() : "";
        const finalText = textFromEvent || assistantDraftRef.current.trim();
        if (finalText) {
          appendTranscript("assistant", finalText);
        }
        setAssistantDraft("");
        return;
      }

      if (type === "assistant_audio_chunk") {
        const data = typeof message.data === "string" ? message.data : "";
        const mimeType =
          typeof message.mimeType === "string" ? message.mimeType : undefined;
        if (data) {
          void playerRef.current?.playChunk({ data, mimeType });
        }
        return;
      }

      if (type === "user_transcription") {
        const text = typeof message.text === "string" ? message.text : "";
        setLiveUserTranscript(text);
        return;
      }

      if (type === "confirmation_required") {
        const requestId =
          typeof message.requestId === "string" ? message.requestId : "";
        const actionSummary =
          typeof message.actionSummary === "string"
            ? message.actionSummary
            : "";
        const toolName =
          typeof message.toolName === "string" ? message.toolName : undefined;

        if (requestId && actionSummary) {
          setPendingConfirmation({
            requestId,
            actionSummary,
            toolName,
          });
          addLog(`Confirmation requested: ${actionSummary}`);
        }
        return;
      }

      if (type === "tool_call_started") {
        addLog(`Tool started: ${String(message.toolName ?? "unknown")}`);
        return;
      }

      if (type === "tool_call_result") {
        addLog(`Tool completed: ${String(message.toolName ?? "unknown")}`);
        return;
      }

      if (type === "tool_call_error") {
        addLog(
          `Tool failed: ${String(message.toolName ?? "unknown")} (${String(message.error ?? "unknown")})`,
        );
        return;
      }

      if (type === "browser_event") {
        addLog(`Browser event: ${String(message.name ?? "unknown")}`);
        return;
      }

      if (type === "error") {
        addLog(`Error: ${String(message.message ?? "Unknown error")}`);
      }
    });

    socket.connect(clientWsUrl);
    void configureExtensionBridge(extensionWsUrl);

    return () => {
      unsubscribeMessage();
      unsubscribeState();
      socket.disconnect();
      if (socketRef.current === socket) {
        socketRef.current = null;
      }
    };
  }, [
    addLog,
    appendTranscript,
    clientWsUrl,
    configureExtensionBridge,
    extensionWsUrl,
  ]);

  const handleApplyBackend = useCallback(() => {
    const nextBase = sanitizeWsBase(backendInput);
    localStorage.setItem("navi_ws_base", nextBase);
    setBackendWsBase(nextBase);
    addLog(`Backend URL set to ${nextBase}`);
  }, [addLog, backendInput]);

  const sendTextPrompt = useCallback(
    (event?: FormEvent) => {
      event?.preventDefault();
      const text = textInput.trim();
      if (!text) {
        return;
      }

      socketRef.current?.send({ type: "start_session" });
      socketRef.current?.send({ type: "user_text", text });
      appendTranscript("user", text);
      setTextInput("");
      setLiveUserTranscript("");
      addLog("Sent text prompt.");
    },
    [addLog, appendTranscript, textInput],
  );

  const handleToggleRecording = useCallback(async () => {
    const recorder = recorderRef.current;
    if (!recorder) {
      return;
    }

    if (recording) {
      recorder.stop();
      setRecording(false);
      setLiveUserTranscript("");
      addLog("Stopped microphone capture.");
      return;
    }

    try {
      socketRef.current?.send({ type: "start_session" });
      await recorder.start();
      setRecording(true);
      addLog("Started microphone capture.");
    } catch (error) {
      addLog(`Microphone error: ${String(error)}`);
    }
  }, [addLog, recording]);

  const handleStartSession = useCallback(() => {
    socketRef.current?.send({ type: "start_session" });
    addLog("Start session requested.");
  }, [addLog]);

  const handleStopSession = useCallback(() => {
    recorderRef.current?.stop();
    setRecording(false);
    setPendingConfirmation(null);
    setAssistantDraft("");
    setLiveUserTranscript("");
    playerRef.current?.reset();
    socketRef.current?.send({ type: "stop_session" });
    addLog("Stop session requested.");
  }, [addLog]);

  const handleInterrupt = useCallback(() => {
    playerRef.current?.reset();
    socketRef.current?.send({ type: "interrupt" });
    addLog("Interrupt sent.");
  }, [addLog]);

  const handleOpenMicPermissionPage = useCallback(() => {
    const fallbackUrl = "/mic-permission.html";
    const url = chrome?.runtime?.getURL
      ? chrome.runtime.getURL("mic-permission.html")
      : fallbackUrl;

    if (chrome?.tabs?.create) {
      void chrome.tabs.create({ url, active: true });
    } else {
      window.open(url, "_blank", "noopener,noreferrer");
    }
    addLog("Opened microphone permission page.");
  }, [addLog]);

  const resolveConfirmation = useCallback(
    (approved: boolean) => {
      if (!pendingConfirmation) {
        return;
      }

      socketRef.current?.send({
        type: "confirm_action",
        requestId: pendingConfirmation.requestId,
        approved,
      });

      addLog(
        approved ? "Approved sensitive action." : "Rejected sensitive action.",
      );
      setPendingConfirmation(null);
    },
    [addLog, pendingConfirmation],
  );

  const effectiveMode = liveConnected
    ? "Live"
    : fallbackMode
      ? "Fallback"
      : "Idle";
  const backendConnected = connectionState === "connected";
  const hasConversation =
    transcript.length > 0 || liveUserTranscript || assistantDraft;

  return (
    <main className="app-shell">
      <header className="app-header">
        <div className="app-title">
          <h1>Navi</h1>
          <p>Voice controlled browser agent.</p>
        </div>
        <div className="status-badges">
          <span className={`badge ${backendConnected ? "on" : "off"}`}>
            <i /> {statusLabel(connectionState)}
          </span>
          <span
            className={`badge ${liveConnected || fallbackMode ? "on" : "off"}`}
          >
            <i /> {effectiveMode}
          </span>
          <span className={`badge ${extensionConnected ? "on" : "off"}`}>
            <i /> Bridge
          </span>
        </div>
      </header>

      {pendingConfirmation ? (
        <section className="card confirm-card">
          <h2>Confirmation Required</h2>
          <p>{pendingConfirmation.actionSummary}</p>
          {pendingConfirmation.toolName ? (
            <small>Tool: {pendingConfirmation.toolName}</small>
          ) : null}
          <div className="inline-controls">
            <button type="button" onClick={() => resolveConfirmation(true)}>
              Approve
            </button>
            <button
              type="button"
              className="danger"
              onClick={() => resolveConfirmation(false)}
            >
              Reject
            </button>
          </div>
        </section>
      ) : null}

      <section className="card conversation">
        <div className="transcript-list">
          {!hasConversation ? (
            <p className="empty-state">
              Start a session, then type a prompt or use push-to-talk.
            </p>
          ) : null}
          {transcript.map((entry) => (
            <article key={entry.id} className={`entry ${entry.speaker}`}>
              <strong>
                {entry.speaker === "assistant"
                  ? "Assistant"
                  : entry.speaker === "user"
                    ? "You"
                    : "System"}
              </strong>
              <p>{entry.text}</p>
            </article>
          ))}
          {liveUserTranscript ? (
            <article className="entry user draft">
              <strong>You</strong>
              <p>{liveUserTranscript}</p>
            </article>
          ) : null}
          {assistantDraft ? (
            <article className="entry assistant draft">
              <strong>Assistant</strong>
              <p>{assistantDraft}</p>
            </article>
          ) : null}
        </div>
      </section>

      <section className="card composer">
        <form onSubmit={sendTextPrompt} className="text-form">
          <textarea
            id="text-input"
            value={textInput}
            onChange={(event) => setTextInput(event.target.value)}
            placeholder="Example: open amazon and find humidifiers under $80"
            rows={2}
          />
          <div className="composer-actions">
            <button
              type="button"
              className={recording ? "danger" : "secondary"}
              onClick={() => {
                void handleToggleRecording();
              }}
            >
              {recording ? "Stop Talking" : "Push To Talk"}
            </button>
            <button type="submit">Send</button>
          </div>
        </form>
        <div className="controls-row">
          <button
            type="button"
            className="secondary"
            onClick={handleStartSession}
          >
            Start Session
          </button>
          <button
            type="button"
            className="secondary"
            onClick={handleStopSession}
          >
            Stop Session
          </button>
          <button type="button" className="secondary" onClick={handleInterrupt}>
            Interrupt
          </button>
        </div>
      </section>

      <details className="card advanced">
        <summary>Settings &amp; debug</summary>

        <div className="advanced-body">
          <div className="settings-row">
            <label htmlFor="backend-url" className="label">
              Backend WS Base
            </label>
            <div className="inline-controls">
              <input
                id="backend-url"
                type="text"
                value={backendInput}
                onChange={(event) => setBackendInput(event.target.value)}
                placeholder="ws://127.0.0.1:8787"
              />
              <button
                type="button"
                className="secondary"
                onClick={handleApplyBackend}
              >
                Apply
              </button>
            </div>
            <small>{clientWsUrl}</small>
          </div>

          <button
            type="button"
            className="secondary"
            onClick={handleOpenMicPermissionPage}
          >
            Open Mic Permission Page
          </button>

          <div>
            <span className="label">Debug log</span>
            <pre>{logs.join("\n")}</pre>
          </div>
        </div>
      </details>
    </main>
  );
}

export default App;
