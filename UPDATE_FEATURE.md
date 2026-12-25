# Updating the installed calculator

Open **Profile & Settings** and choose **Check for Updates**. When a worker is waiting, choose **Install Update**. The page reloads when the new worker takes control. If checking fails, reconnect and retry. Browsers without a service worker registration cannot check for an installed update.

## Release checklist

1. Keep the version in package.json, both root package-lock.json entries, public/manifest.json, public/sw.js and src/lib/app-version.ts in sync.
2. Run `npm run verify:release` and `npm run build`. The build checks version consistency and install icon dimensions.
3. Verify the installed app can reopen offline, detect a waiting worker, activate it and return to the calculator. Check saved histories after upgrading.

The registration lives in src/components/PwaRegister.tsx. The update lifecycle is in src/hooks/usePWAUpdate.ts and the controls are in src/components/ProfilePanel.tsx. Keep live results and chart requests network-only. Avoid clearing site data during updates because saved market histories live in IndexedDB.
