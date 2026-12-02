import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://localhost:5173/',
  pretendToBeVisual: true,
});
const globals: Record<string, unknown> = {
  window: dom.window,
  document: dom.window.document,
  navigator: dom.window.navigator,
  HTMLElement: dom.window.HTMLElement,
  HTMLInputElement: dom.window.HTMLInputElement,
  HTMLSelectElement: dom.window.HTMLSelectElement,
  Element: dom.window.Element,
  Node: dom.window.Node,
  MutationObserver: dom.window.MutationObserver,
  getComputedStyle: dom.window.getComputedStyle,
  Event: dom.window.Event,
  MouseEvent: dom.window.MouseEvent,
  KeyboardEvent: dom.window.KeyboardEvent,
  MessageEvent: dom.window.MessageEvent,
  FormData: dom.window.FormData,
  IS_REACT_ACT_ENVIRONMENT: true,
};
for (const [name, value] of Object.entries(globals))
  Object.defineProperty(globalThis, name, { value, writable: true, configurable: true });

export class TestEventSource extends dom.window.EventTarget {
  static instances: TestEventSource[] = [];
  closed = false;
  onerror: (() => void) | null = null;
  constructor(readonly url: string) {
    super();
    TestEventSource.instances.push(this);
    queueMicrotask(() => this.emit('ready', {}));
  }
  emit(type: string, value: unknown) {
    if (!this.closed)
      this.dispatchEvent(new dom.window.MessageEvent(type, { data: JSON.stringify(value) }));
  }
  close() {
    this.closed = true;
  }
}
Object.defineProperty(globalThis, 'EventSource', {
  value: TestEventSource,
  writable: true,
  configurable: true,
});
