// ============================================================
// Brand Concierge Injector - content.js
// Injects an inline Brand Concierge experience after the host page is fully loaded.
// Alloy runs in an isolated namespace so the host page's datastream is unaffected.
// All brand strings and credentials come from the options page.
// ============================================================

// ── Defaults (used when nothing is stored in options) ─────────
const DEFAULT_ALLOY_CDN = "https://cdn1.adoberesources.net/alloy/2.32.0/alloy.min.js";
const DEFAULT_BC_CDN    = "https://experience.adobe.net/solutions/experience-platform-brand-concierge-web-agent/static-assets/main.js";
const DEFAULT_EDGE_DOMAIN = "edge.adobedc.net";
const BC_ALLOY_INSTANCE = "bcAlloy";
const BC_TARGET_XPATH = "/html/body/div[2]/div/div/main/div/div/div/div/div/div[1]/div/div/div[2]";

// Populated by waitForBridgeConfig() before init runs
let _storedConfig = {};

// Read config written by config-bridge.js (isolated world) into the
// data-bc-config attribute on <html>. Both worlds share the DOM so
// no script execution — and no CSP issues — are involved.
function readDomConfig() {
  try {
    const raw = document.documentElement.getAttribute("data-bc-config");
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
}

// Poll until the attribute appears (chrome.storage.local.get is async so
// it may not be written yet when document_end fires).
function waitForBridgeConfig(maxWaitMs = 2000) {
  return new Promise((resolve) => {
    const immediate = readDomConfig();
    if (immediate) { resolve(immediate); return; }

    const interval = setInterval(() => {
      const result = readDomConfig();
      if (result !== null) {
        clearInterval(interval);
        clearTimeout(giveUp);
        resolve(result);
      }
    }, 50);

    const giveUp = setTimeout(() => {
      clearInterval(interval);
      console.warn("[Hyundai BC] Config bridge timed out — using empty config.");
      resolve({});
    }, maxWaitMs);
  });
}

// ── CDN loading ───────────────────────────────────────────────

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error("[BC] Failed to load: " + src));
    document.head.appendChild(s);
  });
}

function initAlloyStub(instanceName) {
  (function (n, o) {
    o.forEach(function (o) {
      n[o] || (
        (n.__alloyNS = n.__alloyNS || []).push(o),
        (n[o] = function () {
          var u = arguments;
          return new Promise(function (i, l) { n[o].q.push([i, l, u]); });
        }),
        (n[o].q = [])
      );
    });
  })(window, [instanceName]);
}

// The host page may already have an Alloy instance. Alloy's CDN bundle initializes
// every name in __alloyNS, so expose only our namespace while loading a second copy;
// otherwise the bundle tries to initialize the host's already-running instance again.
async function loadIsolatedAlloyInstance(src, instanceName) {
  const hostNamespaces = Array.isArray(window.__alloyNS) ? window.__alloyNS : [];
  const isolatedNamespaces = [];

  window.__alloyNS = isolatedNamespaces;
  initAlloyStub(instanceName);

  try {
    await loadScript(src);
  } finally {
    for (const namespace of isolatedNamespaces) {
      if (!hostNamespaces.includes(namespace)) hostNamespaces.push(namespace);
    }
    window.__alloyNS = hostNamespaces;
  }
}

// Kicked off after bridge config is received; awaited before BC bootstrap
let _setupPromise = null;
function ensureSetup() {
  if (!_setupPromise) {
    _setupPromise = (async () => {
      const ac = _storedConfig.alloyConfig || {};

      const alloyCdn = _storedConfig.bcMainJsUrl
        ? DEFAULT_ALLOY_CDN                              // always use stable Alloy CDN
        : DEFAULT_ALLOY_CDN;
      const bcCdn = _storedConfig.bcMainJsUrl || DEFAULT_BC_CDN;

      await loadIsolatedAlloyInstance(alloyCdn, BC_ALLOY_INSTANCE);
      await loadScript(bcCdn);

      if (!ac.datastreamId || !ac.orgId) {
        throw new Error(
          "[BC] datastreamId and orgId must be set in the extension options page before use."
        );
      }

      await window[BC_ALLOY_INSTANCE]("configure", {
        defaultConsent:           ac.defaultConsent           ?? "in",
        edgeDomain:               ac.edgeDomain               ?? DEFAULT_EDGE_DOMAIN,
        edgeBasePath:             ac.edgeBasePath             ?? "ee",
        datastreamId:             ac.datastreamId,
        orgId:                    ac.orgId,
        debugEnabled:             ac.debugEnabled             ?? true,
        idMigrationEnabled:       ac.idMigrationEnabled       ?? false,
        thirdPartyCookiesEnabled: ac.thirdPartyCookiesEnabled ?? false,
        prehidingStyle: ".personalization-container { opacity: 0 !important }",
      });

      await window[BC_ALLOY_INSTANCE]("sendEvent", {});
      console.log("[BC] Alloy configured →", ac.edgeDomain ?? DEFAULT_EDGE_DOMAIN);
    })();
  }
  return _setupPromise;
}

// ── HTML injection ────────────────────────────────────────────

function getElementByXPath(xpath) {
  return document.evaluate(
    xpath,
    document,
    null,
    XPathResult.FIRST_ORDERED_NODE_TYPE,
    null
  ).singleNodeValue;
}

function waitForXPath(xpath, maxWaitMs = 30000) {
  return new Promise((resolve, reject) => {
    const immediate = getElementByXPath(xpath);
    if (immediate) {
      resolve(immediate);
      return;
    }

    const observer = new MutationObserver(() => {
      const target = getElementByXPath(xpath);
      if (!target) return;
      observer.disconnect();
      clearTimeout(timeout);
      resolve(target);
    });

    observer.observe(document.body, { childList: true, subtree: true });

    const timeout = setTimeout(() => {
      observer.disconnect();
      reject(new Error(`[BC] Target XPath was not found: ${xpath}`));
    }, maxWaitMs);
  });
}

function injectUI(target) {
  const existing = document.getElementById("bc-inline-concierge");
  if (existing) return existing;

  const brandName = _storedConfig.brandName || "Australia Post Concierge";
  const backdrop = document.createElement("div");
  backdrop.id = "bc-modal-backdrop";
  backdrop.setAttribute("aria-hidden", "true");

  const section = document.createElement("section");
  section.id = "bc-inline-concierge";
  section.setAttribute("role", "region");
  section.setAttribute("aria-label", brandName);
  section.setAttribute("aria-modal", "false");
  section.innerHTML = `
    <button id="bc-modal-close" type="button">&times;</button>
    <div id="bc-inline-welcome">
      <div class="bc-welcome-content">
        <h2 class="bc-welcome-heading"></h2>
        <p class="bc-welcome-subheading"></p>
        <button class="bc-welcome-prompt" type="button">
          <span class="bc-welcome-sparkle" aria-hidden="true">✣</span>
          <span class="bc-welcome-placeholder"></span>
          <span class="bc-welcome-send" aria-hidden="true">▷</span>
        </button>
        <div class="bc-welcome-suggestions" aria-label="Suggested questions"></div>
        <p class="bc-welcome-disclaimer"></p>
      </div>
    </div>
    <div id="brand-concierge-mount"></div>
  `;

  section.querySelector("#bc-modal-close").setAttribute("aria-label", `Close ${brandName}`);
  populateInlineWelcome(section);
  document.body.appendChild(backdrop);
  target.appendChild(section);
  initInteractionMode(section, backdrop);
  return section;
}

let bcInitialized = false;
let conciergeEngaged = false;
let conciergeInlineAnchor = null;

function populateInlineWelcome(section) {
  const styleConfig = _storedConfig.styleConfig || {};
  const text = styleConfig.text || {};
  const configuredExamples = styleConfig.arrays?.["welcome.examples"] || [];
  const fallbackExamples = [
    "How do Parcel Lockers make regional deliveries easier?",
    "How do I calculate domestic parcel postage costs?",
    "Where can I get an exact postage estimate?",
    "How do I request a Bluey coin collection back-order?",
  ];
  const examples = configuredExamples
    .map((example) => typeof example === "string" ? example : example?.text)
    .filter(Boolean)
    .slice(0, 4);

  section.querySelector(".bc-welcome-heading").textContent =
    text["welcome.heading"] || "How can we help you today?";
  section.querySelector(".bc-welcome-subheading").textContent =
    text["welcome.subheading"] ||
    "Track a parcel, find sending options, or get help from Australia Post.";
  section.querySelector(".bc-welcome-placeholder").textContent =
    text["input.placeholder"] || "What do you need help with today?";
  section.querySelector(".bc-welcome-disclaimer").textContent =
    styleConfig.disclaimer?.text ||
    "AI responses may be inaccurate or misleading. Be sure to double-check answers and sources.";

  const suggestions = section.querySelector(".bc-welcome-suggestions");
  for (const question of examples.length ? examples : fallbackExamples) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "bc-welcome-suggestion";
    button.innerHTML = '<span aria-hidden="true">✣</span><span></span>';
    button.lastElementChild.textContent = question;
    suggestions.appendChild(button);
  }
}

function setConciergeEngaged(engaged) {
  const section = document.getElementById("bc-inline-concierge");
  const backdrop = document.getElementById("bc-modal-backdrop");
  if (!section || !backdrop || conciergeEngaged === engaged) return;

  conciergeEngaged = engaged;

  if (engaged) {
    conciergeInlineAnchor = document.createComment("bc-inline-position");
    section.parentNode.insertBefore(conciergeInlineAnchor, section);
    document.body.appendChild(section);
  }

  section.classList.toggle("bc-engaged", engaged);
  backdrop.classList.toggle("bc-visible", engaged);
  document.documentElement.classList.toggle("bc-modal-open", engaged);
  section.setAttribute("aria-modal", String(engaged));
  section.setAttribute("role", engaged ? "dialog" : "region");

  if (!engaged && conciergeInlineAnchor?.parentNode) {
    conciergeInlineAnchor.parentNode.insertBefore(section, conciergeInlineAnchor);
    conciergeInlineAnchor.remove();
    conciergeInlineAnchor = null;
  }

  requestAnimationFrame(() => window.dispatchEvent(new Event("resize")));
}

function initInteractionMode(section, backdrop) {
  const closeButton = section.querySelector("#bc-modal-close");
  const engage = () => setConciergeEngaged(true);
  const disengage = () => setConciergeEngaged(false);

  section.querySelector("#bc-inline-welcome").addEventListener("click", (event) => {
    if (event.target.closest("button")) engage();
  });
  section.querySelector("#brand-concierge-mount").addEventListener("click", engage);
  section.querySelector("#brand-concierge-mount").addEventListener("input", engage);

  closeButton.addEventListener("click", (event) => {
    event.stopPropagation();
    disengage();
  });
  backdrop.addEventListener("click", disengage);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && conciergeEngaged) disengage();
  });
}

function bootstrapBC() {
  if (bcInitialized) {
    requestAnimationFrame(() => window.dispatchEvent(new Event("resize")));
    return;
  }

  if (!window.adobe?.concierge?.bootstrap) {
    console.error("[BC] Brand Concierge client not loaded.");
    return;
  }

  const styleConfig = _storedConfig.styleConfig || null;

  window.adobe.concierge.bootstrap({
    instanceName: BC_ALLOY_INSTANCE,
    stylingConfigurations: styleConfig,
    selector: "#brand-concierge-mount",
    stickySession: false,
  });

  bcInitialized = true;
  console.log("[BC] Brand Concierge bootstrapped");
}

// ── Theme application ─────────────────────────────────────────
// Called after injectUI() so the inline mount exists.

function applyTheme() {
  const theme = _storedConfig.styleConfig?.theme;
  if (!theme) return;

  const primary     = theme["--color-button-submit"]       || theme["--color-primary"];
  const primaryDark = theme["--color-button-submit-hover"] || primary;
  const font        = theme["--font-family"]               || "'Trebuchet MS', Arial, sans-serif";
  const text        = theme["--color-text"]                || "#1f2937";

  // 1. CSS custom properties on :root (drives var() in injected.css)
  const root = document.documentElement;
  root.style.setProperty("--bc-primary",      primary);
  root.style.setProperty("--bc-primary-dark", primaryDark);
  root.style.setProperty("--bc-font",         font);
  root.style.setProperty("--bc-text",         text);

  const inlineConcierge = document.getElementById("bc-inline-concierge");
  if (inlineConcierge) {
    inlineConcierge.style.fontFamily = font;
    inlineConcierge.style.color = text;
  }

  console.log("[BC] Theme applied →", { primary, primaryDark, font });
}

// ── Toast notification ────────────────────────────────────────

function showStatusToast() {
  const brandName = _storedConfig.brandName || "AI Concierge";
  const theme     = _storedConfig.styleConfig?.theme;
  const primary   = theme?.["--color-button-submit"] || theme?.["--color-primary"] || null;

  const toast = document.createElement("div");
  toast.id = "bc-status-toast";
  toast.textContent = `✓ ${brandName} extension loaded`;
  if (primary) toast.style.background = primary;
  document.body.appendChild(toast);
  setTimeout(() => toast.remove(), 4000);
}

// ── Bootstrap ─────────────────────────────────────────────────

async function init() {
  // Receive stored config from the isolated-world bridge before doing anything
  _storedConfig = await waitForBridgeConfig();

  // Only inject on the configured site domain
  const siteDomain = _storedConfig.siteDomain;
  if (siteDomain && !window.location.hostname.endsWith(siteDomain)) return;

  const target = await waitForXPath(BC_TARGET_XPATH);
  injectUI(target);
  applyTheme();
  showStatusToast();

  await ensureSetup();
  bootstrapBC();

  console.log("[BC] Inline UI injected and ready", {
    targetXPath: BC_TARGET_XPATH,
    config: _storedConfig,
  });
}

function start() {
  init().catch((err) => console.error("[BC] Setup failed:", err));
}

if (document.readyState === "complete") {
  start();
} else {
  window.addEventListener("load", start, { once: true });
}
