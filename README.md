# Wordle Helper (Starter)

A minimal Chrome MV3 extension that reads the Wordle board, narrows the candidate list from your word list, and suggests next guesses using a **frequency-based** scorer (fast and simple). It also lets you **import a larger word list** in `.txt` or `.json` format without rebuilding the extension.

> ⚠️ Educational use only. Keep permissions narrow and don't auto-play; respect Wordle/NYT ToS.

## Features
- Shadow DOM parsing of the Wordle board (letters + feedback states)
- Correct constraint handling for repeated letters (min/max counts)
- Fast frequency-based ranking (positional + overall letter frequency)
- Floating UI with **Import** (load your own word list) and **Reset** buttons
- Bundled with a small sample list so it works out of the box

## Install
1. Download and extract the zip.
2. Go to `chrome://extensions` → toggle **Developer mode**.
3. Click **Load unpacked** and select the folder.
4. Visit Wordle: `https://www.nytimes.com/games/wordle/`

A small panel will appear with suggestions. Click a word to copy it.

## Import a bigger word list
- Click **Import** in the panel.
- Choose a `.txt` or `.json` file:
  - **.txt**: one word per line, or comma / whitespace separated.
  - **.json**: `["crane","slate","..."]`
- The extension stores the list in `chrome.storage.local`. Click **Reset** to go back to the bundled sample.

**Tip:** Use the official "allowed guesses" + "answer list" (5-letter, lowercase). The bigger the list, the better the suggestions.

## How it works
- The content script watches the board for changes via `MutationObserver`.
- It builds constraints from greens/yellows/grays, including correct min/max counts for repeated letters.
- Filters your word list to the set of consistent candidates.
- Ranks by a mixed **positional** and **overall** letter-frequency score with a small repeat-letter penalty.

If you want the full-blown **entropy** scorer or a **TF.js** model later, you can add those as drop-in modules.

## Files
- `manifest.json`: Chrome MV3 manifest
- `src/content.js`: all logic (DOM reading, constraints, filtering, scoring, UI)
- `styles/panel.css`: styles for the floating panel
- `assets/sample_words.json`: small sample list; replace via Import for real play
- `icon128.png`: simple icon

Have fun, and good luck! 🟩🟨⬛