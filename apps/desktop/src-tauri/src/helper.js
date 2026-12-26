(() => {
  // Put first in every page the Studio shows. It tells the app two things:
  // what went wrong in the page, and which element the user pointed at.
  const app = window.parent;
  if (app === window) return;
  const say = (m) => {
    try {
      app.postMessage({ agentrs: true, ...m }, "*");
    } catch {
      /* the app is gone */
    }
  };
  const short = (v, n) => String(v ?? "").slice(0, n);
  const hex = (c) => {
    const m = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(c);
    return m ? `#${m.slice(1).map((n) => (+n).toString(16).padStart(2, "0")).join("")}` : c;
  };
  let sent = 0;
  const wrong = (text, where) => {
    if (sent++ < 30) say({ type: "error", text: short(text, 600), where: short(where, 200) });
  };
  const place = (file, line) => (file ? `${String(file).replace(/^.*\/[0-9a-f]{32}\//, "").replace(/[?#].*$/, "")}${line ? `:${line}` : ""}` : "");
  window.addEventListener(
    "error",
    (e) => {
      const t = e.target;
      if (t && t !== window && (t.src || t.href)) wrong(`Couldn't load ${place(t.src || t.href)}`, t.tagName.toLowerCase());
      else wrong(e.message, place(e.filename, e.lineno));
    },
    true,
  );
  window.addEventListener("unhandledrejection", (e) => wrong(e.reason && (e.reason.message || e.reason), "promise"));
  const log = console.error;
  console.error = (...a) => {
    wrong(a.map((x) => (x instanceof Error ? x.message : typeof x === "object" ? JSON.stringify(x) : x)).join(" "), "console");
    log.apply(console, a);
  };

  // ---- Pointing ----
  let on = false;
  let at = null;
  let box = null;
  let tag = null;

  const nameOf = (el) => {
    const id = el.id && !/\d{4,}/.test(el.id) ? `#${CSS.escape(el.id)}` : "";
    if (id) return id;
    const cls = [...el.classList].filter((c) => !/[:[\]/]/.test(c)).slice(0, 2);
    return el.tagName.toLowerCase() + cls.map((c) => `.${CSS.escape(c)}`).join("");
  };
  const selector = (el) => {
    const parts = [];
    for (let e = el; e && e !== document.documentElement && parts.length < 6; e = e.parentElement) {
      let s = nameOf(e);
      const like = e.parentElement && !s.startsWith("#") ? [...e.parentElement.children].filter((c) => c.matches(s)) : [];
      if (like.length > 1) s += `:nth-child(${[...e.parentElement.children].indexOf(e) + 1})`;
      parts.unshift(s);
      try {
        if (document.querySelectorAll(parts.join(" > ")).length === 1) break;
      } catch {
        break;
      }
    }
    return parts.join(" > ");
  };
  // React keeps the component behind an element on the element itself.
  const component = (el) => {
    const key = Object.keys(el).find((k) => k.startsWith("__reactFiber$"));
    for (let f = key && el[key]; f; f = f.return) {
      const n = f.type && (f.type.displayName || f.type.name);
      if (n) return n;
    }
    return "";
  };
  const mark = () => {
    if (!box) {
      const css = "position:fixed;z-index:2147483647;pointer-events:none;box-sizing:border-box;";
      box = document.createElement("div");
      box.style.cssText = `${css}border:2px solid #3b82f6;background:rgba(59,130,246,.12);border-radius:4px;transition:all 60ms`;
      tag = document.createElement("div");
      tag.style.cssText = `${css}background:#1d4ed8;color:#fff;font:600 11px/1.6 system-ui;padding:1px 6px;border-radius:4px;max-width:70vw;overflow:hidden;text-overflow:ellipsis;white-space:nowrap`;
      document.documentElement.append(box, tag);
    }
    box.hidden = tag.hidden = !on || !at;
    if (box.hidden) return;
    const r = at.getBoundingClientRect();
    Object.assign(box.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
    tag.textContent = nameOf(at).replace(/\\/g, "");
    Object.assign(tag.style, { left: `${Math.max(2, r.left)}px`, top: `${r.top > 24 ? r.top - 22 : Math.min(innerHeight - 24, r.bottom + 4)}px` });
  };
  const over = (x, y) => {
    const el = document.elementFromPoint(x, y);
    if (el && el !== box && el !== tag) at = el;
    mark();
  };
  const pick = (el) => {
    const r = el.getBoundingClientRect();
    const st = getComputedStyle(el);
    const copy = el.cloneNode(true);
    say({
      type: "picked",
      selector: short(selector(el).replace(/\\/g, ""), 300),
      component: short(component(el), 80),
      text: short((el.innerText || el.getAttribute("aria-label") || el.getAttribute("alt") || "").replace(/\s+/g, " ").trim(), 160),
      html: short(copy.outerHTML, 700),
      style: `${Math.round(r.width)}×${Math.round(r.height)}px, ${st.fontSize} ${st.fontFamily.split(",")[0].replace(/["']/g, "")}, color ${hex(st.color)}${/^rgba\(.*, 0\)$/.test(st.backgroundColor) ? "" : `, background ${hex(st.backgroundColor)}`}`.slice(0, 200),
      rect: { x: r.left, y: r.top, w: r.width, h: r.height, vw: innerWidth, vh: innerHeight },
    });
  };
  const set = (v) => {
    on = v;
    if (!v) at = null;
    document.documentElement.style.cursor = v ? "crosshair" : "";
    mark();
  };
  addEventListener("message", (e) => {
    if (e.source !== app || !e.data) return;
    if (e.data.agentrs === "point") set(!!e.data.on);
    // Back to where you were, after the page was changed and shown again.
    if (e.data.agentrs === "scroll") scrollTo({ left: +e.data.x || 0, top: +e.data.y || 0, behavior: "instant" });
  });
  let told = 0;
  addEventListener("scroll", () => {
    clearTimeout(told);
    told = setTimeout(() => say({ type: "scroll", x: scrollX, y: scrollY }), 120);
  });
  addEventListener("mousemove", (e) => on && over(e.clientX, e.clientY), true);
  addEventListener("scroll", () => on && mark(), true);
  for (const type of ["mousedown", "mouseup", "pointerdown", "pointerup", "click", "submit"]) {
    addEventListener(
      type,
      (e) => {
        if (!on) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        if (type !== "click") return;
        over(e.clientX, e.clientY);
        if (at) pick(at);
      },
      true,
    );
  }
  addEventListener(
    "keydown",
    (e) => {
      if (on && e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        set(false);
        say({ type: "stopped" });
        return;
      }
      // Up to the element around it, for what a pointer can't reach.
      if (on && e.key === "ArrowUp" && at && at.parentElement && at !== document.body) {
        e.preventDefault();
        at = at.parentElement;
        mark();
      }
      if (on && e.key === "Enter" && at) {
        e.preventDefault();
        pick(at);
      }
    },
    true,
  );
  addEventListener("DOMContentLoaded", () => say({ type: "ready", title: short(document.title, 120) }));
})();
