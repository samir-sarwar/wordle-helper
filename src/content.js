
(() => {
  // ---------- deep shadow traversal ----------
  function deepQueryAll(selector, root = document) {
    const out = new Set();
    const visit = (node) => {
      if (!node) return;
      let scope = node;
      if (node instanceof ShadowRoot || node instanceof Document) {
        scope = node;
      } else if (node.shadowRoot) {
        scope = node.shadowRoot;
      } else if (node.querySelectorAll) {
        // still search this element's subtree
      }
      try {
        scope.querySelectorAll?.(selector)?.forEach(e => out.add(e));
      } catch {}
      // Walk children and pierce any shadow roots
      const children = scope.querySelectorAll ? scope.querySelectorAll('*') : [];
      children.forEach((el) => {
        if (el.shadowRoot) visit(el.shadowRoot);
      });
    };
    visit(root instanceof Element ? root : document);
    // Also try the document itself
    visit(document);
    // Try common roots
    const app = document.querySelector("game-app") || document.querySelector("wordle-app") || document.querySelector("#wordle-app-game");
    if (app) visit(app);
    if (app && app.shadowRoot) visit(app.shadowRoot);
    return Array.from(out);
  }

  const $shadow = (el, sel) => el?.shadowRoot?.querySelector(sel);
  const $$shadow = (el, sel) => el?.shadowRoot?.querySelectorAll(sel);

  // ---------- embedded fallback words ----------
  const FALLBACK_WORDS = [
    "about","adieu","alert","alter","angle","arise","array","basic","berry","black","bland","brand","brave",
    "brick","brown","bytes","candy","cater","chair","clear","cocoa","could","crazy","crane","curry","dance",
    "delta","earth","every","flame","fleet","flute","glass","gland","grade","grand","grape","great","green",
    "guava","house","index","input","irate","jazzy","laugh","learn","lemon","light","logic","mango","melon",
    "model","music","night","noise","omega","party","pasta","peach","pilot","pizza","plant","point","pride",
    "query","quick","ramen","rates","react","right","salet","share","shine","slice","sleet","slate","sleep",
    "small","smile","soare","sound","spare","spice","spear","stand","stale","stare","steal","still","stone",
    "store","sweet","table","tears","there","thing","three","toast","trace","under","valid","value","water",
    "white","which","would"
  ];

  // ---------- storage & word loading ----------
  async function loadWords() {
    const fromStorage = await chrome.storage.local.get(["words"]);
    if (Array.isArray(fromStorage.words) && fromStorage.words.length > 0) {
      return normalizeWords(fromStorage.words);
    }
    return FALLBACK_WORDS.slice();
  }

  function normalizeWords(arr) {
    const out = [];
    const seen = new Set();
    for (const w of arr) {
      const s = String(w).trim().toLowerCase();
      if (s.length === 5 && /^[a-z]{5}$/.test(s) && !seen.has(s)) {
        seen.add(s); out.push(s);
      }
    }
    return out;
  }

  async function importWordsFromFile(file) {
    const text = await file.text();
    let arr;
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) arr = parsed;
    } catch {}
    if (!arr) arr = text.split(/[\s,]+/g).filter(Boolean);
    const words = normalizeWords(arr);
    await chrome.storage.local.set({ words });
    return words;
  }

  async function resetWords() { await chrome.storage.local.remove(["words"]); }

  // ---------- board reading (robust) ----------
  function getBoardState() {
    // Strategy 1: read attributes on <game-row> (letters / evaluation)
    const rows = deepQueryAll("game-row");
    const guesses = [];
    if (rows && rows.length) {
      for (const row of rows) {
        const lettersAttr = row.getAttribute?.("letters");
        const evalAttr = row.getAttribute?.("evaluation");
        if (lettersAttr && evalAttr) {
          const word = String(lettersAttr).toUpperCase();
          const fb = String(evalAttr).split(",").map(s => s.trim());
          if (word.length === 5 && fb.length === 5 && fb.every(f => ["correct","present","absent"].includes(f))) {
            guesses.push({ word, fb });
          }
        } else {
          // Strategy 2: dive into row's tiles and read data-state/aria-label
          const tiles = $$shadow(row, "game-tile") || [];
          if (tiles.length === 5) {
            const letters = [], feedback = [];
            tiles.forEach(t => {
              const l = t.getAttribute("letter") || t.textContent?.trim()?.toUpperCase() || "";
              let s = t.getAttribute("data-state") || "";
              if (!s) {
                const aria = t.getAttribute("aria-label") || "";
                if (/correct/i.test(aria)) s = "correct";
                else if (/present/i.test(aria)) s = "present";
                else if (/absent|not in the word/i.test(aria)) s = "absent";
              }
              letters.push(l || "");
              feedback.push(s || "");
            });
            const word = letters.join("");
            if (word.length === 5 && feedback.every(f => ["correct","present","absent"].includes(f))) {
              guesses.push({ word, fb: feedback });
            }
          }
        }
      }
    }

    return guesses; // may be empty; caller handles fallback
  }

  // ---------- constraints (repeats-safe) ----------
  function buildConstraints(history) {
    const fixed = Array(5).fill(null);
    const bannedAt = Array.from({length:5}, () => new Set());
    const min = new Map();
    const max = new Map();
    for (const { word, fb } of history) {
      const letters = word.split("");
      const counts = Object.create(null);
      letters.forEach(ch => counts[ch] = (counts[ch] || 0) + 1);
      const lower = Object.create(null);
      fb.forEach((state, i) => {
        const ch = letters[i];
        if (state === "correct" || state === "present") lower[ch] = (lower[ch] || 0) + 1;
      });
      fb.forEach((state, i) => {
        const ch = letters[i];
        if (state === "correct") fixed[i] = ch;
        if (state === "present" || state === "absent") bannedAt[i].add(ch);
      });
      for (const ch in lower) min.set(ch, Math.max(min.get(ch) || 0, lower[ch]));
      for (const ch in counts) {
        const L = lower[ch] || 0;
        if (L < counts[ch]) max.set(ch, Math.min(max.get(ch) ?? Infinity, L));
      }
    }
    return { fixed, bannedAt, min, max };
  }

  // ---------- filtering & scoring ----------
  function filterWords(words, { fixed, bannedAt, min, max }) {
    return words.filter(w => {
      const letters = w.split("");
      for (let i = 0; i < 5; i++) {
        if (fixed[i] && letters[i] !== fixed[i].toLowerCase()) return false;
        if (bannedAt[i].has(letters[i].toUpperCase()) || bannedAt[i].has(letters[i])) return false;
      }
      const cnt = Object.create(null);
      for (const ch of letters) cnt[ch] = (cnt[ch] || 0) + 1;
      for (const [ch, lo] of min.entries()) {
        const c = cnt[ch.toLowerCase()] || cnt[ch.toUpperCase()] || 0;
        if (c < lo) return false;
      }
      for (const [ch, hi] of max.entries()) {
        const c = cnt[ch.toLowerCase()] || cnt[ch.toUpperCase()] || 0;
        if (c > hi) return false;
      }
      return true;
    });
  }

  function makeFrequencies(candidates) {
    const pos = Array.from({length:5}, () => Object.create(null));
    const any = Object.create(null);
    for (const w of candidates) {
      const seenInWord = new Set();
      for (let i=0;i<5;i++) {
        const ch = w[i];
        pos[i][ch] = (pos[i][ch] || 0) + 1;
        if (!seenInWord.has(ch)) { any[ch] = (any[ch] || 0) + 1; seenInWord.add(ch); }
      }
    }
    return { pos, any };
  }
  function scoreWord(w, freqs) {
    const letters = w.split("");
    let score = 0, seen = new Set();
    for (let i=0;i<5;i++) {
      const ch = letters[i];
      const posBonus = (freqs.pos[i][ch] || 0);
      const anyBonus = (freqs.any[ch] || 0);
      score += posBonus * 1.2 + anyBonus * 1.0;
      if (seen.has(ch)) score *= 0.92; else seen.add(ch);
    }
    return score;
  }
  function rankByFrequency(guesses, answers) {
    const freqs = makeFrequencies(answers);
    return guesses.map(g => [g, scoreWord(g, freqs)]).sort((a,b)=>b[1]-a[1]).map(([w])=>w);
  }

  // ---------- UI ----------
  let root;
  function mountPanel(onPick, onImport, onReset) {
    root = document.createElement("div");
    root.id = "wordle-helper-panel";
    root.innerHTML = `
      <div class="wh-card">
        <div class="wh-title">
          <span>Wordle Helper</span>
          <div class="wh-actions">
            <button class="wh-btn" data-act="import">Import</button>
            <button class="wh-btn" data-act="reset">Reset</button>
          </div>
        </div>
        <ol class="wh-list"></ol>
        <div class="wh-foot">Click a word to copy</div>
        <input type="file" accept=".txt,.json" class="wh-file" />
      </div>`;
    document.documentElement.appendChild(root);
    root.addEventListener("click", async (e) => {
      const li = e.target.closest("li[data-word]");
      if (li) { await onPick(li.getAttribute("data-word")); return; }
      const btn = e.target.closest("button.wh-btn");
      if (!btn) return;
      const act = btn.getAttribute("data-act");
      if (act === "import") {
        const input = root.querySelector(".wh-file");
        input.onchange = async () => { if (input.files?.[0]) await onImport(input.files[0]); };
        input.click();
      } else if (act === "reset") {
        await onReset(); alert("Word list reset to built-in sample."); location.reload();
      }
    });
  }
  function updatePanel({ candidates }) {
    if (!root) return;
    const list = root.querySelector(".wh-list");
    const top = candidates.slice(0, 12);
    list.innerHTML = top.length ? top.map(w => `<li data-word="${w.toUpperCase()}">${w.toUpperCase()}</li>`).join("") : `<li style="list-style:none;opacity:.7">No suggestions</li>`;
  }

  // ---------- observe & refresh ----------
  let WORDS = [];
  async function init() {
    WORDS = await loadWords();
    mountPanel(async (word) => { await navigator.clipboard.writeText(word); },
               async (file) => { WORDS = await importWordsFromFile(file); refresh(); },
               async () => { await resetWords(); });
    observeAndUpdate();
  }
  function observeAndUpdate() {
    const mo = new MutationObserver(() => refresh());
    mo.observe(document.documentElement, { subtree:true, childList:true, attributes:true });
    refresh();
  }
  function refresh() {
    const history = getBoardState(); // [] if none found
    // Build constraints only if we have evaluated guesses; else empty constraints
    const constraints = history.length ? buildConstraints(history) : { fixed:Array(5).fill(null), bannedAt:Array.from({length:5},()=>new Set()), min:new Map(), max:new Map() };
    const candidates = filterWords(WORDS, constraints);
    const ranked = rankByFrequency(candidates, candidates.length ? candidates : WORDS);
    updatePanel({ candidates: ranked });
  }

  init().catch(err => console.error("[Wordle Helper] init error:", err));
})();
