import { Type, type FunctionDeclaration, type Schema, type Tool } from '@google/genai';

function stringSchema(description?: string): Schema {
  return {
    type: Type.STRING,
    ...(description ? { description } : {}),
  };
}

function numberSchema(description?: string): Schema {
  return {
    type: Type.NUMBER,
    ...(description ? { description } : {}),
  };
}

function booleanSchema(): Schema {
  return {
    type: Type.BOOLEAN,
  };
}

function objectSchema(properties: Record<string, Schema>, required: string[] = []): Schema {
  return {
    type: Type.OBJECT,
    properties,
    ...(required.length > 0 ? { required } : {}),
  };
}

const functionDeclarations: FunctionDeclaration[] = [
  {
    name: 'list_tabs',
    description: 'List all open browser tabs.',
    parameters: objectSchema({}, []),
  },
  {
    name: 'open_url',
    description: 'Open a URL in a new tab.',
    parameters: objectSchema(
      {
        url: stringSchema('Destination URL to open.'),
      },
      ['url'],
    ),
  },
  {
    name: 'focus_tab',
    description: 'Focus an existing browser tab by id.',
    parameters: objectSchema(
      {
        tabId: numberSchema('The tab id to focus.'),
      },
      ['tabId'],
    ),
  },
  {
    name: 'filter_dom',
    description: 'Filter DOM elements by semantic fields.',
    parameters: objectSchema(
      {
        tabId: numberSchema(),
        placeholder: stringSchema(),
        name: stringSchema(),
        role: stringSchema(),
      },
      ['tabId'],
    ),
  },
  {
    name: 'collect_interactives',
    description: 'Collect interactive elements on the page.',
    parameters: objectSchema(
      {
        tabId: numberSchema(),
        category: {
          type: Type.STRING,
          enum: ['input', 'button'],
        },
        term: stringSchema(),
        skipVisibilityCheck: booleanSchema(),
      },
      ['tabId'],
    ),
  },
  {
    name: 'click_element',
    description: 'Click an element by handle reference.',
    parameters: objectSchema(
      {
        tabId: numberSchema(),
        ref: stringSchema(),
        elementRef: stringSchema(),
        frameId: numberSchema(),
        behavior: {
          type: Type.STRING,
          enum: ['instant', 'smooth'],
        },
      },
      ['tabId'],
    ),
  },
  {
    name: 'scroll_element_into_view',
    description: 'Scroll an element into view by handle reference.',
    parameters: objectSchema(
      {
        tabId: numberSchema(),
        ref: stringSchema(),
        elementRef: stringSchema(),
        behavior: {
          type: Type.STRING,
          enum: ['instant', 'smooth'],
        },
      },
      ['tabId'],
    ),
  },
  {
    name: 'focus_element',
    description: 'Focus an element by handle reference.',
    parameters: objectSchema(
      {
        tabId: numberSchema(),
        ref: stringSchema(),
        elementRef: stringSchema(),
      },
      ['tabId'],
    ),
  },
  {
    name: 'type_text',
    description: 'Type text into an editable element.',
    parameters: objectSchema(
      {
        tabId: numberSchema(),
        ref: stringSchema(),
        elementRef: stringSchema(),
        text: stringSchema(),
        replace: booleanSchema(),
        behavior: {
          type: Type.STRING,
          enum: ['instant', 'smooth'],
        },
        delayMs: numberSchema(),
      },
      ['tabId', 'text'],
    ),
  },
  {
    name: 'press_key',
    description: 'Dispatch a key press event.',
    parameters: objectSchema(
      {
        tabId: numberSchema(),
        ref: stringSchema(),
        elementRef: stringSchema(),
        key: stringSchema(),
        code: stringSchema(),
        altKey: booleanSchema(),
        ctrlKey: booleanSchema(),
        metaKey: booleanSchema(),
        shiftKey: booleanSchema(),
      },
      ['tabId', 'key'],
    ),
  },
  {
    name: 'clear_element',
    description: 'Clear text from an editable element.',
    parameters: objectSchema(
      {
        tabId: numberSchema(),
        ref: stringSchema(),
        elementRef: stringSchema(),
      },
      ['tabId'],
    ),
  },
  {
    name: 'trusted_click_element',
    description: 'Perform a trusted click using browser debugger input dispatch.',
    parameters: objectSchema(
      {
        tabId: numberSchema(),
        ref: stringSchema(),
        elementRef: stringSchema(),
        frameId: numberSchema(),
        behavior: {
          type: Type.STRING,
          enum: ['instant', 'smooth'],
        },
      },
      ['tabId'],
    ),
  },
  {
    name: 'request_user_confirmation',
    description:
      'Request explicit user approval before sensitive actions such as purchases, messages, or data submission.',
    parameters: objectSchema(
      {
        actionSummary: stringSchema('Short action summary in user-friendly language.'),
        toolName: stringSchema('The tool name that will execute after approval.'),
        args: objectSchema({}, []),
      },
      ['actionSummary'],
    ),
  },
];

export const tools: Tool[] = [
  {
    functionDeclarations,
  },
];
