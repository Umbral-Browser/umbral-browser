/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Opt-in layout cleanup only. uBlock Origin remains responsible for blocking
// requests and applying its signed filter lists. Never remove a DOM node.
const AD =
  ".ad-slot,.ad-unit,.ad-wrapper,.ad-container,.adsbygoogle,[data-ad-slot]";
const BOX = "div,aside,section,ins,span";
const AD_URL = /\/(?:ads?|advertisements?|adverts?|adserver)\//i;
const LABEL =
  /^(?:ad|ads|advertisement|advertising|publicidad|anuncio|anuncios)\s*$/i;
const LIMIT = 150;

export class UmbralCosmeticChild extends JSWindowActorChild {
  #collapsed = new Map();
  #pending = new Set();
  #observer;
  #timer;
  #win;

  handleEvent(event) {
    if (event.type === "pagehide") {
      this.#stop();
      return;
    }
    const doc = this.document;
    if (
      this.#observer ||
      !doc.body ||
      this.browsingContext.parent ||
      !doc.nodePrincipal.isContentPrincipal ||
      event.target !== doc
    ) {
      return;
    }
    this.#win = this.contentWindow;
    this.#observer = new this.#win.MutationObserver(changes => {
      for (const change of changes) {
        const node = change.target;
        const element =
          node.nodeType === node.ELEMENT_NODE ? node : node.parentElement;
        if (!element) {
          continue;
        }
        const ad = element.closest(AD);
        if (ad) {
          this.#queue(ad);
        }
        if (change.type === "childList") {
          for (const child of change.addedNodes) {
            if (child.nodeType === child.ELEMENT_NODE) {
              this.#queue(child);
            }
          }
        }
        // Always recheck an existing collapsed box when its contents change.
        for (
          let box = element, depth = 0;
          box && depth < 6;
          depth++, box = box.parentElement
        ) {
          if (this.#collapsed.has(box)) {
            this.#queue(box);
            break;
          }
        }
      }
    });
    this.#observer.observe(doc.body, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: [
        "class",
        "style",
        "hidden",
        "data-ad-status",
        "data-ad-slot",
        "src",
        "srcset",
        "alt",
        "role",
        "aria-label",
        "tabindex",
        "contenteditable",
      ],
    });
    doc.addEventListener("load", this.#imageChanged, true);
    doc.addEventListener("error", this.#imageChanged, true);
    this.#queue(doc.body);
  }

  #imageChanged = event => {
    if (event.target.localName === "img") {
      const ad = event.target.parentElement?.closest(AD);
      if (ad) {
        this.#queue(ad);
      } else if (
        AD_URL.test(event.target.getAttribute("src") || "") &&
        event.target.parentElement?.querySelector(AD)
      ) {
        this.#queue(event.target.parentElement);
      }
    }
  };

  #queue(root) {
    if (this.#pending.size < LIMIT) {
      this.#pending.add(root);
    }
    if (this.#timer || !this.#win) {
      return;
    }
    this.#timer = this.#win.setTimeout(() => {
      this.#timer = null;
      this.#refresh();
    }, 140);
  }

  #adOnly(box) {
    // Limit both scope and work on dynamic sites. Leave uncertain layouts
    // alone, including media, controls, links, shadow hosts and text.
    let evidence = false;
    let budget = 32;
    const inspect = (node, depth) => {
      if (--budget < 0 || depth > 4) {
        return false;
      }
      if (node.nodeType === node.COMMENT_NODE) {
        return true;
      }
      if (node.nodeType === node.TEXT_NODE) {
        const text = node.data.trim();
        return !text || LABEL.test(text);
      }
      if (
        node.nodeType !== node.ELEMENT_NODE ||
        node.shadowRoot ||
        node.matches(
          "[tabindex],[contenteditable],[role],[aria-label],[onclick]"
        )
      ) {
        return false;
      }
      if (node.localName === "img") {
        if (
          !node.complete ||
          node.naturalWidth ||
          !AD_URL.test(node.getAttribute("src") || "") ||
          (node.alt && !LABEL.test(node.alt.trim()))
        ) {
          return false;
        }
        evidence = true;
        return true;
      }
      if (!node.matches(BOX)) {
        return false;
      }
      const style = this.#win.getComputedStyle(node);
      if (style.backgroundImage !== "none") {
        return false;
      }
      for (const pseudo of ["::before", "::after"]) {
        const generated = this.#win.getComputedStyle(node, pseudo);
        if (
          generated.backgroundImage !== "none" ||
          !["none", "normal", '""'].includes(generated.content)
        ) {
          return false;
        }
      }
      if (
        node.matches(AD) &&
        (node.getAttribute("data-ad-status") === "unfilled" ||
          (!this.#collapsed.has(node) && style.display === "none"))
      ) {
        evidence = true;
      }
      for (const child of node.childNodes) {
        if (!inspect(child, depth + 1)) {
          return false;
        }
      }
      return true;
    };
    return (
      box.matches(BOX) &&
      !box.isContentEditable &&
      inspect(box, 0) &&
      evidence &&
      (box.matches(AD) || !!box.querySelector(":scope > :is(" + AD + ")"))
    );
  }

  #refresh() {
    const candidates = new Set();
    for (const node of this.#pending) {
      if (!node.isConnected) {
        continue;
      }
      if (node.matches(AD)) {
        candidates.add(node);
      }
      for (const ad of node.querySelectorAll(AD)) {
        candidates.add(ad);
        if (candidates.size >= LIMIT) {
          break;
        }
      }
      if (candidates.size >= LIMIT) {
        break;
      }
    }
    this.#pending.clear();
    for (const box of this.#collapsed.keys()) {
      if (!box.isConnected || !this.#adOnly(box)) {
        this.#restore(box);
      }
    }
    for (const ad of candidates) {
      if (this.#collapsed.size >= LIMIT) {
        break;
      }
      const parent = ad.parentElement;
      const box = parent?.matches(BOX) && this.#adOnly(parent) ? parent : ad;
      if (
        this.#collapsed.has(box) ||
        this.#collapsed.has(parent) ||
        this.#win.getComputedStyle(box).display === "none" ||
        !this.#adOnly(box)
      ) {
        continue;
      }
      this.#collapsed.set(box, {
        display: box.style.display,
        priority: box.style.getPropertyPriority("display"),
      });
      box.style.setProperty("display", "none", "important");
    }
  }

  #restore(box) {
    const { display, priority } = this.#collapsed.get(box);
    if (
      box.style.display === "none" &&
      box.style.getPropertyPriority("display") === "important"
    ) {
      box.style.setProperty("display", display, priority);
    }
    this.#collapsed.delete(box);
  }

  #stop() {
    this.#observer?.disconnect();
    this.#observer = null;
    if (this.#timer) {
      this.#win.clearTimeout(this.#timer);
    }
    this.#timer = null;
    this.#win?.document.removeEventListener("load", this.#imageChanged, true);
    this.#win?.document.removeEventListener("error", this.#imageChanged, true);
    this.#pending.clear();
    for (const box of this.#collapsed.keys()) {
      this.#restore(box);
    }
    this.#win = null;
  }

  willDestroy() {
    this.#stop();
  }
}
