// Side-effect module: registers Kanit 800 (Thai + Latin faces) via @font-face.
// Import it from bundler entry points only (src/entry.ts, the web app); never from the library barrel,
// so Node consumers of '@clip/video' do not hit a .css import.
import '@fontsource/kanit/800.css';
