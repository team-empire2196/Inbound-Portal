/**
 * updater.js - browser update helper (Excel -> shards -> GitHub publish).
 *
 * Full in-browser pipeline (planned/partially scaffolded):
 *  - decrypt XLSX in a Web Worker (msoffcrypto-compatible)
 *  - parse sheets with a vendored JS parser (SheetJS/xlsx) in worker
 *  - build same shard structure as scripts/build_data.py
 *  - publish all shards in ONE commit via GitHub Git Data API (blobs->tree->commit->ref)
 *
 * IMPORTANT: The verified update path for this delivery is the Python script:
 *   python scripts/build_data.py --input file.xlsx --password "..." --out public/data
 * See README / Bangla guide.
 */
window.PortalUpdater = window.PortalUpdater || {
  version: '1.0',
  note: 'Use scripts/build_data.py for verified updates. Browser worker pipeline is scaffolded.'
};
