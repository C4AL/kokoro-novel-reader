(() => {
  const skip = [
    "script", "style", "noscript", "template", "svg",
    "nav", "aside", "footer", "header", "dialog", "form", "button", "select", "input", "textarea",
    "[hidden]", "[inert]", "[aria-hidden='true']", "[role='navigation']", "[role='menu']",
    "[role='toolbar']", "[role='banner']", "[role='contentinfo']",
    ".pagination", ".chapter-nav", ".chapter-navigation",
  ].join(",");
  const chapter = [
    "[data-message-author-role]", "article", "[role='article']",
    "#chaptercontent", "#chapter-content", ".chapter-content", ".chapter-body",
    ".read-content", ".reader-content", "#readcontent", "#read-content", "#novel-content", ".txtnav",
  ].join(",");
  const breaks = new Set([
    "ADDRESS", "ARTICLE", "BLOCKQUOTE", "DD", "DIV", "DL", "DT", "FIGCAPTION", "FIGURE",
    "H1", "H2", "H3", "H4", "H5", "H6", "LI", "MAIN", "OL", "P", "PRE", "SECTION", "TD", "TR", "UL",
  ]);
  const pageLinks = /^(上一章|下一章|上一篇|下一篇|上一页|下一页|返回目录|章节目录|目录|加入书架|返回书架|回到顶部)[\s»«›‹>→<←]*$/u;
  const textContent = /[\p{L}\p{N}]/u;
  const wordCharacter = /[\p{Script=Latin}\p{N}_'’]/u;
  const highlightName = "kokoro-reader-current";
  const captures = new Map();
  let lastPoint;
  let active;
  let pendingFrame;
  let scrollFrame;

  document.addEventListener("contextmenu", (event) => {
    if (!event.isTrusted) return;
    lastPoint = pointAt(event);
  }, { capture: true, passive: true });

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id || message?.to !== "capture") return;
    if (message.type === "from-here") respond(readFromHere());
    if (message.type === "selection") respond(readSelection());
    if (message.type === "follow") respond(follow(message));
    if (message.type === "clear") {
      if (active?.captureId === message.captureId) clearHighlight();
      respond({ ok: true });
    }
  });
  window.addEventListener("resize", () => {
    if (active?.scroll) scheduleCenter();
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && active?.scroll) scheduleCenter();
  });
  document.addEventListener("wheel", cancelScrollMotion, { passive: true, capture: true });
  document.addEventListener("touchstart", cancelScrollMotion, { passive: true, capture: true });

  function pointAt(event) {
    const path = event.composedPath();
    const target = path.find((node) => node instanceof Element);
    if (!target || target.closest(skip)) return { target };
    const shadowRoots = path.filter((node) => node instanceof ShadowRoot);
    const { clientX: x, clientY: y } = event;
    const caret = document.caretPositionFromPoint?.(x, y, { shadowRoots });
    const range = caret ? undefined : document.caretRangeFromPoint?.(x, y);
    const node = caret?.offsetNode ?? range?.startContainer;
    const offset = caret?.offset ?? range?.startOffset ?? 0;
    const block = target.closest("p, li, blockquote, pre, dd, dt, div, section, article") ?? target;
    if (node?.nodeType === Node.TEXT_NODE && block.contains(node)) {
      return { target, node, offset: textOffset(node, offset, x, y), block };
    }
    return { target, block };
  }

  function textOffset(node, offset, x, y) {
    let start = offset;
    if (offset > 0) {
      const previous = node.data.charCodeAt(offset - 1);
      const charStart = Math.max(0, offset - (previous >= 0xdc00 && previous <= 0xdfff ? 2 : 1));
      const glyph = document.createRange();
      glyph.setStart(node, charStart);
      glyph.setEnd(node, offset);
      if ([...glyph.getClientRects()].some((rect) =>
        x >= rect.left && x < rect.right && y >= rect.top && y <= rect.bottom)) {
        start = charStart;
      }
    }
    if (wordCharacter.test(node.data[start] ?? "")) {
      while (start > 0 && wordCharacter.test(node.data[start - 1])) start--;
    }
    return start;
  }

  function readingRoot(element) {
    const main = element.closest(chapter) ?? element.closest("main,[role='main']");
    if (main) return main;
    const tree = element.getRootNode();
    if (tree instanceof ShadowRoot) return tree;
    const section = element.closest("section, [role='region']");
    if (section && section.textContent.trim().length > 120) return section;
    return document.body;
  }

  function readFromHere() {
    if (!lastPoint) return { reason: "missing-point" };
    const { target, node, offset, block } = lastPoint;
    if (!target?.isConnected || !block?.isConnected || !readableAncestors(target)) {
      return { reason: "not-text" };
    }
    const root = readingRoot(target);
    const anchor = node?.isConnected && root.contains(node) && readableAncestors(node.parentElement)
      ? node
      : block;
    if (!root.contains(anchor)) return { reason: "not-text" };
    const heading = root.querySelector("h1")?.textContent?.trim();
    return registerCapture(collect(root, anchor, anchor === node ? offset : 0), heading || document.title);
  }

  function readSelection() {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) return { reason: "not-text" };
    const range = selection.getRangeAt(0);
    const ancestor = range.commonAncestorContainer;
    const root = ancestor.nodeType === Node.TEXT_NODE ? ancestor.parentNode : ancestor;
    return registerCapture(collect(root, undefined, 0, range), document.title);
  }

  function registerCapture(paragraphs, title) {
    if (!paragraphs.length) return { reason: "not-text" };
    const captureId = crypto.getRandomValues(new Uint32Array(4)).join("-");
    captures.set(captureId, paragraphs);
    if (captures.size > 3) {
      const oldest = [...captures.keys()].find((id) => id !== active?.captureId);
      captures.delete(oldest);
    }
    return {
      captureId, text: paragraphs.map(({ text }) => text).join("\n"), title,
      language: document.documentElement?.lang,
    };
  }

  function hidden(element) {
    if (element.matches(skip)) return true;
    const css = getComputedStyle(element);
    return css.display === "none" || css.visibility !== "visible";
  }

  function readableAncestors(element) {
    for (let current = element; current; current = current.parentElement) {
      if (hidden(current)) return false;
    }
    return true;
  }

  function collect(root, anchor, offset, selection) {
    const paragraphs = [];
    let pieces = [];
    let started = Boolean(selection);
    const flush = () => {
      const raw = pieces.map(({ node, start, end }) => node.data.slice(start, end)).join("");
      const text = raw.replace(/\s+/gu, " ").trim();
      if (textContent.test(text)) paragraphs.push({ text, raw, pieces });
      pieces = [];
    };

    function walk(node) {
      if (!started && node !== anchor && !node.contains(anchor)) return;
      if (selection && !selection.intersectsNode(node)) return;
      if (node.nodeType === Node.TEXT_NODE) {
        if (node === anchor) started = true;
        if (!started) return;
        const start = node === anchor ? offset : node === selection?.startContainer ? selection.startOffset : 0;
        const end = node === selection?.endContainer ? selection.endOffset : node.length;
        if (end > start) pieces.push({ node, start, end });
        return;
      }
      if (node instanceof Element &&
          (hidden(node) || (node.tagName === "A" && pageLinks.test(node.textContent.trim())))) return;
      const block = node instanceof Element && breaks.has(node.tagName);
      if (started && (block || node.nodeName === "BR")) flush();
      if (node === anchor) started = true;
      for (const child of node.childNodes) walk(child);
      if (started && block) flush();
    }

    walk(root);
    flush();
    return paragraphs;
  }

  function follow({ captureId, paragraph, offset, scroll = true }) {
    const line = captures.get(captureId)?.[paragraph];
    if (!line) return { ok: false };
    const changed = active?.captureId !== captureId || active?.paragraph !== paragraph;
    active = { captureId, paragraph, offset, scroll, line };
    if (changed || !CSS.highlights.has(highlightName)) {
      CSS.highlights.delete(highlightName);
      const ranges = line.pieces.map(makeRange).filter(Boolean);
      if (ranges.length) CSS.highlights.set(highlightName, new Highlight(...ranges));
    }
    if (scroll) scheduleCenter();
    else {
      if (pendingFrame !== undefined) cancelAnimationFrame(pendingFrame);
      pendingFrame = undefined;
      cancelScrollMotion();
    }
    return { ok: true };
  }

  function clearHighlight() {
    active = undefined;
    if (pendingFrame !== undefined) cancelAnimationFrame(pendingFrame);
    pendingFrame = undefined;
    cancelScrollMotion();
    CSS.highlights.delete(highlightName);
  }

  function makeRange({ node, start, end }) {
    if (!node.isConnected || start >= node.length) return;
    const range = document.createRange();
    range.setStart(node, start);
    range.setEnd(node, Math.min(node.length, end));
    return range;
  }

  function atOffset(line, offset) {
    let normalized = 0;
    let raw = 0;
    for (const run of line.raw.matchAll(/\S+/gu)) {
      raw = run.index + Math.min(run[0].length - 1, Math.max(0, offset - normalized));
      if (offset < normalized + run[0].length) break;
      normalized += run[0].length + 1;
    }
    for (const { node, start, end } of line.pieces) {
      if (raw < end - start) return makeRange({ node, start: start + raw, end: start + raw + 1 });
      raw -= end - start;
    }
  }

  function scheduleCenter() {
    if (document.hidden || pendingFrame !== undefined) return;
    pendingFrame = requestAnimationFrame(() => {
      pendingFrame = undefined;
      if (active?.scroll) centerPassage(active);
    });
  }

  function centerPassage({ line, offset }) {
    const ranges = [...(CSS.highlights.get(highlightName) ?? [])];
    if (!ranges.length) return;
    let top = Infinity;
    let bottom = -Infinity;
    for (const range of ranges) {
      const rect = range.getBoundingClientRect();
      if (rect.height < 1) continue;
      top = Math.min(top, rect.top);
      bottom = Math.max(bottom, rect.bottom);
    }
    if (!Number.isFinite(top)) return;
    const focus = atOffset(line, offset) ?? ranges[0];
    const element = focus.startContainer.parentElement;
    const viewports = scrollParents(element);
    const viewport = viewports[0];
    if (!viewport) return;
    let center = (top + bottom) / 2;
    if (bottom - top > (viewport.bottom - viewport.top) * 0.55) {
      const rect = focus.getBoundingClientRect();
      if (rect.height >= 1) center = (rect.top + rect.bottom) / 2;
    }
    const moves = [];
    for (const [index, port] of viewports.entries()) {
      const outer = viewports.slice(index);
      let low = Math.max(...outer.map(({ top }) => top));
      let high = Math.min(...outer.map(({ bottom }) => bottom));
      if (high <= low) ({ top: low, bottom: high } = port);
      const delta = center - (low + high) / 2;
      const current = port.element.scrollTop;
      const limit = Math.max(0, port.element.scrollHeight - port.element.clientHeight);
      const target = Math.min(limit, Math.max(0, current + delta));
      if (Math.abs(target - current) >= 3) {
        moves.push({ element: port.element, from: current, to: target });
        center -= target - current;
      }
    }
    animateScroll(moves);
  }

  function cancelScrollMotion() {
    if (scrollFrame !== undefined) cancelAnimationFrame(scrollFrame);
    scrollFrame = undefined;
  }

  function animateScroll(moves) {
    cancelScrollMotion();
    if (!moves.length) return;
    const farthest = Math.max(...moves.map(({ from, to }) => Math.abs(to - from)));
    const duration = Math.min(620, 230 + Math.sqrt(farthest) * 12);
    const started = performance.now();
    function step(now) {
      const progress = Math.min(1, Math.max(0, (now - started) / duration));
      const position = progress * progress * (3 - 2 * progress);
      for (const { element, from, to } of moves) {
        // Each frame applies one small step so the page's own scroll CSS cannot change the easing.
        element.scrollTo({ top: from + (to - from) * position, behavior: "instant" });
      }
      scrollFrame = progress < 1 ? requestAnimationFrame(step) : undefined;
    }
    scrollFrame = requestAnimationFrame(step);
  }

  function scrollParents(element) {
    const root = document.scrollingElement;
    const ports = [];
    for (let node = element; node && node !== root; node = parentOf(node)) {
      if (node.scrollHeight <= node.clientHeight + 1 || !/^(auto|scroll|overlay)$/.test(getComputedStyle(node).overflowY)) continue;
      const top = node.getBoundingClientRect().top + node.clientTop;
      ports.push({ element: node, top, bottom: top + node.clientHeight });
    }
    if (root) {
      const viewport = window.visualViewport;
      const top = viewport?.offsetTop ?? 0;
      ports.push({ element: root, top, bottom: top + (viewport?.height ?? innerHeight) });
    }
    return ports;
  }

  function parentOf(element) {
    return element.parentElement ?? (element.getRootNode() instanceof ShadowRoot ? element.getRootNode().host : null);
  }
})();
