# Bingo Night

A Traditional Chinese number caller for in-person Bingo with physical cards. A host starts a room and uses two controls to spin and reveal each ball. Guests enter the same room number and see the current result and draw history.

## Run a local test

Use Node.js 24.12 or later for the Firebase SDK's development tooling. Start the Firebase Authentication and Realtime Database emulators using the Firebase CLI.

```sh
npm ci
npm test
firebase emulators:start --project demo-bingo-night --only auth,database
npm run build -- --emulator
python3 -m http.server 8766 --bind 127.0.0.1 --directory ../bingo-preview
```

Open `/callers-booth/` for the caller and `/` for players. To test the booth interface, create the configured caller account in the Auth emulator and set its UID at `/access/caller` in the Database emulator. Run `npm run test:connections` with the emulators running to verify access and draw transitions.

## Publish

Enable email/password Firebase Authentication and create a Realtime Database in locked mode. Provision the booth account configured in `src/firebase-client.mjs` through Firebase administration, and set its Auth UID at `/access/caller` through the Realtime Database administrator. Disable public sign-up. Add the GitHub Pages domain under Authentication's authorized domains. Set `firebase.web.json` to the registered web configuration, including the Realtime Database URL. Store the booth password in Firebase Authentication.

Deploy the rules and the password sign-in provider with `firebase deploy --project YOUR_PROJECT --only database,auth`, build with `npm run build`, and publish the repository's `docs` folder via GitHub Pages with HTTPS enforcement.

To verify the deployed setup, run `npm run test:connections -- --live` with the booth password supplied on stdin through a non-echoing input prompt. This creates a test room.

## Room access

The eight-digit code gives players read access to one room for up to 24 hours. Firebase verifies the booth password, and database rules limit writes to the designated account and validate each spin, reveal, and reset. The booth signs in for the current browser session and remembers its most recently created room on that browser.
