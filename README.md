# Deutsch Flash (`DF`)

Personal German ↔ English Vocabulary, Grammar & AI Practice Application — **\$0 cost**, **Local-First & Offline-Ready**, built with **React 19 + TypeScript + Vite + Tailwind CSS + Dexie (IndexedDB) + Tauri v2**.

---

## macOS Desktop Installation (`.dmg` / `.app`)

1. Open the compiled macOS installer at:
   `release/Deutsch_Flash_1.0.0_macOS_arm64.dmg` (also located at `src-tauri/target/release/bundle/dmg/Deutsch Flash_1.0.0_aarch64.dmg`)
2. Drag **Deutsch Flash.app** into your **Applications** folder.
3. **One-Time macOS Gatekeeper Bypass (Unsigned Personal App — \$0 Cost):**
   Because this personal build is compiled locally without a \$99/year Apple Developer ID certificate, run this one-time command in Terminal (or **Right-Click → Open** the app in Finder):
   ```bash
   xattr -cr "/Applications/Deutsch Flash.app"
   ```
   After that single step, **Deutsch Flash** opens like any standard native macOS app from Spotlight, Launchpad, or the Dock.

---

## iOS Installation (Offline Safari Home-Screen PWA — \$0 Cost)

1. Push this repository to GitHub (public repository for free GitHub Pages, or private on GitHub Pro) and enable **Settings → Pages → Build and deployment → Source: GitHub Actions**.
2. The workflow [`.github/workflows/deploy-pwa.yml`](.github/workflows/deploy-pwa.yml) automatically builds and publishes your full offline PWA at `https://<your-github-username>.github.io/<repo-name>/`.
3. Open that URL in **Safari on your iPhone** → tap **Share (↑) → Add to Home Screen → Add**.
4. Open **DF** from your iPhone Home Screen, paste your Groq API key and Google Cloud **Web application** OAuth Client ID (+ Client Secret) in **Settings & Sync**, and sign in to sync seamlessly with your Mac!

---

## Core Capabilities

- **4 Grammar-Rich Categories:**
  - **Verbs:** Infinitive, `haben` / `sein` auxiliary, `Partizip II`, `Präteritum`, separable indicator (`trennbar`), and all 6 present-tense pronoun conjugations (`ich`, `du`, `er/sie/es`, `wir`, `ihr`, `sie/Sie`).
  - **Nouns:** Color-coded gender badges (`der` blue, `die` red, `das` green), capitalized singular, and plural / singular-only marker.
  - **Adjectives & Other:** Base forms, multiple English meanings, and grammar/case notes.
- **Groq AI Auto-Fill + Offline Queue:** Enter any German or English word online and click **⚡ Auto-Fill** to populate grammar, conjugations, plurals, and CEFR example sentences into an editable review form. Offline entries are flagged `Queued for AI` and enriched automatically when back online.
- **Native Offline German Pronunciation (TTS):** Single-tap `de-DE` macOS voice playback on words, plurals, `Perfekt` forms, and example sentences, plus an on-screen `ä ö ü ß Ä Ö Ü` toolbar.
- **7-Times Mastery Lifecycle & 6 Study/Quiz Modes:**
  - `+1` on correct (graduates to **Mastered** at `7/7`), `-1` on wrong (floored at `0`), and **Lenient Noun-Article Warning (`0` change)** when the noun stem is right (`Buch`) with a missing or wrong article (`der Buch` instead of `das Buch`).
  - **Classic Flip-Flashcards** (ungraded 3D review), **4-Choice Quiz**, **Typed Sentence Cloze**, **Write the Translation** (AI-graded online / fuzzy + manual override offline), **Mixed Quiz**, and **10-Sentence Translation Packs** (pre-buffered automatically for offline use).
- **Google Drive Sync (`drive.appdata`) & Portability:**
  - Per-word **Last-Write-Wins (LWW)** bidirectional merge with soft-delete tombstones stored privately in Google Drive's hidden `appDataFolder` (`german_flashcards_sync_v1.json`).
  - Lossless **JSON Backup** export/merge-import and **Spreadsheet CSV** export/guided column-mapper import.

---

## Development Commands

```bash
# Run frontend dev server
npm run dev

# Launch native macOS Tauri development window
npm run tauri:dev

# Run unit tests & 10,000-word <100ms benchmark
npm test

# Build native macOS .app and .dmg installer
npm run tauri:build
```
