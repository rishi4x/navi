import type { FunctionCall, FunctionResponse } from '@google/genai';

export interface ConfirmationRequest {
  actionSummary: string;
  toolName?: string;
  args?: Record<string, unknown>;
}

export interface ConfirmationResult {
  approved: boolean;
  requestId: string;
}

export interface ToolRunResult {
  functionResponse: FunctionResponse;
  ok: boolean;
  toolName: string;
  output?: unknown;
  error?: string;
}

interface ToolRouterOptions {
  executeRpc: (method: string, params: Record<string, unknown>, timeoutMs: number) => Promise<unknown>;
  requestConfirmation: (request: ConfirmationRequest) => Promise<ConfirmationResult>;
  timeoutMs: number;
}

const EXTENSION_RPC_TOOLS = new Set([
  'list_tabs',
  'open_url',
  'focus_tab',
  'filter_dom',
  'collect_interactives',
  'click_element',
  'scroll_element_into_view',
  'focus_element',
  'type_text',
  'press_key',
  'clear_element',
  'trusted_click_element',
]);

function toObject(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

function toErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  if (typeof error === 'string') {
    return error;
  }
  return 'Unknown tool execution error';
}

function makeOutputResponse(functionCall: FunctionCall, output: unknown): FunctionResponse {
  return {
    id: functionCall.id,
    name: functionCall.name,
    response: {
      output,
    },
  };
}

function makeErrorResponse(functionCall: FunctionCall, error: string): FunctionResponse {
  return {
    id: functionCall.id,
    name: functionCall.name,
    response: {
      error: {
        message: error,
      },
    },
  };
}

function extractTabId(args: Record<string, unknown>): number | null {
  const value = args.tabId;
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  return null;
}

function isStaleElementRef(errorMessage: string): boolean {
  return /element ref not found/i.test(errorMessage);
}

function isTransientError(errorMessage: string): boolean {
  return (
    /timeout/i.test(errorMessage) ||
    /temporar/i.test(errorMessage) ||
    /not connected/i.test(errorMessage) ||
    /closed/i.test(errorMessage)
  );
}

export class ToolRouter {
  private readonly executeRpc: ToolRouterOptions['executeRpc'];
  private readonly requestConfirmation: ToolRouterOptions['requestConfirmation'];
  private readonly timeoutMs: number;

  constructor(options: ToolRouterOptions) {
    this.executeRpc = options.executeRpc;
    this.requestConfirmation = options.requestConfirmation;
    this.timeoutMs = options.timeoutMs;
  }

  async runFunctionCall(functionCall: FunctionCall): Promise<ToolRunResult> {
    const name = functionCall.name?.trim() ?? '';

    if (!name) {
      const error = 'Missing function name in tool call';
      return {
        functionResponse: makeErrorResponse(functionCall, error),
        ok: false,
        toolName: 'unknown',
        error,
      };
    }

    try {
      if (name === 'request_user_confirmation') {
        const result = await this.handleConfirmation(functionCall);
        return {
          functionResponse: makeOutputResponse(functionCall, result),
          ok: result.approved,
          toolName: name,
          output: result,
          error: result.approved ? undefined : 'User rejected confirmation request',
        };
      }

      if (!EXTENSION_RPC_TOOLS.has(name)) {
        const error = `Unsupported tool: ${name}`;
        return {
          functionResponse: makeErrorResponse(functionCall, error),
          ok: false,
          toolName: name,
          error,
        };
      }

      const args = toObject(functionCall.args);
      const output = await this.executeToolWithRetries(name, args);
      return {
        functionResponse: makeOutputResponse(functionCall, output),
        ok: true,
        toolName: name,
        output,
      };
    } catch (error) {
      const errorMessage = toErrorMessage(error);
      return {
        functionResponse: makeErrorResponse(functionCall, errorMessage),
        ok: false,
        toolName: name,
        error: errorMessage,
      };
    }
  }

  private async handleConfirmation(functionCall: FunctionCall): Promise<ConfirmationResult> {
    const args = toObject(functionCall.args);
    const actionSummaryRaw = args.actionSummary;
    const actionSummary =
      typeof actionSummaryRaw === 'string' && actionSummaryRaw.trim().length > 0
        ? actionSummaryRaw
        : 'The assistant wants to perform a sensitive action.';

    const toolName = typeof args.toolName === 'string' ? args.toolName : undefined;
    const toolArgs = toObject(args.args);

    return this.requestConfirmation({
      actionSummary,
      toolName,
      args: Object.keys(toolArgs).length > 0 ? toolArgs : undefined,
    });
  }

  private async executeToolWithRetries(method: string, args: Record<string, unknown>): Promise<unknown> {
    let lastError: unknown;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        return await this.executeRpc(method, args, this.timeoutMs);
      } catch (error) {
        lastError = error;
        const errorMessage = toErrorMessage(error);

        if (isStaleElementRef(errorMessage)) {
          const tabId = extractTabId(args);
          if (tabId !== null) {
            await this.tryCollectInteractives(tabId);
          }
          continue;
        }

        if (!isTransientError(errorMessage) || attempt === 1) {
          throw error;
        }
      }
    }

    throw lastError instanceof Error ? lastError : new Error('Tool call failed after retries');
  }

  private async tryCollectInteractives(tabId: number): Promise<void> {
    try {
      await this.executeRpc(
        'collect_interactives',
        {
          tabId,
          skipVisibilityCheck: true,
        },
        this.timeoutMs,
      );
    } catch {
      // Best-effort recovery; the primary call will still run or fail.
    }
  }
}
