/*
 * Tour engine — injected into the page by scripts/capture/harness.cjs for a
 * scene with a `tour`, and driven one action at a time from there.
 *
 * It draws a pointer and a caption pill over the app and moves the pointer
 * to whatever it clicks, the way the hand-recorded tour on the site does. It
 * lives in the page, not the app: the app is unmodified, and these elements
 * exist only in the recording.
 *
 * Every action resolves to true, or to a string naming what went wrong. The
 * harness logs those, because a selector that matched nothing otherwise
 * shows up as a tour that quietly skips a chapter.
 */
(() => {
  if (window.__tour) return;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // ── Overlay ─────────────────────────────────────────────────────────────

  const layer = document.createElement('div');
  layer.style.cssText =
    'position:fixed;inset:0;pointer-events:none;z-index:2147483647;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text",system-ui,sans-serif';
  document.body.appendChild(layer);

  const pill = document.createElement('div');
  pill.style.cssText =
    'position:absolute;top:22px;left:50%;transform:translate(-50%,-8px);opacity:0;' +
    'display:flex;align-items:center;gap:10px;padding:10px 20px 10px 16px;border-radius:999px;' +
    'background:rgba(12,14,20,.78);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);' +
    'border:1px solid rgba(255,255,255,.14);box-shadow:0 8px 30px rgba(0,0,0,.45);' +
    'color:#fff;font-size:21px;font-weight:600;letter-spacing:.01em;white-space:nowrap;' +
    'transition:opacity .35s ease,transform .35s ease';
  const dot = document.createElement('span');
  dot.style.cssText = 'width:10px;height:10px;border-radius:50%;flex:none';
  const label = document.createElement('span');
  pill.append(dot, label);
  layer.appendChild(pill);

  // A macOS-style arrow, drawn rather than an emoji so it reads at video size.
  const pointer = document.createElement('div');
  pointer.innerHTML =
    '<svg width="28" height="34" viewBox="0 0 28 34"><path d="M3 2 L3 27 L9.5 21 L14 31.5 L18.5 29.5 L14 19.5 L23 19.5 Z" ' +
    'fill="#fff" stroke="#000" stroke-width="2" stroke-linejoin="round"/></svg>';
  let px = innerWidth * 0.6;
  let py = innerHeight * 0.55;
  pointer.style.cssText =
    `position:absolute;left:0;top:0;transform:translate(${px}px,${py}px);` +
    'filter:drop-shadow(0 2px 4px rgba(0,0,0,.5));transition:transform .7s cubic-bezier(.45,.05,.25,1)';
  layer.appendChild(pointer);

  // The accent the app is themed with right now, so the pill's dot follows
  // the album tint like the rest of the window.
  const accent = () => {
    const cs = getComputedStyle(document.querySelector('.app') || document.documentElement);
    return (cs.getPropertyValue('--accent') || '').trim() || '#3cc8f0';
  };

  // ── Targets ─────────────────────────────────────────────────────────────

  /** `sel`, or `{ sel, text, nth }`: the nth match whose text starts with `text`. */
  function find(t) {
    const spec = typeof t === 'string' ? { sel: t } : t;
    let els = [...document.querySelectorAll(spec.sel)];
    if (spec.text) {
      const want = spec.text.toLowerCase();
      els = els.filter((e) => (e.textContent || '').trim().toLowerCase().startsWith(want));
    }
    // Hidden matches are skipped: the settings panel keeps its controls
    // mounted while closed, and clicking an invisible one does nothing.
    els = els.filter((e) => {
      const r = e.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    });
    return els[spec.nth || 0] || null;
  }
  const describe = (t) => (typeof t === 'string' ? t : JSON.stringify(t));

  async function moveTo(el, ms = 700) {
    const r = el.getBoundingClientRect();
    // Aim a little inside the element, the way a hand lands on a button.
    px = r.left + Math.min(r.width * 0.5, 40);
    py = r.top + r.height * 0.55;
    pointer.style.transitionDuration = `${ms}ms`;
    pointer.style.transform = `translate(${px}px,${py}px)`;
    await sleep(ms + 60);
  }

  function ripple() {
    const c = document.createElement('div');
    c.style.cssText =
      `position:absolute;left:${px - 18}px;top:${py - 18}px;width:36px;height:36px;border-radius:50%;` +
      'border:2px solid rgba(255,255,255,.9);opacity:.9;transform:scale(.4);' +
      'transition:transform .45s ease-out,opacity .45s ease-out';
    layer.insertBefore(c, pointer);
    requestAnimationFrame(() => {
      c.style.transform = 'scale(1.4)';
      c.style.opacity = '0';
    });
    setTimeout(() => c.remove(), 600);
  }

  // ── Actions ─────────────────────────────────────────────────────────────

  let zoom = { s: 1, tx: 0, ty: 0 };

  async function act(a) {
    switch (a.do) {
      case 'caption': {
        pill.style.opacity = '0';
        pill.style.transform = 'translate(-50%,-8px)';
        await sleep(a.text ? 300 : 0);
        if (!a.text) return true;
        label.textContent = a.text;
        // Top by default; a chapter whose subject sits at the top of the
        // frame (the notch) moves it down so it never covers that subject.
        pill.style.top = a.top ? `${a.top}px` : '22px';
        dot.style.background = accent();
        pill.style.opacity = '1';
        pill.style.transform = 'translate(-50%,0)';
        await sleep(350);
        return true;
      }
      case 'wait':
        await sleep(a.ms);
        return true;
      case 'move':
      case 'click':
      case 'dblclick':
      case 'hover': {
        const el = find(a.target);
        if (!el) return `no element for ${describe(a.target)}`;
        // A zero-sized box would send the drawn pointer to the corner of the
        // window and click nothing the viewer can see.
        const box = el.getBoundingClientRect();
        if (!box.width || !box.height) return `${describe(a.target)} has no size`;
        await moveTo(el, a.ms);
        if (a.do === 'hover') {
          el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
          el.dispatchEvent(new MouseEvent('mouseenter', { bubbles: false }));
        }
        if (a.do === 'click' || a.do === 'dblclick') {
          ripple();
          await sleep(120);
          if (a.do === 'click') el.click();
          else el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, view: window }));
        }
        return true;
      }
      case 'focus': {
        // The drawn pointer is an overlay, so the page never sees a real
        // :hover. Controls that appear on hover or focus-within (the strip's
        // Tune and Expand) are revealed through focus instead, which is the
        // path a keyboard user takes. focusVisible:false keeps the ring off
        // the video where Chromium honours it.
        const el = find(a.target);
        if (!el) return `no element for ${describe(a.target)}`;
        el.focus({ focusVisible: false });
        return document.activeElement === el ? true : `${describe(a.target)} did not take focus`;
      }
      case 'key':
        document.dispatchEvent(new KeyboardEvent('keydown', { key: a.key, bubbles: true }));
        window.dispatchEvent(new KeyboardEvent('keydown', { key: a.key, bubbles: true }));
        return true;
      case 'zoom': {
        // A camera push-in, the way an editor zooms a screen recording: the
        // app under the overlay is scaled, the caption and pointer are not,
        // and nothing in the app changes. Clicks still land, because
        // getBoundingClientRect reports the scaled boxes. For changes that
        // are real but small on screen, like AI Enhance's few dB.
        const root = document.getElementById('root');
        if (!root) return 'no #root to zoom';
        const ms = a.ms ?? 900;
        root.style.transformOrigin = '0 0';
        root.style.transition = `transform ${ms}ms cubic-bezier(.45,.05,.25,1)`;
        const s = a.scale ?? 1;
        if (s === 1 || !a.target) {
          zoom = { s: 1, tx: 0, ty: 0 };
          root.style.transform = '';
        } else {
          const els = [].concat(a.target).map(find);
          if (els.some((e) => !e)) return `no element for ${describe(a.target)}`;
          // Frame the union of the targets, measured unzoomed.
          const box = els.map((e) => e.getBoundingClientRect()).reduce((b, r) => ({
            l: Math.min(b.l, r.left), t: Math.min(b.t, r.top),
            r: Math.max(b.r, r.right), b: Math.max(b.b, r.bottom),
          }), { l: Infinity, t: Infinity, r: -Infinity, b: -Infinity });
          const cx = ((box.l + box.r) / 2 - zoom.tx) / zoom.s;
          const cy = ((box.t + box.b) / 2 - zoom.ty) / zoom.s;
          // Centred on the targets, but never past the window's own edges:
          // a gap there would show as a black bar in the video.
          const tx = Math.min(0, Math.max(innerWidth * (1 - s), innerWidth / 2 - s * cx));
          const ty = Math.min(0, Math.max(innerHeight * (1 - s), innerHeight / 2 - s * cy));
          zoom = { s, tx, ty };
          root.style.transform = `translate(${tx}px,${ty}px) scale(${s})`;
        }
        await sleep(ms + 60);
        return true;
      }
      case 'park': {
        // Somewhere out of the way, so a long hold is not a pointer sitting
        // on top of the thing the chapter is about.
        px = innerWidth * (a.x ?? 0.62);
        py = innerHeight * (a.y ?? 0.62);
        pointer.style.transitionDuration = `${a.ms ?? 800}ms`;
        pointer.style.transform = `translate(${px}px,${py}px)`;
        await sleep((a.ms ?? 800) + 60);
        return true;
      }
      default:
        return `unknown action ${a.do}`;
    }
  }

  window.__tour = { act };
})();
