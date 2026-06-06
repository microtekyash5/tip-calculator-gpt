/**
 * TipSplit — script.js
 * ─────────────────────────────────────────────────────────────
 * Offline-first tip calculator for the local diner breakroom.
 *
 * Phase 0 : HTML UI already defined in index.html
 * Phase 1 : Event listeners (form submit + stepper buttons)
 * Phase 2 : DOM extraction & core math
 * Phase 3 : Input validation + result injection
 * Bonus   : Custom tip %, real-time mode, reset, dark-mode
 *           toggle, localStorage persistence, keyboard a11y
 * ─────────────────────────────────────────────────────────────
 */

'use strict';

/* ============================================================
   § 1 — DOM REFERENCES
   Cache every element we interact with so we never query the
   DOM more than once per element.
   ============================================================ */

const form            = document.getElementById('tipForm');
const calculateBtn    = document.getElementById('calculateBtn');
const resetBtn        = document.getElementById('resetBtn');

const billInput       = document.getElementById('billAmount');
const tipSelect       = document.getElementById('tipPercent');
const customTipWrap   = document.getElementById('customTipWrap');
const customTipInput  = document.getElementById('customTip');
const numPeopleInput  = document.getElementById('numPeople');
const decreaseBtn     = document.getElementById('decreaseBtn');
const increaseBtn     = document.getElementById('increaseBtn');

const realtimeToggle  = document.getElementById('realtimeToggle');
const themeToggle     = document.getElementById('themeToggle');
const themeIcon       = document.getElementById('themeIcon');
const themeColorMeta  = document.getElementById('themeColorMeta');

const resultPanel     = document.getElementById('result');

// Per-field inline error spans
const billError       = document.getElementById('billError');
const tipError        = document.getElementById('tipError');
const customTipError  = document.getElementById('customTipError');
const peopleError     = document.getElementById('peopleError');

/* ============================================================
   § 2 — APPLICATION STATE
   A single state object makes it easy to persist to
   localStorage and reason about the app at any moment.
   ============================================================ */

const state = {
  theme:    'dark',   // 'dark' | 'light'
  realtime: false,    // whether real-time mode is active
};

/* ============================================================
   § 3 — LOCALSTORAGE PERSISTENCE
   Save & restore the user's last inputs so coming back to
   the app (even offline) feels seamless.
   ============================================================ */

const STORAGE_KEY = 'tipsplit_v1';

/**
 * Persist current form values and UI state to localStorage.
 * Called after every meaningful change so nothing is lost.
 */
function saveToStorage() {
  try {
    const payload = {
      bill:      billInput.value,
      tip:       tipSelect.value,
      customTip: customTipInput.value,
      people:    numPeopleInput.value,
      realtime:  realtimeToggle.checked,
      theme:     state.theme,
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch (_) {
    // localStorage may be unavailable in private mode — that's fine.
  }
}

/**
 * Restore previously saved values on page load.
 * Falls back gracefully if nothing is stored.
 */
function loadFromStorage() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;

    const saved = JSON.parse(raw);

    if (saved.bill)      billInput.value      = saved.bill;
    if (saved.tip)       tipSelect.value      = saved.tip;
    if (saved.customTip) customTipInput.value = saved.customTip;
    if (saved.people)    numPeopleInput.value = saved.people;

    // Restore real-time toggle
    if (saved.realtime) {
      realtimeToggle.checked = true;
      state.realtime = true;
    }

    // Restore theme
    if (saved.theme) {
      applyTheme(saved.theme, false /* skip storage write */);
    }

    // If the saved tip was 'custom', reveal the custom input
    if (saved.tip === 'custom') {
      showCustomTipInput();
    }
  } catch (_) {
    // Corrupt data — silently ignore and start fresh.
  }
}

/* ============================================================
   § 4 — THEME (DARK / LIGHT MODE)
   ============================================================ */

/**
 * Switch between dark and light themes.
 * @param {'dark'|'light'} theme - The theme to apply.
 * @param {boolean} [persist=true] - Whether to save to storage.
 */
function applyTheme(theme, persist = true) {
  state.theme = theme;
  document.documentElement.setAttribute('data-theme', theme);

  // Update the toggle button icon
  themeIcon.textContent = theme === 'dark' ? '🌙' : '☀️';
  themeToggle.setAttribute('aria-label', `Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`);

  // Update PWA theme-color meta tag
  if (themeColorMeta) {
    themeColorMeta.content = theme === 'dark' ? '#0b0a1a' : '#f0efff';
  }

  if (persist) saveToStorage();
}

/** Toggle between dark and light on button click. */
function handleThemeToggle() {
  applyTheme(state.theme === 'dark' ? 'light' : 'dark');
}

/* ============================================================
   § 5 — CUSTOM TIP PERCENTAGE (BONUS)
   Show / hide the free-text custom tip input depending on
   what the user has chosen from the select dropdown.
   ============================================================ */

/** Reveal the custom tip input field. */
function showCustomTipInput() {
  customTipWrap.hidden = false;
  customTipWrap.setAttribute('aria-hidden', 'false');
  customTipInput.focus();
}

/** Hide the custom tip input field and clear its value. */
function hideCustomTipInput() {
  customTipWrap.hidden = true;
  customTipWrap.setAttribute('aria-hidden', 'true');
  customTipInput.value = '';
  clearError(customTipError, 'tipGroup');
}

/** Handle changes to the tip percentage dropdown. */
function handleTipSelectChange() {
  if (tipSelect.value === 'custom') {
    showCustomTipInput();
  } else {
    hideCustomTipInput();
  }
  clearError(tipError, 'tipGroup');
  saveToStorage();
  if (state.realtime) calculate();
}

/* ============================================================
   § 6 — PEOPLE COUNT STEPPER (BONUS)
   +/- buttons increment / decrement the number of people
   input with clamping so the value never goes below 1.
   ============================================================ */

/**
 * Change the number of people by a given delta, clamped to [1, 999].
 * @param {number} delta - How much to change the count by (+1 or -1).
 */
function changePeopleCount(delta) {
  // Parse the current value, defaulting to 1 if empty/invalid
  const current = parseInt(numPeopleInput.value, 10) || 1;
  const next    = Math.min(999, Math.max(1, current + delta));

  numPeopleInput.value = next;
  clearError(peopleError, 'peopleGroup');
  saveToStorage();
  if (state.realtime) calculate();
}

/* ============================================================
   § 7 — VALIDATION
   Run all validation checks and annotate the form with
   inline error messages. Returns true only if everything is
   valid and safe to calculate.
   ============================================================ */

/**
 * Clear an error message and remove the error styling from the field group.
 * @param {HTMLElement} errorEl   - The <span> that displays the error text.
 * @param {string}      groupId   - The id of the parent .field-group element.
 */
function clearError(errorEl, groupId) {
  errorEl.textContent = '';
  document.getElementById(groupId)?.classList.remove('has-error');
}

/**
 * Set an error message on a field and add error styling to its group.
 * @param {HTMLElement} errorEl   - The <span> to write the message into.
 * @param {string}      groupId   - The id of the parent .field-group element.
 * @param {string}      message   - Human-readable error text.
 */
function setError(errorEl, groupId, message) {
  errorEl.textContent = message;
  document.getElementById(groupId)?.classList.add('has-error');
}

/**
 * Validate all form inputs.
 * Side-effect: updates inline error <span> elements.
 * @returns {{ valid: boolean, bill: number, tipPct: number, people: number }}
 */
function validateInputs() {
  // Clear previous errors first so stale messages don't persist
  clearError(billError,      'billGroup');
  clearError(tipError,       'tipGroup');
  clearError(customTipError, 'tipGroup');
  clearError(peopleError,    'peopleGroup');

  let valid = true;

  /* ── Bill Amount ── */
  const billRaw  = billInput.value.trim();
  const bill     = parseFloat(billRaw);

  if (billRaw === '' || isNaN(bill)) {
    setError(billError, 'billGroup', 'Please enter the total bill amount.');
    valid = false;
  } else if (bill <= 0) {
    setError(billError, 'billGroup', 'Bill amount must be greater than $0.00.');
    valid = false;
  }

  /* ── Tip Percentage ── */
  let tipPct;

  if (tipSelect.value === 'custom') {
    const customRaw = customTipInput.value.trim();
    const customVal = parseFloat(customRaw);

    if (customRaw === '' || isNaN(customVal)) {
      setError(customTipError, 'tipGroup', 'Please enter a custom tip percentage.');
      valid = false;
      tipPct = NaN;
    } else if (customVal < 0) {
      setError(customTipError, 'tipGroup', 'Tip percentage cannot be negative.');
      valid = false;
      tipPct = NaN;
    } else if (customVal > 100) {
      setError(customTipError, 'tipGroup', 'Tip percentage cannot exceed 100%.');
      valid = false;
      tipPct = NaN;
    } else {
      tipPct = customVal;
    }
  } else {
    tipPct = parseFloat(tipSelect.value);
    if (isNaN(tipPct)) {
      setError(tipError, 'tipGroup', 'Please select a tip percentage.');
      valid = false;
    }
  }

  /* ── Number of People ──
     Phase 3 requirement: block calculation if blank or zero. */
  const peopleRaw = numPeopleInput.value.trim();
  const people    = parseInt(peopleRaw, 10);

  if (peopleRaw === '' || isNaN(people)) {
    setError(peopleError, 'peopleGroup', 'Please enter the number of people.');
    valid = false;
  } else if (people <= 0) {
    // Explicitly guard against zero (division by zero) and negatives
    setError(peopleError, 'peopleGroup', 'Number of people must be at least 1.');
    valid = false;
  }

  return { valid, bill, tipPct, people };
}

/* ============================================================
   § 8 — CORE CALCULATIONS (Phase 2)
   Pure functions — no DOM access, easy to unit-test.
   ============================================================ */

/**
 * Calculate tip amount, grand total, and per-person share.
 *
 * Formula reference (from TRD):
 *   tipAmount      = billAmount × (tipPercentage ÷ 100)
 *   grandTotal     = billAmount + tipAmount
 *   amountPerPerson = grandTotal ÷ numberOfPeople
 *
 * @param {number} billAmount     - The pre-tip bill total in dollars.
 * @param {number} tipPercentage  - Tip as a whole-number percentage (e.g. 18).
 * @param {number} numberOfPeople - How many people are splitting the bill.
 * @returns {{ tipAmount: number, grandTotal: number, amountPerPerson: number }}
 */
function computeTip(billAmount, tipPercentage, numberOfPeople) {
  const tipAmount       = billAmount * (tipPercentage / 100);
  const grandTotal      = billAmount + tipAmount;
  const amountPerPerson = grandTotal / numberOfPeople;

  return { tipAmount, grandTotal, amountPerPerson };
}

/* ============================================================
   § 9 — RESULT RENDERING (Phase 3)
   Inject results into #result using template literals.
   ============================================================ */

/**
 * Format a number as a USD currency string (e.g. "$18.75").
 * Uses .toFixed(2) as required by the TRD.
 * @param {number} amount
 * @returns {string}
 */
function formatCurrency(amount) {
  return `$${amount.toFixed(2)}`;
}

/**
 * Build and inject the success results HTML into #result.
 * Replaces any previous content on every call.
 *
 * @param {number} bill            - Original bill amount.
 * @param {number} tipPct          - Tip percentage applied.
 * @param {number} tipAmount       - Calculated tip amount.
 * @param {number} grandTotal      - Bill + tip.
 * @param {number} amountPerPerson - Each person's share.
 * @param {number} people          - Number of people splitting.
 */
function renderResults(bill, tipPct, tipAmount, grandTotal, amountPerPerson, people) {
  // Pluralise "person / people" for natural language
  const personLabel = people === 1 ? 'person' : 'people';

  // Template literal builds the entire result card HTML
  resultPanel.innerHTML = `
    <div class="result-card" role="status">
      <div class="result-header">
        <span class="result-header-icon" aria-hidden="true">🧮</span>
        <span class="result-header-title">Breakdown</span>
      </div>

      <div class="result-rows">

        <!-- Original bill (for reference) -->
        <div class="result-row">
          <span class="result-row-label">Bill Amount</span>
          <span class="result-row-value">${formatCurrency(bill)}</span>
        </div>

        <!-- Tip percentage applied -->
        <div class="result-row">
          <span class="result-row-label">Tip Rate</span>
          <span class="result-row-value">${tipPct}%</span>
        </div>

        <!-- Total tip amount -->
        <div class="result-row">
          <span class="result-row-label">Total Tip</span>
          <span class="result-row-value">${formatCurrency(tipAmount)}</span>
        </div>

        <!-- Grand total (bill + tip) -->
        <div class="result-row">
          <span class="result-row-label">Grand Total</span>
          <span class="result-row-value">${formatCurrency(grandTotal)}</span>
        </div>

        <!-- Split count info -->
        <div class="result-row">
          <span class="result-row-label">Splitting Between</span>
          <span class="result-row-value">${people} ${personLabel}</span>
        </div>

        <!-- Per-person share — visually highlighted -->
        <div class="result-row highlight">
          <span class="result-row-label">Each Person Owes</span>
          <span class="result-row-value">${formatCurrency(amountPerPerson)}</span>
        </div>

      </div>
    </div>
  `;
}

/**
 * Render a user-friendly error banner inside #result.
 * Replaces any previous result or error content.
 *
 * @param {string} message - The error text to display.
 */
function renderError(message) {
  resultPanel.innerHTML = `
    <div class="result-error" role="alert">
      <span class="result-error-icon" aria-hidden="true">⚠️</span>
      <span>${message}</span>
    </div>
  `;
}

/* ============================================================
   § 10 — MAIN CALCULATE FUNCTION
   Orchestrates validation → calculation → render.
   Called by both the submit event and real-time listeners.
   ============================================================ */

/**
 * Run the full tip calculation pipeline:
 * 1. Validate inputs
 * 2. Compute tip figures
 * 3. Render results or errors
 */
function calculate() {
  const { valid, bill, tipPct, people } = validateInputs();

  // Phase 3: guard clause — abort if any validation failed
  if (!valid) {
    // In real-time mode, silently clear results instead of
    // showing error banners on every keystroke before the
    // user has had a chance to fill in all fields.
    if (state.realtime) {
      resultPanel.innerHTML = '';
    } else {
      renderError('Please fix the highlighted fields above and try again.');
    }
    return;
  }

  // Phase 2: perform the math
  const { tipAmount, grandTotal, amountPerPerson } = computeTip(bill, tipPct, people);

  // Phase 3: inject results into the DOM
  renderResults(bill, tipPct, tipAmount, grandTotal, amountPerPerson, people);

  // Persist the successful state so values survive page refresh
  saveToStorage();
}

/* ============================================================
   § 11 — RESET
   Clear all inputs, errors, results, and persisted storage.
   ============================================================ */

/** Reset the entire calculator to its default blank state. */
function handleReset() {
  // Clear form fields
  billInput.value       = '';
  tipSelect.value       = '18';   // default to 18% (Good)
  customTipInput.value  = '';
  numPeopleInput.value  = '2';    // sensible default

  // Hide custom tip input if it was open
  hideCustomTipInput();

  // Clear all inline field errors
  clearError(billError,      'billGroup');
  clearError(tipError,       'tipGroup');
  clearError(customTipError, 'tipGroup');
  clearError(peopleError,    'peopleGroup');

  // Clear the result panel
  resultPanel.innerHTML = '';

  // Remove persisted data so the blank state is saved
  try { localStorage.removeItem(STORAGE_KEY); } catch (_) {}

  // Return focus to the first input for a smooth keyboard flow
  billInput.focus();
}

/* ============================================================
   § 12 — REAL-TIME MODE (BONUS)
   When enabled, every change to any input immediately
   triggers a recalculation — no need to press Calculate.
   ============================================================ */

/** Handle the real-time toggle switch being flipped. */
function handleRealtimeToggle() {
  state.realtime = realtimeToggle.checked;
  saveToStorage();

  // Immediately recalculate when switching real-time ON
  if (state.realtime) calculate();
}

/**
 * Generic "input changed" handler used for real-time mode.
 * Persists to storage on every meaningful change.
 */
function handleInputChange() {
  saveToStorage();
  if (state.realtime) calculate();
}

/* ============================================================
   § 13 — EVENT LISTENERS (Phase 1)
   All listeners registered in one place for clarity.
   ============================================================ */

/**
 * Phase 1 requirement:
 * Attach a submit listener to the form; prevent the browser's
 * default navigation / reload behaviour with preventDefault().
 */
form.addEventListener('submit', (event) => {
  event.preventDefault();   // ← Phase 1: stop default form submission
  calculate();
});

// Calculate button also triggers the form submit (redundant
// safety net for browsers that don't bubble button clicks).
calculateBtn.addEventListener('click', (event) => {
  event.preventDefault();
  calculate();
});

// Reset button
resetBtn.addEventListener('click', handleReset);

// Tip percentage dropdown — reveal custom input when needed
tipSelect.addEventListener('change', handleTipSelectChange);

// Custom tip text box
customTipInput.addEventListener('input', handleInputChange);

// Bill and people inputs — real-time recalc + storage
billInput.addEventListener('input', handleInputChange);
numPeopleInput.addEventListener('input', () => {
  clearError(peopleError, 'peopleGroup');
  handleInputChange();
});

// Stepper buttons (bonus)
decreaseBtn.addEventListener('click', () => changePeopleCount(-1));
increaseBtn.addEventListener('click', () => changePeopleCount(+1));

// Real-time mode toggle (bonus)
realtimeToggle.addEventListener('change', handleRealtimeToggle);

// Dark / light mode toggle (bonus)
themeToggle.addEventListener('click', handleThemeToggle);

/* ── Keyboard accessibility ──
   Allow the stepper buttons to repeat while held down.
   Also allow Enter/Space on the stepper for keyboard users. */
let stepInterval = null;

function startStep(delta) {
  changePeopleCount(delta);                      // immediate first step
  stepInterval = setInterval(() => changePeopleCount(delta), 150);
}

function stopStep() {
  clearInterval(stepInterval);
  stepInterval = null;
}

decreaseBtn.addEventListener('mousedown',  () => startStep(-1));
increaseBtn.addEventListener('mousedown',  () => startStep(+1));
document.addEventListener('mouseup',       stopStep);
decreaseBtn.addEventListener('touchstart', () => startStep(-1), { passive: true });
increaseBtn.addEventListener('touchstart', () => startStep(+1), { passive: true });
document.addEventListener('touchend',      stopStep);

/* Keyboard: Enter on the bill or custom-tip field fires calculate */
[billInput, customTipInput].forEach((el) => {
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); calculate(); }
  });
});

/* ============================================================
   § 14 — INITIALISATION
   Run once when the script loads.
   ============================================================ */

(function init() {
  // Restore saved values from localStorage (bonus feature)
  loadFromStorage();

  // If real-time mode was saved as ON, run an initial calculation
  if (state.realtime && billInput.value) {
    calculate();
  }

  // Focus the bill input so the user can start typing immediately
  // (skip on touch devices to avoid forcing up the on-screen keyboard)
  const isTouch = window.matchMedia('(hover: none) and (pointer: coarse)').matches;
  if (!isTouch) {
    billInput.focus();
  }
})();
