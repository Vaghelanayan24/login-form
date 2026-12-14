(() => {
  const SVG_W = 1000;
  const SVG_H = 620;
  const ROW_COUNT = 28;
  const ROWS = Array.from({ length: ROW_COUNT }, (_, i) => i);
  const TRANSITION_MS = 1120;

  const authCard = document.getElementById("authCard");
  const liquidPath = document.getElementById("liquidPath");
  const toastEl = document.getElementById("toast");

  const heroSignin = document.getElementById("heroSignin");
  const heroSignup = document.getElementById("heroSignup");
  const formSignin = document.getElementById("formSignin");
  const formSignup = document.getElementById("formSignup");

  let currentMode = "signin";
  let isAnimating = false;
  let rafId = null;
  let toastTimer = null;

  /**
   * Start offsets (0..1) per row: one gentle bow down the edge, so it curves
   * as it travels but never goes ragged. The bow's phase is new each time, so
   * no two swaps lead with the same part, yet every one stays calm.
   */
  function rowOffsets() {
    const a = Math.random() * Math.PI * 2;
    const raw = ROWS.map((_, i) => Math.sin(a + i * 0.13));
    const lo = Math.min(...raw);
    const hi = Math.max(...raw);
    return raw.map((v) => (hi === lo ? 0.5 : (v - lo) / (hi - lo)));
  }

  /**
   * Resting curve for the blue panel's inner boundary (normalized 0..1 across card width).
   * Gently bows outward near the upper third and sweeps gracefully inward at the bottom.
   */
  function restCurve(u) {
    return 0.455 + 0.26 * u - 0.49 * u * u;
  }

  function clamp(v, min, max) {
    return Math.min(max, Math.max(min, v));
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function easeInOutCubic(t) {
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  }

  function easeOutQuint(t) {
    return 1 - Math.pow(1 - t, 5);
  }

  function buildSmoothClosedPath(leftX, rightX) {
    const n = leftX.length;
    const ys = ROWS.map((i) => (i / (n - 1)) * SVG_H);

    const parts = [];
    parts.push(`M ${leftX[0].toFixed(2)} 0`);
    parts.push(`L ${rightX[0].toFixed(2)} 0`);

    // Down the right edge using midpoint quadratic Bezier smoothing
    if (n > 2) {
      const firstMidX = (rightX[0] + rightX[1]) / 2;
      const firstMidY = (ys[0] + ys[1]) / 2;
      parts.push(`L ${firstMidX.toFixed(2)} ${firstMidY.toFixed(2)}`);

      for (let i = 1; i < n - 1; i++) {
        const midX = (rightX[i] + rightX[i + 1]) / 2;
        const midY = (ys[i] + ys[i + 1]) / 2;
        parts.push(`Q ${rightX[i].toFixed(2)} ${ys[i].toFixed(2)} ${midX.toFixed(2)} ${midY.toFixed(2)}`);
      }
    }
    parts.push(`L ${rightX[n - 1].toFixed(2)} ${SVG_H}`);
    parts.push(`L ${leftX[n - 1].toFixed(2)} ${SVG_H}`);

    // Up the left edge using midpoint quadratic Bezier smoothing
    if (n > 2) {
      const lastMidX = (leftX[n - 1] + leftX[n - 2]) / 2;
      const lastMidY = (ys[n - 1] + ys[n - 2]) / 2;
      parts.push(`L ${lastMidX.toFixed(2)} ${lastMidY.toFixed(2)}`);

      for (let i = n - 2; i > 0; i--) {
        const midX = (leftX[i] + leftX[i - 1]) / 2;
        const midY = (ys[i] + ys[i - 1]) / 2;
        parts.push(`Q ${leftX[i].toFixed(2)} ${ys[i].toFixed(2)} ${midX.toFixed(2)} ${midY.toFixed(2)}`);
      }
    }
    parts.push(`L ${leftX[0].toFixed(2)} 0 Z`);

    return parts.join(" ");
  }

  function getRestingEdges(mode) {
    const leftX = [];
    const rightX = [];
    for (let i = 0; i < ROW_COUNT; i++) {
      const u = i / (ROW_COUNT - 1);
      const curve = restCurve(u);
      if (mode === "signin") {
        leftX.push(0);
        rightX.push(curve * SVG_W);
      } else {
        leftX.push((1 - curve) * SVG_W);
        rightX.push(SVG_W);
      }
    }
    return { leftX, rightX };
  }

  function renderLiquidAtRest(mode) {
    const { leftX, rightX } = getRestingEdges(mode);
    liquidPath.setAttribute("d", buildSmoothClosedPath(leftX, rightX));
  }

  function syncPaneAccessibility(mode) {
    const isSignin = mode === "signin";
    heroSignin.inert = !isSignin;
    formSignin.inert = !isSignin;
    heroSignup.inert = isSignin;
    formSignup.inert = isSignin;

    heroSignin.setAttribute("aria-hidden", String(!isSignin));
    formSignin.setAttribute("aria-hidden", String(!isSignin));
    heroSignup.setAttribute("aria-hidden", String(isSignin));
    formSignup.setAttribute("aria-hidden", String(isSignin));
  }

  function switchMode(targetMode) {
    if (targetMode === currentMode || isAnimating) return;

    const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (prefersReducedMotion) {
      currentMode = targetMode;
      authCard.dataset.mode = targetMode;
      syncPaneAccessibility(targetMode);
      renderLiquidAtRest(targetMode);
      return;
    }

    isAnimating = true;
    const fromMode = currentMode;
    const offsets = rowOffsets();
    const startEdges = getRestingEdges(fromMode);
    const endEdges = getRestingEdges(targetMode);

    let modeSwapped = false;
    let revealStarted = false;

    authCard.dataset.sweeping = "true";
    delete authCard.dataset.revealing;

    const startTime = performance.now();

    function frame(now) {
      const elapsed = now - startTime;
      const t = clamp(elapsed / TRANSITION_MS, 0, 1);

      const leftX = new Array(ROW_COUNT);
      const rightX = new Array(ROW_COUNT);

      for (let i = 0; i < ROW_COUNT; i++) {
        const off = offsets[i];

        // Leading edge surges across to fill the card; trailing edge follows after a swell delay
        const leadStart = off * 0.18;
        const leadProgress = clamp((t - leadStart) / 0.38, 0, 1);
        const leadEase = easeInOutCubic(leadProgress);

        const trailStart = 0.28 + off * 0.20;
        const trailProgress = clamp((t - trailStart) / 0.50, 0, 1);
        const trailEase = easeOutQuint(trailProgress);

        if (targetMode === "signup") {
          // Sweeping Left -> Right
          const r = lerp(startEdges.rightX[i], endEdges.rightX[i], leadEase);
          const l = lerp(startEdges.leftX[i], endEdges.leftX[i], trailEase);
          rightX[i] = r;
          leftX[i] = Math.min(l, r);
        } else {
          // Sweeping Right -> Left
          const l = lerp(startEdges.leftX[i], endEdges.leftX[i], leadEase);
          const r = lerp(startEdges.rightX[i], endEdges.rightX[i], trailEase);
          leftX[i] = l;
          rightX[i] = Math.max(r, l);
        }
      }

      liquidPath.setAttribute("d", buildSmoothClosedPath(leftX, rightX));

      // Swap DOM mode mid-sweep while panes are faded out
      if (!modeSwapped && t >= 0.62) {
        modeSwapped = true;
        currentMode = targetMode;
        authCard.dataset.mode = targetMode;
        syncPaneAccessibility(targetMode);
      }

      // Fade incoming text, spheres & form in cleanly as wave settles
      if (!revealStarted && t >= 0.72) {
        revealStarted = true;
        delete authCard.dataset.sweeping;
        authCard.dataset.revealing = "true";
      }

      if (t < 1) {
        rafId = requestAnimationFrame(frame);
      } else {
        renderLiquidAtRest(targetMode);
        delete authCard.dataset.sweeping;
        delete authCard.dataset.revealing;
        isAnimating = false;
        rafId = null;

        // Focus first field on new form for seamless keyboard UX
        const focusTarget = targetMode === "signup"
          ? document.getElementById("signupName")
          : document.getElementById("signinEmail");
        if (focusTarget) {
          focusTarget.focus({ preventScroll: true });
        }
      }
    }

    if (rafId) cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(frame);
  }

  function showToast(message, isError = false) {
    toastEl.textContent = message;
    toastEl.classList.toggle("is-error", isError);
    toastEl.classList.add("is-visible");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.classList.remove("is-visible");
    }, 3200);
  }

  function syncFieldValueState(fieldEl, inputEl) {
    const hasVal = inputEl.value.trim().length > 0;
    fieldEl.classList.toggle("has-value", hasVal);
    if (hasVal) {
      fieldEl.classList.remove("is-invalid");
    }
  }

  function initFields() {
    const fields = document.querySelectorAll("[data-field]");
    fields.forEach((fieldEl) => {
      const inputEl = fieldEl.querySelector("input");
      if (!inputEl) return;
      syncFieldValueState(fieldEl, inputEl);
      inputEl.addEventListener("input", () => syncFieldValueState(fieldEl, inputEl));
      inputEl.addEventListener("change", () => syncFieldValueState(fieldEl, inputEl));
    });
  }

  function initPasswordToggles() {
    document.querySelectorAll("[data-toggle-pw]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const targetId = btn.getAttribute("data-toggle-pw");
        const input = document.getElementById(targetId);
        if (!input) return;
        const showing = input.type === "text";
        input.type = showing ? "password" : "text";
        btn.textContent = showing ? "SHOW" : "HIDE";
        btn.setAttribute("aria-label", showing ? "Show password" : "Hide password");
      });
    });
  }

  function validateEmail(email) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  }

  function markInvalid(inputEl) {
    const fieldEl = inputEl.closest("[data-field]");
    if (fieldEl) fieldEl.classList.add("is-invalid");
    inputEl.focus();
  }

  function initForms() {
    document.querySelectorAll("[data-switch]").forEach((btn) => {
      btn.addEventListener("click", () => {
        switchMode(btn.getAttribute("data-switch"));
      });
    });

    document.getElementById("signinForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const emailEl = document.getElementById("signinEmail");
      const pwEl = document.getElementById("signinPassword");
      const email = emailEl.value.trim();
      const pw = pwEl.value;

      if (!validateEmail(email)) {
        markInvalid(emailEl);
        showToast("Please enter a valid work email address.", true);
        return;
      }
      if (!pw) {
        markInvalid(pwEl);
        showToast("Please enter your password.", true);
        return;
      }
      showToast(`Signed in as ${email}`);
    });

    document.getElementById("signupForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const nameEl = document.getElementById("signupName");
      const emailEl = document.getElementById("signupEmail");
      const pwEl = document.getElementById("signupPassword");

      const name = nameEl.value.trim();
      const email = emailEl.value.trim();
      const pw = pwEl.value;

      if (!name) {
        markInvalid(nameEl);
        showToast("Please enter your full name.", true);
        return;
      }
      if (!validateEmail(email)) {
        markInvalid(emailEl);
        showToast("Please enter a valid work email address.", true);
        return;
      }
      if (pw.length < 6) {
        markInvalid(pwEl);
        showToast("Password must be at least 6 characters.", true);
        return;
      }
      showToast(`Account created for ${name}!`);
    });

    document.getElementById("passkeyBtn").addEventListener("click", () => {
      showToast("Passkey prompt ready — verify with your device.");
    });

    document.getElementById("forgotBtn").addEventListener("click", () => {
      const email = document.getElementById("signinEmail").value.trim();
      if (validateEmail(email)) {
        showToast(`Reset link sent to ${email}`);
      } else {
        showToast("Enter your work email first to reset password.", true);
      }
    });
  }

  // Initialize
  renderLiquidAtRest(currentMode);
  syncPaneAccessibility(currentMode);
  initFields();
  initPasswordToggles();
  initForms();
})();
