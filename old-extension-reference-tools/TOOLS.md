## Navigator Agent Helper – Tool Catalog

Minimal RPC methods exposed over the WebSocket via the extension service worker. Each method returns either `{ ok: true, ... }` or `{ error: string }`.

### Element Handles (ref)
- Discovery APIs return a stable in-memory handle: `ref` (e.g., `nah_1a2b`).
- Interaction APIs accept only `ref` to target the element.
- Handles remain valid while the page and the extension isolated world are alive.
- `behavior` (string: `instant` | `smooth`) controls scroll behavior where applicable.

### Element Summary Shape
Discovery methods return compact summaries like:
```
{
  ref: string,
  id?: string,
  name?: string,
  placeholder?: string,
  type: string,   // input type or tag fallback
  role?: string,
  href?: string,
  value?: string
}
```

### Methods

- `list_tabs`
- `open_url` { url }
\n+- `focus_tab` { tabId } – activates the tab and focuses its window

- `filter_dom` { tabId, placeholder?, name?, role? } – scans all frames
  - Matches are ANDed: when multiple fields are provided, all must match.
  - `placeholder`: matches `placeholder`/`aria-placeholder` text.
  - `name`: matches `name`/`aria-label`/textContent.
  - `role`: matches `role` attribute or tag name.

- `collect_interactives` { tabId, category?, term?, skipVisibilityCheck? } – scans all frames
  - `category`: `input` | `button` (optional).
  - `term`: filters by text/labels (matches textContent/aria-label/title/placeholder and data-* attributes). If omitted, returns all.
  - `skipVisibilityCheck`: when true, returns elements regardless of visibility/size.

- `click_element` { tabId, ref, frameId?, behavior? }
  - Response may include `newActiveTab: { id, title, url, windowId }` if the active tab changed within ~50ms after the click.
- `scroll_element_into_view` { tabId, ref, behavior? }
- `focus_element` { tabId, ref }
- `type_text` { tabId, ref, text, replace?, behavior? }
- `press_key` { tabId, ref?, key, code?, altKey?, ctrlKey?, metaKey?, shiftKey? }
- `clear_element` { tabId, ref }
- `trusted_click_element` { tabId, ref, frameId?, behavior? } – uses Chrome DevTools Protocol to click at element center (does not move OS cursor). When `frameId` is provided, coordinates are computed across frames.

### Events
The service worker pushes tab/navigation events to the WebSocket as plain messages with shape:
```
{ type: 'event', name: string, payload: any }
```
Currently emitted:
- `tab_created` – `{ id, windowId, openerTabId, url, active }`
- `tab_updated` – `{ id, status, url, title }`
- `tab_activated` – `{ tabId, windowId }`
- `navigation_target_created` – `{ sourceTabId, tabId, url, ... }`

Note: After each click, the extension waits ~50ms and, if the active tab in the same window changes, the tool response includes `newActiveTab` so your agent can switch context without listening for events.
