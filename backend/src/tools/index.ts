import { Type } from "@google/genai"

export const tools = [
    {
      functionDeclarations: [
        {
          name: 'list_tabs',
          parameters: {
            type: Type.OBJECT,
            properties: {
            },
          },
        },
        {
          name: 'open_url',
          parameters: {
            type: Type.OBJECT,
            required: ["url"],
            properties: {
              url: {
                type: Type.STRING,
                description: "Destination URL to open.",
              },
            },
          },
        },
        {
          name: 'focus_tab',
          parameters: {
            type: Type.OBJECT,
            required: ["tabId"],
            properties: {
              tabId: {
                type: Type.NUMBER,
                description: "The tab id to focus.",
              },
            },
          },
        },
        {
          name: 'filter_dom',
          parameters: {
            type: Type.OBJECT,
            required: ["tabId"],
            properties: {
              tabId: {
                type: Type.NUMBER,
              },
              placeholder: {
                type: Type.STRING,
              },
              name: {
                type: Type.STRING,
              },
              role: {
                type: Type.STRING,
              },
            },
          },
        },
        {
          name: 'collect_interactives',
          parameters: {
            type: Type.OBJECT,
            required: ["tabId"],
            properties: {
              tabId: {
                type: Type.NUMBER,
              },
              category: {
                type: Type.STRING,
                enum: ["input", "button"],
              },
              term: {
                type: Type.STRING,
              },
              skipVisibilityCheck: {
                type: Type.BOOLEAN,
              },
            },
          },
        },
        {
          name: 'click_element',
          parameters: {
            type: Type.OBJECT,
            required: ["tabId"],
            properties: {
              tabId: {
                type: Type.NUMBER,
              },
              ref: {
                type: Type.STRING,
              },
              elementRef: {
                type: Type.STRING,
              },
              frameId: {
                type: Type.NUMBER,
              },
              behavior: {
                type: Type.STRING,
                enum: ["instant", "smooth"],
              },
            },
          },
        },
        {
          name: 'scroll_element_into_view',
          parameters: {
            type: Type.OBJECT,
            required: ["tabId"],
            properties: {
              tabId: {
                type: Type.NUMBER,
              },
              ref: {
                type: Type.STRING,
              },
              elementRef: {
                type: Type.STRING,
              },
              behavior: {
                type: Type.STRING,
                enum: ["instant", "smooth"],
              },
            },
          },
        },
        {
          name: 'focus_element',
          parameters: {
            type: Type.OBJECT,
            required: ["tabId"],
            properties: {
              tabId: {
                type: Type.NUMBER,
              },
              ref: {
                type: Type.STRING,
              },
              elementRef: {
                type: Type.STRING,
              },
            },
          },
        },
        {
          name: 'type_text',
          parameters: {
            type: Type.OBJECT,
            required: ["tabId", "text"],
            properties: {
              tabId: {
                type: Type.NUMBER,
              },
              ref: {
                type: Type.STRING,
              },
              elementRef: {
                type: Type.STRING,
              },
              text: {
                type: Type.STRING,
              },
              replace: {
                type: Type.BOOLEAN,
              },
              behavior: {
                type: Type.STRING,
                enum: ["instant", "smooth"],
              },
              delayMs: {
                type: Type.NUMBER,
              },
            },
          },
        },
        {
          name: 'press_key',
          parameters: {
            type: Type.OBJECT,
            required: ["tabId", "key"],
            properties: {
              tabId: {
                type: Type.NUMBER,
              },
              ref: {
                type: Type.STRING,
              },
              elementRef: {
                type: Type.STRING,
              },
              key: {
                type: Type.STRING,
              },
              code: {
                type: Type.STRING,
              },
              altKey: {
                type: Type.BOOLEAN,
              },
              ctrlKey: {
                type: Type.BOOLEAN,
              },
              metaKey: {
                type: Type.BOOLEAN,
              },
              shiftKey: {
                type: Type.BOOLEAN,
              },
            },
          },
        },
        {
          name: 'clear_element',
          parameters: {
            type: Type.OBJECT,
            required: ["tabId"],
            properties: {
              tabId: {
                type: Type.NUMBER,
              },
              ref: {
                type: Type.STRING,
              },
              elementRef: {
                type: Type.STRING,
              },
            },
          },
        },
        {
          name: 'trusted_click_element',
          parameters: {
            type: Type.OBJECT,
            required: ["tabId"],
            properties: {
              tabId: {
                type: Type.NUMBER,
              },
              ref: {
                type: Type.STRING,
              },
              elementRef: {
                type: Type.STRING,
              },
              frameId: {
                type: Type.NUMBER,
              },
              behavior: {
                type: Type.STRING,
                enum: ["instant", "smooth"],
              },
            },
          },
        },
        {
          name: 'request_user_confirmation',
          parameters: {
            type: Type.OBJECT,
            required: ["actionSummary"],
            properties: {
              actionSummary: {
                type: Type.STRING,
                description: "Short action summary in user-friendly language.",
              },
              toolName: {
                type: Type.STRING,
                description: "The tool name the agent is about to execute after approval.",
              },
              args: {
                type: Type.OBJECT,
                description: "The tool arguments that will be used if the user approves.",
                properties: {
                },
              },
            },
          },
        },
      ],
    }
  ];